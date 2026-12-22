import { createFileRoute } from "@tanstack/react-router";
import { serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";

/**
 * GET /api/reports/:id/data?page=&pageSize= — a report's rows, for the caller.
 * `reportRows` (`lib/services/report-data.ts`) is the implementation, shared with
 * the `report.preview` agent capability: `report:view`, then `decideQueryRun` on
 * the report's stored SQL for this caller, now.
 */
export const Route = createFileRoute("/api/reports/$id/data")({
  server: {
    handlers: {
      GET: withApiHandler("/api/reports/$id/data", async ({ request, params }) => {
        try {
          const { auth } = await import("@/lib/auth/config");
          const session = await auth(request);
          if (!session?.user) {
            return json(
              { success: false, error: { code: "UNAUTHORIZED", message: "Not authenticated" } },
              { status: 401 }
            );
          }

          const url = new URL(request.url);
          const { reportRows } = await import("@/lib/services/report-data");
          const data = await reportRows({ actor: session.user }, params.id, {
            page: parseInt(url.searchParams.get("page") || "0", 10),
            pageSize: parseInt(url.searchParams.get("pageSize") || "50", 10),
          });
          return json({ success: true, data });
        } catch (error) {
          throw serverFailure(error, "Failed to fetch report data");
        }
      }),
    },
  },
});
