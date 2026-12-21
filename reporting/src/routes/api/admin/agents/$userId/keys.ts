import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";

const issueSchema = z.object({
  keyName: z.string().trim().min(1).max(120),
  expiresAt: z.string().datetime().optional(),
});

/** Issue another key for an agent account. The key is in the answer once and nowhere after. */
export const Route = createFileRoute("/api/admin/agents/$userId/keys")({
  server: {
    handlers: {
      POST: withApiHandler(
        "/api/admin/agents/$userId/keys",
        async ({ request, params }: { request: Request; params: { userId: string } }) => {
          try {
            const { requireAdministrator, auditAgentChange } = await import("@/lib/mcp/admin-api");
            const caller = await requireAdministrator(request);
            if ("response" in caller) return caller.response;

            const parsed = issueSchema.safeParse(await request.json().catch(() => null));
            if (!parsed.success) {
              return json(
                {
                  success: false,
                  error: { code: "VALIDATION_ERROR", message: "The request is not valid" },
                },
                { status: 422 }
              );
            }
            const { issueKey } = await import("@/lib/mcp/agent-keys");
            const issued = await issueKey(
              params.userId,
              parsed.data.keyName,
              caller.user.id,
              parsed.data.expiresAt
            );
            auditAgentChange(caller.user, "update", params.userId, {
              operation: "issueAgentKey",
              keyId: issued.keyId,
            });
            return json({ success: true, data: issued }, { status: 201 });
          } catch (error) {
            throw serverFailure(error, "Failed to issue the key");
          }
        }
      ),
    },
  },
});
