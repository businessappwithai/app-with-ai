import { createFileRoute } from "@tanstack/react-router";
import { serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";

const NOT_FOUND = { success: false, error: { code: "NOT_FOUND", message: "Agent not found" } };

/** One ingestion agent: read, change what is safe to change, delete, or poll its mailbox now. */
export const Route = createFileRoute("/api/admin/agent-definitions/$id")({
  server: {
    handlers: {
      GET: withApiHandler("/api/admin/agent-definitions/$id", async ({ request, params }) => {
        try {
          const { requireAdministrator } = await import("@/lib/mcp/admin-api");
          const caller = await requireAdministrator(request);
          if ("response" in caller) return caller.response;
          const { getDefinitionSummary } = await import("@/lib/agent/ingest/definitions");
          const summary = await getDefinitionSummary(params.id);
          return summary ? json({ success: true, data: summary }) : json(NOT_FOUND, { status: 404 });
        } catch (error) {
          throw serverFailure(error, "Failed to read the ingestion agent");
        }
      }),

      PATCH: withApiHandler("/api/admin/agent-definitions/$id", async ({ request, params }) => {
        try {
          const { requireAdministrator } = await import("@/lib/mcp/admin-api");
          const caller = await requireAdministrator(request);
          if ("response" in caller) return caller.response;
          const { definitionPatchSchema, updateDefinition } = await import("@/lib/agent/ingest/definitions");
          const parsed = definitionPatchSchema.safeParse(await request.json().catch(() => null));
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
          return json({ success: true, data: await updateDefinition(caller.user, params.id, parsed.data) });
        } catch (error) {
          throw serverFailure(error, "Failed to update the ingestion agent");
        }
      }),

      DELETE: withApiHandler("/api/admin/agent-definitions/$id", async ({ request, params }) => {
        try {
          const { requireAdministrator } = await import("@/lib/mcp/admin-api");
          const caller = await requireAdministrator(request);
          if ("response" in caller) return caller.response;
          const { deleteDefinition } = await import("@/lib/agent/ingest/definitions");
          return (await deleteDefinition(caller.user, params.id))
            ? json({ success: true, data: { deleted: true } })
            : json(NOT_FOUND, { status: 404 });
        } catch (error) {
          throw serverFailure(error, "Failed to delete the ingestion agent");
        }
      }),

      POST: withApiHandler("/api/admin/agent-definitions/$id", async ({ request, params }) => {
        try {
          const { requireAdministrator } = await import("@/lib/mcp/admin-api");
          const caller = await requireAdministrator(request);
          if ("response" in caller) return caller.response;
          const { pollDefinition } = await import("@/lib/agent/ingest/run");
          const result = await pollDefinition(params.id, "manual");
          return json({ success: true, data: result });
        } catch (error) {
          throw serverFailure(error, "Failed to run the ingestion agent");
        }
      }),
    },
  },
});
