import { createFileRoute } from "@tanstack/react-router";
import { describeCapability } from "@/lib/agent/json-schema";
import { resolveCapability } from "@/lib/agent/registry";
import { serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";

/**
 * One capability's input as JSON Schema 2020-12, narrowed to the caller: the contract a form,
 * an MCP client or a voice copilot fills in. A capability the caller's roles do not allow is
 * answered as one that does not exist.
 *
 * `Cache-Control: private, no-store`: the schema depends on who asked (the data sources it
 * offers), so no shared cache may keep it.
 */
export const Route = createFileRoute("/api/agent/schema/$name")({
  server: {
    handlers: {
      GET: withApiHandler("/api/agent/schema/$name", async ({ request, params }) => {
        try {
          const { auth } = await import("@/lib/auth/config");
          const session = await auth(request);
          if (!session?.user) {
            return json(
              { success: false, error: { code: "UNAUTHORIZED", message: "Not authenticated" } },
              { status: 401 }
            );
          }

          const capability = await resolveCapability(params.name, session.user);
          if (!capability) {
            return json(
              {
                success: false,
                error: {
                  code: "NOT_FOUND",
                  message: `No capability named "${params.name}" is available to you`,
                },
              },
              { status: 404 }
            );
          }

          const description = await describeCapability(capability, session.user);
          return json(
            { success: true, data: description },
            {
              headers: {
                "content-type": "application/json",
                "cache-control": "private, no-store",
              },
            }
          );
        } catch (error) {
          throw serverFailure(error, "Failed to describe capability");
        }
      }),
    },
  },
});
