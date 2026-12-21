import { createFileRoute } from "@tanstack/react-router";
import { serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";

/**
 * Ingestion agents. GET lists them (never a mailbox password or webhook secret); POST creates one.
 * A generated webhook secret is in the answer once and nowhere after. Administrators only.
 */
export const Route = createFileRoute("/api/admin/agent-definitions/")({
  server: {
    handlers: {
      GET: withApiHandler("/api/admin/agent-definitions/", async ({ request }) => {
        try {
          const { requireAdministrator } = await import("@/lib/mcp/admin-api");
          const caller = await requireAdministrator(request);
          if ("response" in caller) return caller.response;
          const { listDefinitions } = await import("@/lib/agent/ingest/definitions");
          return json({ success: true, data: { items: await listDefinitions() } });
        } catch (error) {
          throw serverFailure(error, "Failed to list ingestion agents");
        }
      }),

      POST: withApiHandler("/api/admin/agent-definitions/", async ({ request }) => {
        try {
          const { requireAdministrator } = await import("@/lib/mcp/admin-api");
          const caller = await requireAdministrator(request);
          if ("response" in caller) return caller.response;
          const { createDefinition, definitionInputSchema } = await import("@/lib/agent/ingest/definitions");
          const parsed = definitionInputSchema.safeParse(await request.json().catch(() => null));
          if (!parsed.success) {
            return json(
              {
                success: false,
                error: {
                  code: "VALIDATION_ERROR",
                  message: "The request is not valid",
                  details: { issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
                },
              },
              { status: 422 }
            );
          }
          const created = await createDefinition(caller.user, parsed.data);
          return json(
            { success: true, data: { agent: created.summary, webhookSecret: created.webhookSecret } },
            { status: 201, headers: { "content-type": "application/json", "cache-control": "no-store" } }
          );
        } catch (error) {
          throw serverFailure(error, "Failed to create the ingestion agent");
        }
      }),
    },
  },
});
