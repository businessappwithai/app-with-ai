/**
 * MCP 2026-07-28 Service
 *
 * Builds the tool list from the Application Dictionary and dispatches
 * tools/call to the same services the REST API calls. It is a second door onto
 * the same rooms, so every rule that holds at the first holds here:
 *
 *   - **`%%rbac`, per call.** POST /api/mcp names no entity in its path, so the
 *     EntityAccessGuard that holds /bus cannot see one here. Every entity tool
 *     asks EntityAccessPolicy — the guard's own decision — with the operation
 *     the REST route would have needed: read for read/list/actions/transition,
 *     create, update, delete. The state field and the Final lock come with it.
 *   - **`tools/list` is the caller's.** An entity tool is listed only for an
 *     operation the caller's roles allow, so the list names nothing they would
 *     be refused.
 *   - **"Forbidden" and "missing" are one answer.** An entity the caller may not
 *     read, a record that does not exist and an id that is not one all answer
 *     `NOT_FOUND` with the same text.
 *   - **A write names the version it was read at.** `update_` and `transition_`
 *     require `version`, as the REST routes require If-Match for a move; a stale
 *     one is `VERSION_CONFLICT`.
 *   - **The same list.** `list_` runs BusService.list with the same filters,
 *     search and `awaiting: "me"` as GET /bus/:entity.
 *
 * Besides one set of tools per entity there are four about the caller and the
 * application — `session_me`, `catalog_entities`, `catalog_admin_pages` and
 * `app_info` — each from the same derivation as its REST twin (/api/me,
 * /api/me/permissions, /api/sys/tables, /api/sys/app-info).
 *
 * A result is `{ resultType, content, structuredContent }`, the shape the
 * reporting platform's MCP server answers with; `content[]` still carries the
 * `{ type: "text", data }` item older clients read. A refusal is
 * `resultType: "error"` with `isError: true` and `structuredContent.code`.
 * Validation failures return MRTR `input_required` with a signed requestState.
 */

import { labelOf, say } from "../../common/say";
import { HttpException, Inject, Injectable } from "@nestjs/common";
import { Kysely } from "kysely";
import { KYSELY_CONNECTION } from "../../database/database.constants";
import { BusService } from "../bus/bus.service";
import { TransitionService } from "../bus/transition.service";
import { AccessDenied, EntityAccessPolicy, type Operation } from "../auth/entity-access.policy";
import type { Capabilities } from "../auth/capability.service";
import { MeService } from "../auth/me.service";
import { SysService } from "../sys/sys.service";
import { SystemConfigService } from "../sys/services/system-config.service";
import { metadataToJsonSchema } from "../../common/mcp-schema";
import { mapDatabaseError } from "../../common/errors/classify";
import { signState, verifyState } from "./mcp-state";

export interface McpTool {
  name: string;
  title?: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: {
    title?: string;
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
  _meta?: { effect: "read" | "write" | "destructive" };
}

export interface McpResult {
  resultType: "complete" | "input_required" | "error";
  isError?: boolean;
  content?: Array<{ type: string; text?: string; data?: unknown }>;
  structuredContent?: Record<string, unknown>;
  inputRequests?: Array<{
    name: string;
    description: string;
    schema: Record<string, unknown>;
  }>;
  requestState?: string;
}

/** Who is calling: what SessionAuthGuard put on the request. */
export interface McpCaller {
  /** `request.user` — the Better Auth user, enriched with sysUserId, sysRoles, isMaster. */
  user: Record<string, any>;
  /** `request.capabilities`, when the session guard read them. */
  capabilities?: Capabilities;
}

type EntityAction = "create" | "read" | "update" | "delete" | "list" | "transition" | "actions";

/** What each entity tool needs of `%%rbac` — the operation its REST route needs. */
const ACTION_OPERATION: Record<EntityAction, Operation> = {
  create: "create",
  read: "read",
  update: "update",
  delete: "delete",
  list: "read",
  // Pressing a move needs the record to be visible; the move's own grant is
  // TransitionService's, exactly as on POST …/transition.
  transition: "read",
  actions: "read",
};

const ENTITY_TOOL = /^(create|read|update|delete|list|transition|actions)_([a-z][a-z0-9_]{0,62})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** One wording for "does not exist" and "not yours": the caller learns nothing. */
export const NOT_AVAILABLE_TEXT = "That record or record type is not available.";

const RECORD_ID = { type: "string", format: "uuid", title: "Record ID" } as const;
const VERSION = {
  type: "integer",
  minimum: 0,
  title: "The record's version when you read it (read_ returns it); a stale one is refused",
} as const;

function annotations(effect: "read" | "write" | "destructive", title: string): McpTool["annotations"] {
  return {
    title,
    readOnlyHint: effect === "read",
    destructiveHint: effect === "destructive",
    idempotentHint: effect === "read",
    openWorldHint: false,
  };
}

function complete(text: string, data: unknown): McpResult {
  const structured =
    data !== null && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : { result: data };
  return {
    resultType: "complete",
    content: [
      { type: "text", text },
      { type: "text", data },
    ],
    structuredContent: structured,
  };
}

function failure(code: string, message: string, details?: unknown): McpResult {
  return {
    resultType: "error",
    isError: true,
    content: [{ type: "text", text: message }],
    structuredContent: { code, message, ...(details !== undefined && { details }) },
  };
}

const notAvailable = () => failure("NOT_FOUND", NOT_AVAILABLE_TEXT);

/** The code a status answers with when the refusal names none. */
const STATUS_CODE: Record<number, string> = {
  400: "BAD_REQUEST",
  403: "FORBIDDEN",
  404: "NOT_FOUND",
  409: "CONFLICT",
  422: "UNPROCESSABLE",
  428: "PRECONDITION_REQUIRED",
};

function isRecord(value: unknown): value is Record<string, any> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

@Injectable()
export class McpService {
  constructor(
    @Inject(KYSELY_CONNECTION) private readonly kysely: Kysely<any>,
    private readonly busService: BusService,
    private readonly transitionService: TransitionService,
    private readonly policy: EntityAccessPolicy,
    private readonly me: MeService,
    private readonly sysService: SysService,
    private readonly systemConfig: SystemConfigService,
  ) {}

  private async capabilitiesOf(caller: McpCaller): Promise<Capabilities> {
    return this.policy.capabilitiesOf({ user: caller.user, capabilities: caller.capabilities });
  }

  /** The business tables, as the dictionary declares them and active. */
  private async businessTables(): Promise<
    Array<{ table_name: string; name: string | null; i18n_key: string | null; description: string | null }>
  > {
    return (await this.kysely
      .selectFrom("sys_table")
      .select(["table_name", "name", "i18n_key", "description"])
      .where("is_active", "=", true)
      .where("table_name", "like", "bus_%")
      .orderBy("name")
      .execute()) as any;
  }

  // ── tools/list ─────────────────────────────────────────────────────────────

  async listTools(caller: McpCaller): Promise<McpTool[]> {
    const capabilities = await this.capabilitiesOf(caller);
    const tools: McpTool[] = [...this.sessionTools()];

    for (const table of await this.businessTables()) {
      const allowed = new Set<Operation>();
      for (const operation of ["read", "create", "update", "delete"] as Operation[]) {
        if (await this.policy.allows(capabilities, table.table_name, operation)) allowed.add(operation);
      }
      // An entity the caller may not read is not theirs to know about.
      if (!allowed.has("read")) continue;

      const entity = table.table_name.replace(/^bus_/, "");
      let metadata;
      try {
        metadata = await this.busService.getEntityMetadata(entity);
      } catch {
        continue;
      }
      const label = labelOf(table, entity);
      const about = table.description || label;

      tools.push({
        name: `read_${entity}`,
        title: say("mcp.read", { label }),
        description: `Read one ${label} record by its id. The answer carries its version, which an update or a move names.`,
        inputSchema: { type: "object", required: ["id"], properties: { id: RECORD_ID }, additionalProperties: false },
        annotations: annotations("read", say("mcp.read", { label })),
        _meta: { effect: "read" },
      });

      tools.push({
        name: `list_${entity}`,
        title: say("mcp.list", { label }),
        description:
          `List ${label} records, one page at a time — ${about}. \`search\` matches the text columns ` +
          `the list shows; \`awaiting: "me"\` keeps the records waiting for you to act on.`,
        inputSchema: {
          type: "object",
          properties: {
            search: { type: "string", maxLength: 200, title: "Text to look for" },
            awaiting: { type: "string", enum: ["me"], title: "Only the records waiting for you" },
            filter: {
              type: "object",
              title: "Column filters: column → \"operator:value\" (equals, contains, startsWith, endsWith, gt, gte, lt, lte, in)",
              additionalProperties: { type: "string" },
            },
            page: { type: "integer", minimum: 1, default: 1, title: "Page" },
            limit: { type: "integer", minimum: 1, maximum: 500, default: 50, title: "Records per page" },
            offset: { type: "integer", minimum: 0, title: "Records to skip (instead of page)" },
            sort: { type: "string", title: "Sort column (prefix with - for descending)" },
          },
          additionalProperties: false,
        },
        annotations: annotations("read", say("mcp.list", { label })),
        _meta: { effect: "read" },
      });

      if (allowed.has("create")) {
        tools.push({
          name: `create_${entity}`,
          title: say("mcp.create", { label }),
          description: `Create a new ${label} record.`,
          inputSchema: metadataToJsonSchema(entity, metadata.columns, {
            basePath: "/api/bus",
            windowHelp: about,
            mode: "create",
          }) as unknown as Record<string, unknown>,
          annotations: annotations("write", say("mcp.create", { label })),
          _meta: { effect: "write" },
        });
      }

      if (allowed.has("update")) {
        tools.push({
          name: `update_${entity}`,
          title: say("mcp.update", { label }),
          description:
            `Change some fields of one ${label} record, naming the version you read it at. ` +
            `Its status changes only by transition_${entity}.`,
          inputSchema: {
            type: "object",
            required: ["id", "data", "version"],
            properties: {
              id: RECORD_ID,
              data: metadataToJsonSchema(entity, metadata.columns, {
                basePath: "/api/bus",
                windowHelp: about,
                mode: "update",
              }) as unknown as Record<string, unknown>,
              version: VERSION,
            },
          },
          annotations: annotations("write", say("mcp.update", { label })),
          _meta: { effect: "write" },
        });
      }

      if (allowed.has("delete")) {
        tools.push({
          name: `delete_${entity}`,
          title: say("mcp.delete", { label }),
          description: `Delete one ${label} record by its id.`,
          inputSchema: { type: "object", required: ["id"], properties: { id: RECORD_ID }, additionalProperties: false },
          annotations: annotations("destructive", say("mcp.delete", { label })),
          _meta: { effect: "destructive" },
        });
      }

      if (metadata.table.lifecycle) {
        tools.push({
          name: `actions_${entity}`,
          title: say("mcp.actions", { label }),
          description: `The moves (action buttons) you may press on one ${label} record now, with the status each leads to.`,
          inputSchema: { type: "object", required: ["id"], properties: { id: RECORD_ID }, additionalProperties: false },
          annotations: annotations("read", say("mcp.actions", { label })),
          _meta: { effect: "read" },
        });
        tools.push({
          name: `transition_${entity}`,
          title: say("mcp.press", { label }),
          description:
            `Press one of a ${label} record's action buttons (an event from actions_${entity}), ` +
            `naming the version you read it at.`,
          inputSchema: {
            type: "object",
            required: ["id", "event", "version"],
            properties: {
              id: RECORD_ID,
              event: { type: "string", title: "The move's event, from actions_" },
              version: VERSION,
              data: { type: "object", title: "Fields to save first, in the current status" },
            },
          },
          annotations: annotations("write", say("mcp.press", { label })),
          _meta: { effect: "write" },
        });
      }
    }

    return tools;
  }

  private sessionTools(): McpTool[] {
    const none = { type: "object", properties: {}, additionalProperties: false };
    return [
      {
        name: "session_me",
        title: say("mcp.me"),
        description: "The signed-in person: e-mail, name, the role names they hold, and whether a role is the administrator's.",
        inputSchema: none,
        annotations: annotations("read", say("mcp.me")),
        _meta: { effect: "read" },
      },
      {
        name: "catalog_entities",
        title: say("mcp.entities"),
        description: "Every business record type you may read: its table (use it in the entity tools without the bus_ prefix), its label and what it is for.",
        inputSchema: none,
        annotations: annotations("read", say("mcp.entities")),
        _meta: { effect: "read" },
      },
      {
        name: "catalog_admin_pages",
        title: say("mcp.adminPages"),
        description: "The administration windows your roles open, with their names and routes.",
        inputSchema: none,
        annotations: annotations("read", say("mcp.adminPages")),
        _meta: { effect: "read" },
      },
      {
        name: "app_info",
        title: say("mcp.appInfo"),
        description: "The application's name and description, and the administrator's chat switches.",
        inputSchema: none,
        annotations: annotations("read", say("mcp.appInfo")),
        _meta: { effect: "read" },
      },
    ];
  }

  // ── tools/call ─────────────────────────────────────────────────────────────

  async callTool(
    toolName: string,
    args: Record<string, unknown>,
    caller: McpCaller,
    requestState?: string
  ): Promise<McpResult> {
    switch (toolName) {
      case "session_me":
        return this.sessionMe(caller);
      case "catalog_entities":
        return this.catalogEntities(caller);
      case "catalog_admin_pages":
        return this.catalogAdminPages(caller);
      case "app_info":
        return this.appInfo();
    }

    const parts = ENTITY_TOOL.exec(toolName);
    if (!parts) return failure("TOOL_NOT_FOUND", `Unknown tool: ${toolName}`);
    const action = parts[1] as EntityAction;
    const entity = parts[2] as string;

    // Strip any MCP sentinel keys from args before they reach BusService columns
    const { requestState: argsState, ...cleanArgs } = args as Record<string, unknown> & { requestState?: string };
    const effectiveState = requestState || argsState;

    if (effectiveState) {
      const state = verifyState(effectiveState);
      if (!state) return failure("INVALID_STATE", "Invalid or expired requestState");
      if (state.entity !== entity || state.action !== action) {
        return failure("INVALID_STATE", "requestState does not match this tool call");
      }
    }

    try {
      const capabilities = await this.capabilitiesOf(caller);
      // The entity must be one the dictionary declares; an unknown one is the
      // same answer as one the caller may not read.
      const tableName = this.policy.tableName(entity);
      if (!(await this.isBusinessTable(tableName))) return notAvailable();

      const operation = ACTION_OPERATION[action];
      const id = cleanArgs.id;
      if (action !== "create" && action !== "list" && (typeof id !== "string" || !UUID.test(id))) {
        return notAvailable();
      }

      switch (action) {
        case "read":
          await this.policy.check({ entity, operation, capabilities });
          return await this.handleRead(entity, id as string);
        case "list":
          await this.policy.check({ entity, operation, capabilities });
          return await this.handleList(entity, cleanArgs, caller, capabilities);
        case "actions":
          await this.policy.check({ entity, operation, capabilities });
          return await this.handleActions(entity, id as string, caller, capabilities);
        case "create": {
          const data = this.recordData(cleanArgs.data ?? cleanArgs);
          await this.policy.check({ entity, operation, capabilities, body: data });
          return await this.handleCreate(entity, data);
        }
        case "update": {
          const version = this.versionOf(cleanArgs.version);
          if (version === undefined) return this.versionRequired();
          if (!isRecord(cleanArgs.data)) return failure("BAD_REQUEST", "Name the fields to change as `data`.");
          const data = this.recordData(cleanArgs.data);
          await this.policy.check({ entity, operation, capabilities, id: id as string, body: data, lockable: true });
          return await this.handleUpdate(entity, id as string, data, version);
        }
        case "delete":
          await this.policy.check({ entity, operation, capabilities, id: id as string, lockable: true });
          return await this.handleDelete(entity, id as string);
        case "transition": {
          const version = this.versionOf(cleanArgs.version);
          if (version === undefined) return this.versionRequired();
          await this.policy.check({ entity, operation, capabilities });
          return await this.handleTransition(entity, id as string, cleanArgs, version, caller, capabilities);
        }
      }
      return failure("TOOL_NOT_FOUND", `Unknown tool: ${toolName}`);
    } catch (err: any) {
      return this.refusal(entity, action, cleanArgs, err);
    }
  }

  /**
   * A refusal from a service, as an MCP result. A constraint violation is the code REST answers
   * with (`UNIQUE_VIOLATION`, …), through the same classifier; anything else that is not an HTTP
   * refusal is a fault.
   */
  private refusal(entity: string, action: string, args: Record<string, unknown>, err: any): McpResult {
    // "Not yours" and "not there" must not be told apart.
    if (err instanceof AccessDenied) return notAvailable();
    if (!(err instanceof HttpException)) {
      const method = action === "delete" ? "DELETE" : action === "create" ? "POST" : "PATCH";
      const mapped = err && typeof err === "object" ? mapDatabaseError(err, method) : null;
      if (mapped) return failure(mapped.code, mapped.message);
      throw err;
    }

    const status = err.getStatus();
    const response = err.getResponse();
    const body: Record<string, any> = typeof response === "string" ? { message: response } : (response as any);
    const code: string | undefined = isRecord(body.details) ? body.details.code : undefined;

    if (status === 404) return notAvailable();
    // A field-by-field validation failure is the multi-round-trip exchange; a
    // 400 that names its own code is a plain refusal.
    if (status === 400 && code === undefined) return this.buildInputRequired(entity, action, args, err);

    const message = Array.isArray(body.message)
      ? body.message.join("; ")
      : String(body.message ?? err.message ?? "Refused");
    const text =
      code === "VERSION_CONFLICT"
        ? "Version conflict — another user modified this record. Re-read and retry."
        : message;
    return failure(code ?? STATUS_CODE[status] ?? "REFUSED", text, body.details);
  }

  private versionRequired(): McpResult {
    return failure(
      "PRECONDITION_REQUIRED",
      "A change needs the version the record was read at, as `version` (read_ returns it)."
    );
  }

  private versionOf(value: unknown): number | undefined {
    const version = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
    return typeof version === "number" && Number.isInteger(version) && version >= 0 ? version : undefined;
  }

  /** A copy, so the policy's removal of a state field never reaches the caller's object. */
  private recordData(value: unknown): Record<string, any> {
    return isRecord(value) ? { ...value } : {};
  }

  private async isBusinessTable(tableName: string): Promise<boolean> {
    if (!tableName.startsWith("bus_")) return false;
    if (EntityAccessPolicy.MODEL_TABLES.has(tableName)) return true;
    const row = await this.kysely
      .selectFrom("sys_table")
      .select("table_name")
      .where("table_name", "=", tableName)
      .where("is_active", "=", true)
      .executeTakeFirst();
    return row !== undefined;
  }

  private actor(caller: McpCaller, capabilities: Capabilities) {
    return {
      id: caller.user?.id ?? null,
      name: caller.user?.name ?? null,
      capabilities,
    };
  }

  // ── the session tools ──────────────────────────────────────────────────────

  private async sessionMe(caller: McpCaller): Promise<McpResult> {
    const user = caller.user ?? {};
    const capabilities = await this.capabilitiesOf(caller);
    const permissions = await this.me.permissions(user, capabilities);
    const roles: string[] = Array.isArray(user.sysRoles) ? user.sysRoles.map(String) : capabilities.roles;
    return complete("The signed-in person.", {
      id: user.id ?? null,
      sysUserId: user.sysUserId ?? null,
      email: typeof user.email === "string" ? user.email.toLowerCase() : null,
      name: String(user.name ?? user.email ?? ""),
      roles,
      isMaster: user.isMaster === true || permissions.isMaster || capabilities.isMaster,
    });
  }

  private async catalogEntities(caller: McpCaller): Promise<McpResult> {
    const capabilities = await this.capabilitiesOf(caller);
    // The same scoping as GET /api/sys/tables, then the policy's read decision:
    // a record type listed here is one whose records the caller may read.
    const scoped = await this.sysService.findAllTables({ page: 1, limit: 1000, prefix: "bus_" }, {}, caller.user as never);
    const rows: any[] = (scoped as any)?.data ?? [];
    const entities: Array<{ table: string; entity: string; label: string; description: string }> = [];
    for (const row of rows) {
      const table = String(row.table_name);
      if (!(await this.policy.allows(capabilities, table, "read"))) continue;
      entities.push({
        table,
        entity: table.replace(/^bus_/, ""),
        label: labelOf(row, table),
        description: String(row.description ?? ""),
      });
    }
    return complete(`${entities.length} record types.`, { entities });
  }

  private async catalogAdminPages(caller: McpCaller): Promise<McpResult> {
    const capabilities = await this.capabilitiesOf(caller);
    const permissions = await this.me.permissions(caller.user ?? {}, capabilities);
    const pages = permissions.windows
      .filter((w) => w.category === "admin" && typeof w.route === "string" && w.route.startsWith("/"))
      .map((w) => ({ label: labelOf(w), route: w.route }));
    return complete(`${pages.length} administration pages.`, { pages });
  }

  private appInfo(): McpResult {
    return complete("This application.", {
      name: this.systemConfig.getAppName(),
      description: this.systemConfig.getAppDescription(),
      help: this.systemConfig.get("APP_HELP", ""),
      chatEnabled: this.systemConfig.getBoolean("CHAT_ENABLED", true),
      chatOnlyMode: this.systemConfig.getBoolean("CHAT_ONLY_MODE", false),
    });
  }

  // ── the entity tools ───────────────────────────────────────────────────────

  private async handleCreate(entity: string, data: Record<string, any>): Promise<McpResult> {
    await this.busService.validateData(entity, data, "create");
    const record = await this.busService.create(entity, data as any);
    return complete(`Created ${entity} record`, record);
  }

  private async handleRead(entity: string, id: string): Promise<McpResult> {
    const record = await this.busService.findById(entity, id);
    if (!record) return notAvailable();
    return complete(`The ${entity} record.`, record);
  }

  private async handleUpdate(
    entity: string,
    id: string,
    data: Record<string, any>,
    version: number
  ): Promise<McpResult> {
    await this.busService.validateData(entity, data, "patch");
    const record = await this.busService.update(entity, id, data as any, version);
    return complete(`Updated ${entity} record`, record);
  }

  private async handleDelete(entity: string, id: string): Promise<McpResult> {
    const promotion: any = await this.busService.remove(entity, id);
    // A delete that did not happen is not a success, on either door.
    if (promotion && promotion.deleted === false) {
      return failure("CONFLICT", String(promotion.message ?? "The delete did not happen."), promotion);
    }
    return complete(`Deleted ${entity} record ${id}`, { id, deleted: true, promotion: promotion ?? null });
  }

  private async handleList(
    entity: string,
    args: Record<string, unknown>,
    caller: McpCaller,
    capabilities: Capabilities
  ): Promise<McpResult> {
    const limit = Math.min(Math.max(Number(args.limit ?? 50) || 50, 1), 500);
    let page = Math.max(Number(args.page ?? 1) || 1, 1);
    if (args.offset !== undefined && args.page === undefined) {
      page = Math.floor(Math.max(Number(args.offset) || 0, 0) / limit) + 1;
    }
    const sort = typeof args.sort === "string" && args.sort ? args.sort : undefined;
    const orderBy = sort ? sort.replace(/^-/, "") : undefined;
    const orderDir: "asc" | "desc" | undefined = sort ? (sort.startsWith("-") ? "desc" : "asc") : undefined;
    const search = typeof args.search === "string" && args.search.trim() ? args.search.trim().slice(0, 200) : undefined;

    // `filter: { name: "contains:acme" }` is `?filter.name=contains:acme`.
    const raw: Record<string, unknown> = {};
    if (isRecord(args.filter)) {
      for (const [column, value] of Object.entries(args.filter)) {
        if (/^[a-z][a-z0-9_]{0,62}$/.test(column) && (typeof value === "string" || typeof value === "number")) {
          raw[`filter.${column}`] = String(value);
        }
      }
    }
    const filters = this.busService.parseFilters(raw as Record<string, any>);
    if (args.awaiting === "me") {
      Object.assign(
        filters,
        await this.transitionService.awaitingFilters(entity, {
          ...this.actor(caller, capabilities),
          sysUserId: caller.user?.sysUserId ?? null,
        })
      );
    }

    const result = await this.busService.list(entity, { page, limit, orderBy, orderDir, search }, filters);
    return complete(`${entity} records.`, result);
  }

  private async handleActions(
    entity: string,
    id: string,
    caller: McpCaller,
    capabilities: Capabilities
  ): Promise<McpResult> {
    const actions = await this.transitionService.availableActions(entity, id, this.actor(caller, capabilities));
    return complete(`${actions.length} actions.`, { actions });
  }

  private async handleTransition(
    entity: string,
    id: string,
    args: Record<string, unknown>,
    version: number,
    caller: McpCaller,
    capabilities: Capabilities
  ): Promise<McpResult> {
    const event = typeof args.event === "string" && args.event ? args.event : undefined;
    const to = typeof args.to === "string" && args.to ? args.to : undefined;
    if (!event && !to) return failure("BAD_REQUEST", "Name the move: `event` (from actions_) or `to`.");

    // As POST …/transition: with `data`, the fields are saved first, in the
    // status the record is in, and the move then runs on the version that left.
    let current = version;
    let afterSave = false;
    if (isRecord(args.data) && Object.keys(args.data).length > 0) {
      const data = this.recordData(args.data);
      await this.policy.check({ entity, operation: "update", capabilities, id, body: data, lockable: true });
      await this.busService.validateData(entity, data, "patch");
      const saved: any = await this.busService.update(entity, id, data as any, current);
      current = Number(saved.version);
      afterSave = true;
    }

    const result = await this.transitionService.move(
      entity,
      id,
      { event, to, version: current, afterSave },
      this.actor(caller, capabilities)
    );
    return complete(`Moved ${entity} record${event ? ` via '${event}'` : ""}`, {
      ...result.record,
      lifecycle: result.lifecycle,
      ranWorkflows: result.ranWorkflows,
    });
  }

  private buildInputRequired(
    entity: string,
    action: string,
    args: Record<string, unknown>,
    err: any
  ): McpResult {
    const details = err.response?.message || err.message || "Validation failed";
    const fieldErrors: Record<string, string> =
      typeof details === "object" && !Array.isArray(details)
        ? details
        : { _form: String(details) };

    const inputRequests = Object.entries(fieldErrors).map(([field, msg]) => ({
      name: field,
      description: String(msg),
      schema: { type: "string" as const },
    }));

    return {
      resultType: "input_required",
      content: [
        { type: "text", text: "Validation failed — please correct the following fields" },
      ],
      inputRequests,
      requestState: signState(entity, action, args as any, fieldErrors),
    };
  }
}
