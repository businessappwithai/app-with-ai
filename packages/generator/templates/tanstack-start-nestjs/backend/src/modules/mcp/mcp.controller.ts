/**
 * MCP 2026-07-28 Controller
 *
 * Single POST /mcp route handling JSON-RPC dispatch for the Model Context
 * Protocol. Stateless — every request carries its own auth and state.
 *
 * Supported methods:
 *   - server/discover  — capabilities and protocol version
 *   - tools/list       — one tool per entity CRUD action
 *   - tools/call       — dispatches to BusService via McpService
 *
 * Auth: same SessionAuthGuard as the REST API. The MCP-Protocol-Version
 * header is required; the protocol version must be 2026-07-28.
 */

import {
  Controller,
  Post,
  Req,
  Res,
  HttpStatus,
  UseGuards,
} from "@nestjs/common";
import { SessionAuthGuard } from "../auth/guards/session-auth.guard";
import { McpService } from "./mcp.service";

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

@Controller("mcp")
export class McpController {
  constructor(private readonly mcpService: McpService) {}

  @Post()
  @UseGuards(SessionAuthGuard)
  async handleMcp(
    @Req() req: any,
    @Res() reply: any
  ): Promise<void> {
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
                "This MCP server exposes CRUD and lifecycle tools for every business entity " +
                "in this application. Use tools/list to discover available tools, then " +
                "tools/call to interact with records. Validation failures return " +
                "input_required with field-level errors.",
            })
          );
          return;

        case "tools/list":
          const tools = await this.mcpService.listTools();
          reply.send(jsonRpcResponse(id, { tools }));
          return;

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

          const user = (req as any).user;
          const userId = user?.sysUserId || user?.id || "unknown";

          const result = await this.mcpService.callTool(
            toolName,
            args,
            userId,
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
