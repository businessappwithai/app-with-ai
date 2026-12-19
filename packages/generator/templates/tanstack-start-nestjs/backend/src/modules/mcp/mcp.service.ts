/**
 * MCP 2026-07-28 Service
 *
 * Builds the tool list from the Application Dictionary and dispatches
 * tools/call to BusService. Validation failures return MRTR input_required
 * responses with signed requestState handles.
 */

import { Injectable, Inject } from "@nestjs/common";
import { Kysely } from "kysely";
import { KYSELY_CONNECTION } from "../../database/database.constants";
import { BusService } from "../bus/bus.service";
import { TransitionService } from "../bus/transition.service";
import { metadataToJsonSchema } from "../../common/mcp-schema";
import { signState, verifyState } from "./mcp-state";

interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

interface McpResult {
  resultType: "complete" | "input_required" | "error";
  content?: Array<{ type: string; text?: string; data?: unknown }>;
  inputRequests?: Array<{
    name: string;
    description: string;
    schema: Record<string, unknown>;
  }>;
  requestState?: string;
}

@Injectable()
export class McpService {
  constructor(
    @Inject(KYSELY_CONNECTION) private readonly kysely: Kysely<any>,
    private readonly busService: BusService,
    private readonly transitionService: TransitionService
  ) {}

  async listTools(): Promise<McpTool[]> {
    const tables = await this.kysely
      .selectFrom("sys_table")
      .select(["table_name", "name", "description"])
      .where("is_active", "=", true)
      .where("table_name", "like", "bus_%")
      .execute();

    const tools: McpTool[] = [];

    for (const table of tables) {
      const entity = table.table_name.replace(/^bus_/, "");
      let metadata;
      try {
        metadata = await this.busService.getEntityMetadata(entity);
      } catch {
        continue;
      }

      const description =
        table.description ||
        table.name ||
        `Manage ${entity} records`;

      const createSchema = metadataToJsonSchema(entity, metadata.columns, {
        basePath: "/api/bus",
        windowHelp: description,
        mode: "create",
      });

      const updateSchema = metadataToJsonSchema(entity, metadata.columns, {
        basePath: "/api/bus",
        windowHelp: description,
        mode: "update",
      });

      tools.push({
        name: `create_${entity}`,
        description: `Create a new ${entity} record`,
        inputSchema: createSchema as unknown as Record<string, unknown>,
      });

      tools.push({
        name: `read_${entity}`,
        description: `Read a ${entity} record by ID`,
        inputSchema: {
          type: "object",
          required: ["id"],
          properties: {
            id: { type: "string", format: "uuid", title: "Record ID" },
          },
        },
      });

      tools.push({
        name: `update_${entity}`,
        description: `Update an existing ${entity} record`,
        inputSchema: {
          type: "object",
          required: ["id"],
          properties: {
            id: { type: "string", format: "uuid", title: "Record ID" },
            data: updateSchema as unknown as Record<string, unknown>,
            version: {
              type: "integer",
              title: "Record version for optimistic locking",
            },
          },
        },
      });

      tools.push({
        name: `list_${entity}`,
        description: `List ${entity} records with optional filters`,
        inputSchema: {
          type: "object",
          properties: {
            limit: {
              type: "integer",
              minimum: 1,
              maximum: 500,
              default: 50,
              title: "Max records to return",
            },
            offset: {
              type: "integer",
              minimum: 0,
              default: 0,
              title: "Number of records to skip",
            },
            sort: {
              type: "string",
              title: "Sort column (prefix with - for descending)",
            },
          },
        },
      });

      tools.push({
        name: `delete_${entity}`,
        description: `Delete a ${entity} record by ID`,
        inputSchema: {
          type: "object",
          required: ["id"],
          properties: {
            id: { type: "string", format: "uuid", title: "Record ID" },
          },
        },
      });

      if (metadata.table.lifecycle) {
        tools.push({
          name: `transition_${entity}`,
          description: `Move a ${entity} record to a new lifecycle state`,
          inputSchema: {
            type: "object",
            required: ["id", "event"],
            properties: {
              id: { type: "string", format: "uuid", title: "Record ID" },
              event: { type: "string", title: "Transition event name" },
              data: {
                type: "object",
                title: "Optional data to save before transitioning",
              },
            },
          },
        });
      }
    }

    return tools;
  }

  async callTool(
    toolName: string,
    args: Record<string, unknown>,
    userId: string,
    requestState?: string
  ): Promise<McpResult> {
    const parts = toolName.match(/^(create|read|update|delete|list|transition)_(.+)$/);
    if (!parts) {
      return {
        resultType: "error",
        content: [{ type: "text", text: `Unknown tool: ${toolName}` }],
      };
    }

    const [, action, entity] = parts;

    // Strip any MCP sentinel keys from args before they reach BusService columns
    const { requestState: argsState, ...cleanArgs } = args as Record<string, unknown> & { requestState?: string };
    const effectiveState = requestState || argsState;

    if (effectiveState) {
      const state = verifyState(effectiveState);
      if (!state) {
        return {
          resultType: "error",
          content: [{ type: "text", text: "Invalid or expired requestState" }],
        };
      }
      if (state.entity !== entity || state.action !== action) {
        return {
          resultType: "error",
          content: [
            { type: "text", text: "requestState does not match this tool call" },
          ],
        };
      }
    }

    try {
      switch (action) {
        case "create":
          return await this.handleCreate(entity, cleanArgs);
        case "read":
          return await this.handleRead(entity, cleanArgs);
        case "update":
          return await this.handleUpdate(entity, cleanArgs);
        case "delete":
          return await this.handleDelete(entity, cleanArgs);
        case "list":
          return await this.handleList(entity, cleanArgs);
        case "transition":
          return await this.handleTransition(entity, cleanArgs, userId);
        default:
          return {
            resultType: "error",
            content: [{ type: "text", text: `Unknown action: ${action}` }],
          };
      }
    } catch (err: any) {
      if (err.status === 400 || err.statusCode === 400) {
        return this.buildInputRequired(entity, action, cleanArgs, err);
      }
      if (err.status === 409 || err.statusCode === 409) {
        return {
          resultType: "error",
          content: [
            {
              type: "text",
              text:
                err.response?.details?.code === "VERSION_CONFLICT"
                  ? "Version conflict — another user modified this record. Re-read and retry."
                  : err.message || "Conflict",
            },
          ],
        };
      }
      throw err;
    }
  }

  private async handleCreate(
    entity: string,
    args: Record<string, unknown>
  ): Promise<McpResult> {
    const record = await this.busService.create(entity, args as any);
    return {
      resultType: "complete",
      content: [
        { type: "text", text: `Created ${entity} record` },
        { type: "text", data: record },
      ],
    };
  }

  private async handleRead(
    entity: string,
    args: Record<string, unknown>
  ): Promise<McpResult> {
    const record = await this.busService.findById(entity, args.id as string);
    if (!record) {
      return {
        resultType: "error",
        content: [{ type: "text", text: `${entity} record not found` }],
      };
    }
    return {
      resultType: "complete",
      content: [{ type: "text", data: record }],
    };
  }

  private async handleUpdate(
    entity: string,
    args: Record<string, unknown>
  ): Promise<McpResult> {
    const data = (args.data || args) as Record<string, unknown>;
    const id = args.id as string;
    const version =
      args.version != null ? Number(args.version) : undefined;

    const record = await this.busService.update(entity, id, data as any, version);
    return {
      resultType: "complete",
      content: [
        { type: "text", text: `Updated ${entity} record` },
        { type: "text", data: record },
      ],
    };
  }

  private async handleDelete(
    entity: string,
    args: Record<string, unknown>
  ): Promise<McpResult> {
    const id = args.id as string;
    await this.busService.remove(entity, id);
    return {
      resultType: "complete",
      content: [{ type: "text", text: `Deleted ${entity} record ${id}` }],
    };
  }

  private async handleList(
    entity: string,
    args: Record<string, unknown>
  ): Promise<McpResult> {
    const limit = Number(args.limit ?? 50);
    const offset = Number(args.offset ?? 0);
    const sort = args.sort as string | undefined;

    const query: any = {
      limit: Math.min(limit, 500),
      offset,
    };

    if (sort) {
      const desc = sort.startsWith("-");
      query.sort = desc ? sort.slice(1) : sort;
      query.order = desc ? "desc" : "asc";
    }

    const result = await this.busService.findAll(entity, query);
    return {
      resultType: "complete",
      content: [{ type: "text", data: result }],
    };
  }

  private async handleTransition(
    entity: string,
    args: Record<string, unknown>,
    userId: string
  ): Promise<McpResult> {
    const id = args.id as string;
    const event = args.event as string;

    const result = await this.transitionService.move(
      entity,
      id,
      { event },
      { id: userId, name: "MCP Agent" }
    );
    return {
      resultType: "complete",
      content: [
        { type: "text", text: `Transitioned ${entity} record via '${event}'` },
        { type: "text", data: result },
      ],
    };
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
