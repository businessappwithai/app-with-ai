import { createFileRoute } from "@tanstack/react-router";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";

/**
 * The MCP 2026-07-28 server, `POST /api/mcp` (`/report/api/mcp` through a generated project's
 * gateway). Stateless JSON-RPC: each request carries its own credential and protocol version.
 *
 * Who is calling: an `Authorization: Bearer ersk_…` key stands for an agent account; without
 * one the platform's session cookie stands for a person. A bearer header that is not a valid key
 * is refused, never quietly treated as a cookie request.
 *
 * Off unless `REPORTING_MCP_ENABLED=1`, and then `MCP_STATE_SECRET` (32+ characters) must be set.
 * Browsers are not callers here: there is no CORS, because the callers are agents and the
 * gateway's own pages, and an agent is not a browser.
 */

const RPC_PARSE_ERROR = -32700;
const RPC_INTERNAL = -32603;

function rpcFailure(status: number, code: number, message: string, headers?: HeadersInit) {
  return json(
    { jsonrpc: "2.0", id: null, error: { code, message } },
    { status, ...(headers !== undefined && { headers: { "content-type": "application/json", ...headers } }) }
  );
}

export const Route = createFileRoute("/api/mcp")({
  server: {
    handlers: {
      POST: withApiHandler("/api/mcp", async ({ request }) => {
        const { readMcpConfig } = await import("@/lib/mcp/config");
        const config = readMcpConfig();
        if (!config.enabled) {
          return json({ success: false, error: { code: "NOT_FOUND", message: "Not found." } }, { status: 404 });
        }
        if (config.secret === undefined) {
          return rpcFailure(503, RPC_INTERNAL, "The MCP server is not configured on this installation");
        }

        const { bearerKey, authenticateKey } = await import("@/lib/mcp/agent-keys");
        const authorization = request.headers.get("authorization");
        let caller: import("@/lib/auth/session").SessionUser | undefined;

        if (authorization !== null) {
          const key = bearerKey(authorization);
          const verdict = key === null ? undefined : await authenticateKey(key);
          if (verdict === undefined || !verdict.ok) {
            // One answer for every reason, so a key cannot be probed for whether it ever existed.
            return rpcFailure(401, -32001, "The agent key is not valid", {
              "www-authenticate": 'Bearer realm="enterprise-reporting"',
            });
          }
          caller = verdict.user;
        } else {
          const { auth } = await import("@/lib/auth/config");
          caller = (await auth(request))?.user;
          if (!caller) {
            return rpcFailure(401, -32001, "Not authenticated", {
              "www-authenticate": 'Bearer realm="enterprise-reporting"',
            });
          }
        }

        const { mcpRateLimiter, realMcpDeps } = await import("@/lib/mcp/server");
        const decision = mcpRateLimiter().hit(caller.id);
        if (!decision.allowed) {
          return rpcFailure(429, -32002, "Too many requests. Try again shortly.", {
            "retry-after": String(decision.retryAfterSeconds),
          });
        }

        let body: unknown;
        try {
          body = await request.json();
        } catch {
          return rpcFailure(400, RPC_PARSE_ERROR, "The request body is not valid JSON");
        }

        const { handleMcp } = await import("@/lib/mcp/protocol");
        try {
          const answer = await handleMcp(
            {
              protocolVersion: request.headers.get("mcp-protocol-version"),
              body,
              caller,
              headerIdempotencyKey: request.headers.get("idempotency-key") ?? undefined,
            },
            realMcpDeps(config.secret)
          );
          return json(answer.body, { status: answer.status });
        } catch (error) {
          // The cause is logged by the wrapper; the agent is told nothing it could act on.
          const { classify } = await import("@/lib/errors/app-error");
          const classified = classify(error);
          return rpcFailure(classified.status >= 500 ? 500 : classified.status, RPC_INTERNAL, classified.message);
        }
      }),
    },
  },
});
