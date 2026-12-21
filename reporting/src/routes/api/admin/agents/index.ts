import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";

const createSchema = z.object({
  name: z.string().trim().min(1).max(120),
  roleIds: z.array(z.string().min(1).max(64)).max(20),
  keyName: z.string().trim().min(1).max(120).default("default"),
  expiresAt: z.string().datetime().optional(),
});

/**
 * Agent accounts for the MCP server. GET lists every key (never its hash); POST creates an agent
 * account with its roles and its first key, which is in the answer once and nowhere after.
 */
export const Route = createFileRoute("/api/admin/agents/")({
  server: {
    handlers: {
      GET: withApiHandler("/api/admin/agents/", async ({ request }) => {
        try {
          const { requireAdministrator } = await import("@/lib/mcp/admin-api");
          const caller = await requireAdministrator(request);
          if ("response" in caller) return caller.response;
          const { listKeys } = await import("@/lib/mcp/agent-keys");
          return json({ success: true, data: { items: await listKeys() } });
        } catch (error) {
          throw serverFailure(error, "Failed to list agent keys");
        }
      }),

      POST: withApiHandler("/api/admin/agents/", async ({ request }) => {
        try {
          const { requireAdministrator, auditAgentChange } = await import("@/lib/mcp/admin-api");
          const caller = await requireAdministrator(request);
          if ("response" in caller) return caller.response;

          const parsed = createSchema.safeParse(await request.json().catch(() => null));
          if (!parsed.success) {
            return json(
              {
                success: false,
                error: {
                  code: "VALIDATION_ERROR",
                  message: "The request is not valid",
                  details: {
                    issues: parsed.error.issues.map((issue) => ({
                      path: issue.path.join("."),
                      message: issue.message,
                    })),
                  },
                },
              },
              { status: 422 }
            );
          }

          const { createAgentAccount } = await import("@/lib/mcp/agent-keys");
          const created = await createAgentAccount({ ...parsed.data, createdBy: caller.user.id });
          auditAgentChange(caller.user, "create", created.userId, {
            operation: "createAgentAccount",
            name: parsed.data.name,
            roleIds: parsed.data.roleIds,
            keyId: created.keyId,
          });
          return json(
            {
              success: true,
              data: {
                userId: created.userId,
                keyId: created.keyId,
                prefix: created.prefix,
                key: created.key,
              },
            },
            { status: 201 }
          );
        } catch (error) {
          throw serverFailure(error, "Failed to create the agent account");
        }
      }),
    },
  },
});
