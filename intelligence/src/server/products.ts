/**
 * The two products, reached as the signed-in person and nobody else, through their MCP servers only.
 *
 * Nothing here decides access. Every call carries that person's own session,
 * so the generated application's guards and the reporting platform's
 * permission checks give the answer; a refusal from either is passed on as a
 * refusal. There is no service account and no elevated path.
 *
 * Every read and write of data is an MCP tool call (`mcp/client.ts`): the application's
 * `POST /api/mcp` and the reporting platform's `POST <base>/api/mcp`. What stays plain HTTP carries
 * no data: the browser's sign-in (`app.ts`), the reporting session's delegation (below) and the
 * pages opened in the frame. `__tests__/mcp-only.test.ts` holds that.
 */
import type { AssistantConfig } from "./config";
import { McpClient, ProductError } from "./mcp/client";
import { signStatement } from "./signing";

export { ProductError };

/** The person, as the generated application describes them. */
export interface Person {
  email: string;
  name: string;
  roles: string[];
  isMaster: boolean;
}

export interface EntityInfo {
  /** Storage key, e.g. `bus_account`. Used in addresses and API calls, never shown. */
  table: string;
  /** The label a person sees, e.g. "Account". */
  label: string;
  description: string;
}

export interface AdminPage {
  label: string;
  route: string;
}

export interface ChatSwitches {
  enabled: boolean;
  chatOnly: boolean;
  appName: string;
}

const SAFE_NAME = /^[a-z][a-z0-9_]{0,62}$/;
const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export const isSafeName = (value: unknown): value is string =>
  typeof value === "string" && SAFE_NAME.test(value);
export const isSafeId = (value: unknown): value is string =>
  typeof value === "string" && SAFE_ID.test(value);

/** A JSON object an API answered with. Its values are read, never trusted. */
export type JsonObject = Record<string, unknown>;

/** The value when it is a JSON object, else an empty one. */
export const asObject = (value: unknown): JsonObject =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? (value as JsonObject) : {};

/** A list answer's rows: the array itself, or the `data` of an envelope; each row an object. */
const rowsOf = (body: unknown): JsonObject[] => {
  const list = Array.isArray(body) ? body : asObject(body).data;
  return Array.isArray(list) ? list.map(asObject) : [];
};

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * The header that tells the application a call is the assistant's own. In
 * chat-only mode the application answers only requests that came through the
 * assistant; a page in the frame carries the embed cookie, and the assistant's
 * server-side calls carry this. It names nobody and grants nothing — the
 * person's session cookie, sent beside it, is still what every guard reads.
 */
export const BRIDGE_HEADER = "x-chat-bridge";

let bridge: { until: number; value: string } | null = null;

async function bridgeStatement(config: AssistantConfig): Promise<string> {
  if (bridge && bridge.until > Date.now()) return bridge.value;
  const value = await signStatement(config.bridgeSecret, { aud: "bridge", sub: "assistant" }, 300);
  bridge = { until: Date.now() + 240_000, value };
  return value;
}

/**
 * The application's entity tools are named `<action>_<entity>`, the entity being the table without
 * `bus_` (`list_account` for `bus_account`). Anything that is not a business table has no tool, and
 * is answered as missing — the same answer the application gives an entity the person may not read.
 */
export function entityToolName(action: string, table: string): string {
  if (!isSafeName(table) || !table.startsWith("bus_") || table.length <= 4) {
    throw new ProductError(404, "That record or record type is not available.", "NOT_FOUND");
  }
  return `${action}_${table.slice(4)}`;
}

/** The generated application, through its MCP server, as one person (their session cookie). */
export class AppClient {
  private readonly mcp: McpClient;

  constructor(config: AssistantConfig, cookie: string) {
    this.mcp = new McpClient(`${config.appApiUrl}/api/mcp`, async () => ({
      cookie,
      origin: config.publicOrigin,
      [BRIDGE_HEADER]: await bridgeStatement(config),
    }));
  }

  async me(): Promise<Person | null> {
    try {
      const user = asObject(await this.mcp.call("session_me", {}));
      if (!user.email) return null;
      return {
        email: String(user.email).toLowerCase(),
        name: String(user.name ?? user.email),
        roles: Array.isArray(user.roles) ? user.roles.map(String) : [],
        isMaster: user.isMaster === true,
      };
    } catch (error) {
      if (error instanceof ProductError && (error.status === 401 || error.status === 403))
        return null;
      throw error;
    }
  }

  async switches(): Promise<ChatSwitches> {
    const info = asObject(await this.mcp.call("app_info", {}));
    return {
      // An application generated before the switches existed has neither key;
      // the container being deployed is then the whole decision.
      enabled: info.chatEnabled !== false,
      chatOnly: info.chatOnlyMode === true,
      appName: String(info.name ?? "Application"),
    };
  }

  /** The business entities this person may read. The application scopes the list. */
  async entities(): Promise<EntityInfo[]> {
    const body = asObject(await this.mcp.call("catalog_entities", {}));
    return rowsOf(body.entities)
      .filter((row): row is JsonObject & { table: string } => isSafeName(row.table))
      .map((row) => ({
        table: row.table,
        label: String(row.label ?? row.table),
        description: String(row.description ?? ""),
      }));
  }

  async adminPages(): Promise<AdminPage[]> {
    const body = asObject(await this.mcp.call("catalog_admin_pages", {}));
    return rowsOf(body.pages)
      .filter(
        (page): page is JsonObject & { route: string } =>
          typeof page.route === "string" && page.route.startsWith("/")
      )
      .map((page) => ({ label: String(page.label ?? page.route), route: String(page.route) }));
  }

  async list(
    table: string,
    query: { search?: string; awaiting?: boolean; limit?: number }
  ): Promise<{ rows: JsonObject[]; total: number }> {
    const answer = await this.mcp.call(entityToolName("list", table), {
      limit: Math.min(query.limit ?? 10, 50),
      ...(query.search ? { search: query.search } : {}),
      ...(query.awaiting ? { awaiting: "me" } : {}),
    });
    const rows = rowsOf(answer);
    return { rows, total: Number(asObject(asObject(answer).meta).total ?? rows.length) };
  }

  async record(table: string, id: string): Promise<JsonObject> {
    const body = asObject(await this.mcp.call(entityToolName("read", table), { id }));
    return body.data !== undefined ? asObject(body.data) : body;
  }

  /** The moves this person may press on the record now. */
  async actions(
    table: string,
    id: string
  ): Promise<{ event: string; to: string; label: string }[]> {
    const body = asObject(await this.mcp.call(entityToolName("actions", table), { id }));
    return rowsOf(body.actions)
      .filter((row): row is JsonObject & { event: string } => typeof row.event === "string")
      .map((row) => ({
        event: row.event,
        to: String(row.to ?? ""),
        label: String(row.label ?? row.event),
      }));
  }

  /** Press an action button, naming the version the record was read at. */
  async move(table: string, id: string, event: string, version: number): Promise<void> {
    await this.mcp.call(entityToolName("transition", table), { id, event, version });
  }

  /** Create one record. The application's create guard, rules and workflows answer as for the form. */
  async create(table: string, data: Record<string, unknown>): Promise<{ id: string | null }> {
    const body = asObject(await this.mcp.call(entityToolName("create", table), { data }));
    const record = body.data !== undefined ? asObject(body.data) : body;
    return { id: typeof record.id === "string" ? record.id : null };
  }

  /** Save some fields, naming the version the record was read at. */
  async update(
    table: string,
    id: string,
    data: Record<string, unknown>,
    version: number
  ): Promise<void> {
    await this.mcp.call(entityToolName("update", table), { id, data, version });
  }
}

/** Rows a report preview may return; the platform's own cap. */
const REPORT_PREVIEW_MAX_ROWS = 50;

/** The reporting platform, through its MCP server, with a session delegated for one person. */
export class ReportClient {
  private readonly mcp: McpClient;

  constructor(config: AssistantConfig, session: ReportSession) {
    this.mcp = new McpClient(`${config.reportUrl}${config.reportBasePath}/api/mcp`, async () => ({
      cookie: session.cookie,
      origin: config.publicOrigin,
    }));
  }

  async search(query: string, limit = 10): Promise<JsonObject[]> {
    const body = await this.mcp.call("catalog_search", {
      q: query,
      limit: Math.min(Math.max(limit, 1), 50),
    });
    return rowsOf(asObject(body).items);
  }

  /** A definition as the platform describes it; handed to the model as untrusted data, never read here. */
  async definition(kind: "report" | "chart" | "dashboard", id: string): Promise<unknown> {
    return this.mcp.call(`${kind}_get`, { id });
  }

  /** What a chart draws, as this person: refused when its query reads a table their role may not. */
  async chartData(id: string): Promise<unknown> {
    return this.mcp.call("chart_show", { id });
  }

  /** A report's first rows, as this person: refused when its query reads a table their role may not. */
  async reportData(id: string, pageSize = 20): Promise<unknown> {
    return this.mcp.call("report_preview", {
      id,
      rows: Math.min(Math.max(pageSize, 1), REPORT_PREVIEW_MAX_ROWS),
    });
  }
}

export interface ReportSession {
  /** `name=value`, ready for a `Cookie` request header. */
  cookie: string;
  /** Complete `Set-Cookie` headers, relayed to the browser when a reporting page is opened. */
  setCookie: string[];
  expiresAt: number;
}

/**
 * Ask the reporting platform for a session for this person.
 *
 * The assertion names them and their application roles, read from the
 * application a moment ago — never from the browser. The platform creates the
 * person on first use and gives them the reporting roles of the same names.
 */
export async function delegateReportSession(
  config: AssistantConfig,
  person: Person
): Promise<ReportSession> {
  const assertion = await signStatement(
    config.bridgeSecret,
    {
      aud: "report-delegate",
      sub: person.email,
      name: person.name,
      roles: person.roles,
      admin: person.isMaster,
    },
    60
  );
  const response = await fetch(`${config.reportUrl}${config.reportBasePath}/api/chat/delegate`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: config.publicOrigin },
    body: JSON.stringify({ assertion }),
  });
  const body = asObject(await readJson(response));
  if (!response.ok || !Array.isArray(body.setCookie) || body.setCookie.length === 0) {
    throw new ProductError(response.status, "The reporting platform did not accept the sign-in");
  }
  const setCookie: string[] = body.setCookie.map(String);
  return {
    cookie: setCookie.map((header) => header.split(";")[0]).join("; "),
    setCookie,
    expiresAt: Number(body.expiresAt ?? Date.now() + 10 * 60 * 1000),
  };
}
