/**
 * MCP 2026-07-28 Controller
 *
 * Single POST /mcp route handling JSON-RPC dispatch for the Model Context
 * Protocol. Stateless — every request carries its own auth and state.
 *
 * Supported methods:
 *   - server/discover  — capabilities and protocol version
 *   - tools/list       — the caller's tools: the session tools, and per entity
 *                        the operations their roles allow
 *   - tools/call       — dispatches via McpService, which asks the same
 *                        EntityAccessPolicy the REST routes' guard asks
 *
 * Auth: same SessionAuthGuard as the REST API — so chat-only mode holds here
 * too, and the caller's capabilities are on the request. The
 * MCP-Protocol-Version header is required; it must be 2026-07-28.
 */

import {
  Controller,
  Post,
  HttpCode,
  Req,
  Res,
  HttpStatus,
  UseGuards,
} from "@nestjs/common";
import { SessionAuthGuard } from "../auth/guards/session-auth.guard";
import { McpService, type McpCaller } from "./mcp.service";
import { mcpStateConfigured } from "./mcp-state";

const PROTOCOL_VERSION = "2026-07-28";
const SERVER_NAME = "appwithai-mcp";
const SERVER_VERSION = "1.0.0";

interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number;
  method: string;
  params?: Record<string, unknown>;
}

function jsonRpcResponse(id: string | number | null, result: unknown) {
  return { jsonrpc: "2.0", id, result };
}

function jsonRpcError(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown
) {
  return { jsonrpc: "2.0", id, error: { code, message, ...(data ? { data } : {}) } };
}

/** Who is calling, as SessionAuthGuard left it on the request. */
function callerOf(req: any): McpCaller {
  return { user: req?.user ?? {}, capabilities: req?.capabilities };
}

@Controller("mcp")
export class McpController {
  constructor(private readonly mcpService: McpService) {}

  // A JSON-RPC answer is a 200 — Nest's default for a POST is 201, which the
  // reporting platform's server never sends and a JSON-RPC client does not expect.
  @Post()
  @HttpCode(HttpStatus.OK)
  @UseGuards(SessionAuthGuard)
  async handleMcp(
    @Req() req: any,
    @Res() reply: any
  ): Promise<void> {
    if (!mcpStateConfigured()) {
      reply.status(HttpStatus.SERVICE_UNAVAILABLE).send(
        jsonRpcError(null, -32603, "The MCP server is not configured on this installation (MCP_STATE_SECRET)")
      );
      return;
    }

    const protocolVersion = req.headers["mcp-protocol-version"];
    if (protocolVersion !== PROTOCOL_VERSION) {
      reply.status(HttpStatus.BAD_REQUEST).send(
        jsonRpcError(null, -32600, `Unsupported MCP protocol version. Required: ${PROTOCOL_VERSION}`)
      );
      return;
    }

    const body = req.body as JsonRpcRequest;
    if (!body || body.jsonrpc !== "2.0" || !body.method) {
      reply.status(HttpStatus.BAD_REQUEST).send(
        jsonRpcError(null, -32600, "Invalid JSON-RPC 2.0 request")
      );
      return;
    }

    const id = body.id ?? null;

    try {
      switch (body.method) {
        case "server/discover":
          reply.send(
            jsonRpcResponse(id, {
              protocolVersion: PROTOCOL_VERSION,
              supportedVersions: [PROTOCOL_VERSION],
              capabilities: {
                tools: {},
              },
              serverInfo: {
                name: SERVER_NAME,
                version: SERVER_VERSION,
              },
              instructions:
                "This MCP server exposes this application's business records as tools, for " +
                "the signed-in person and with their access only: tools/list names only what " +
                "they may use. session_me, catalog_entities, catalog_admin_pages and app_info " +
                "describe the person and the application; read_, list_, actions_, update_, " +
                "transition_, create_ and delete_ work on one record type. An update or a move " +
                "names the version the record was read at. A record that is not available and " +
                "one that does not exist give the same answer. Validation failures return " +
                "input_required with field-level errors.",
            })
          );
          return;

        case "tools/list": {
          const tools = await this.mcpService.listTools(callerOf(req));
          reply.send(jsonRpcResponse(id, { tools }));
          return;
        }

        case "tools/call": {
          const params = body.params || {};
          const toolName = params.name as string;
          const args = (params.arguments || {}) as Record<string, unknown>;
          const requestState = params.requestState as string | undefined;

          if (!toolName) {
            reply.send(
              jsonRpcError(id, -32602, "Missing required parameter: name")
            );
            return;
          }

          const result = await this.mcpService.callTool(
            toolName,
            args,
            callerOf(req),
            requestState
          );

          reply.send(jsonRpcResponse(id, result));
          return;
        }

        default:
          reply.send(
            jsonRpcError(id, -32601, `Method not found: ${body.method}`)
          );
          return;
      }
    } catch (err: any) {
      reply.status(HttpStatus.INTERNAL_SERVER_ERROR).send(
        jsonRpcError(id, -32603, err.message || "Internal error")
      );
    }
  }
}
