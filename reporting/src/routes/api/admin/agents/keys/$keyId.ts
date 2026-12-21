import { createFileRoute } from "@tanstack/react-router";
import { serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";

/** Revoke a key. It stops authenticating on the next request. */
export const Route = createFileRoute("/api/admin/agents/keys/$keyId")({
  server: {
    handlers: {
      DELETE: withApiHandler(
        "/api/admin/agents/keys/$keyId",
        async ({ request, params }: { request: Request; params: { keyId: string } }) => {
          try {
            const { requireAdministrator, auditAgentChange } = await import("@/lib/mcp/admin-api");
            const caller = await requireAdministrator(request);
            if ("response" in caller) return caller.response;

            const { revokeKey } = await import("@/lib/mcp/agent-keys");
            if (!(await revokeKey(params.keyId))) {
              return json(
                { success: false, error: { code: "NOT_FOUND", message: "No such key" } },
                { status: 404 }
              );
            }
            auditAgentChange(caller.user, "delete", params.keyId, {
              operation: "revokeAgentKey",
            });
            return json({ success: true, data: { revoked: true } });
          } catch (error) {
            throw serverFailure(error, "Failed to revoke the key");
          }
        }
      ),
    },
  },
});
