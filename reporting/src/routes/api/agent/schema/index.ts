import { createFileRoute } from "@tanstack/react-router";
import { listCapabilities } from "@/lib/agent/registry";
import { serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";

/**
 * The capabilities the caller may use: name, title, description and annotations. Each one's
 * input schema is at `/api/agent/schema/:name`, because narrowing it to the caller can mean a
 * database read and a listing should not do one per capability.
 */
export const Route = createFileRoute("/api/agent/schema/")({
  server: {
    handlers: {
      GET: withApiHandler("/api/agent/schema/", async ({ request }) => {
        try {
          const { auth } = await import("@/lib/auth/config");
          const session = await auth(request);
          if (!session?.user) {
            return json(
              { success: false, error: { code: "UNAUTHORIZED", message: "Not authenticated" } },
              { status: 401 }
            );
          }

          const items = (await listCapabilities(session.user)).map((capability) => ({
            name: capability.name,
            title: capability.title,
            description: capability.description,
            effect: capability.effect,
            confirm: capability.confirm,
            longRunning: capability.longRunning,
            schema: `/api/agent/schema/${capability.name}`,
          }));
          return json({ success: true, data: { items } });
        } catch (error) {
          throw serverFailure(error, "Failed to list capabilities");
        }
      }),
    },
  },
});
