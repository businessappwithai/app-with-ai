import { createFileRoute } from "@tanstack/react-router";
import { recordFailure } from "@/lib/logging/request-context";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";
import { refuseWithoutPermission } from "@/lib/permissions/resource-guard";

async function getSession(_request: Request) {
  const { getAuthSession } = await import("@/lib/auth/config");
  return getAuthSession();
}

export const Route = createFileRoute("/api/charts/$id/filters")({
  server: {
    handlers: {
      GET: withApiHandler("/api/charts/$id/filters", async ({ request, params }) => {
        try {
          const session = await getSession(request);
          if (!session) {
            return json({ error: "Unauthorized" }, { status: 401 });
          }

          // The response carries each filter's `filter_query` SQL.
          const denied = refuseWithoutPermission(session.user, "chart", "view");
          if (denied) return denied;

          const { getDb } = await import("@/lib/db/config");
          const filters = await getDb()
            .selectFrom("chart_filters as cf")
            .innerJoin("filter_definitions as fd", "cf.filter_id", "fd.id")
            .select([
              "cf.id",
              "cf.chart_id",
              "cf.filter_id",
              "cf.target_column",
              "cf.filter_order",
              "fd.name as filter_name",
              "fd.description",
              "fd.data_source_id",
              "fd.filter_query",
              "fd.display_field",
              "fd.value_field",
            ])
            .where("cf.chart_id", "=", params.id)
            .orderBy("cf.filter_order", "asc")
            .execute();

          return json(filters);
        } catch (error) {
          recordFailure(error, "Error fetching chart filters:");
          return json({ error: "Failed to fetch chart filters" }, { status: 500 });
        }
      }),
    },
  },
});
