import { createFileRoute } from "@tanstack/react-router";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";

/**
 * GET /api/search?q=&limit= — reports, charts, dashboards and saved queries by
 * name or description, in one call. `searchCatalog` (`lib/services/catalog.ts`)
 * is the implementation, shared with the `catalog.search` agent capability:
 * each kind is searched only when the caller's role grants its `:view`.
 */
export const Route = createFileRoute("/api/search")({
  server: {
    handlers: {
      GET: withApiHandler("/api/search", async ({ request }) => {
        const { auth } = await import("@/lib/auth/config");
        const session = await auth(request);
        if (!session?.user) {
          return json(
            { success: false, error: { code: "UNAUTHORIZED", message: "Not authenticated" } },
            { status: 401 }
          );
        }

        const { searchParams } = new URL(request.url);
        const { searchCatalog } = await import("@/lib/services/catalog");
        const { items } = await searchCatalog(
          { actor: session.user },
          {
            q: searchParams.get("q") ?? "",
            limit: parseInt(searchParams.get("limit") || "10", 10) || 10,
          }
        );
        return json({ success: true, items });
      }),
    },
  },
});
