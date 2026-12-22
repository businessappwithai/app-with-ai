import { createFileRoute } from "@tanstack/react-router";
import { serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";
import { refuseWithoutPermission } from "@/lib/permissions/resource-guard";
import { auth } from "@/lib/auth/config";
import { type CreateChartFields, createChart, listCharts } from "@/lib/services/charts";
import { catalogFiltersFrom } from "@/lib/services/mobile";

async function getSession(request: Request) {
  return auth(request);
}

export const Route = createFileRoute("/api/charts/")({
  server: {
    handlers: {
      GET: withApiHandler("/api/charts/", async ({ request }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) {
            return json(
              { success: false, error: { code: "UNAUTHORIZED", message: "Not authenticated" } },
              { status: 401 }
            );
          }

          const denied = refuseWithoutPermission(session.user, "chart", "view");
          if (denied) return denied;

          const { searchParams } = new URL(request.url);
          const page = parseInt(searchParams.get("page") || "0", 10);
          const pageSize = parseInt(searchParams.get("pageSize") || "20", 10);

          const data = await listCharts(
            { actor: session.user },
            { page, pageSize, ...catalogFiltersFrom(searchParams) }
          );
          return json({ success: true, data });
        } catch (error) {
          throw serverFailure(error, "Failed to fetch charts");
        }
      }),

      POST: withApiHandler("/api/charts/", async ({ request }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) {
            return json(
              { success: false, error: { code: "UNAUTHORIZED", message: "Not authenticated" } },
              { status: 401 }
            );
          }

          const denied = refuseWithoutPermission(session.user, "chart", "create");
          if (denied) return denied;

          const body = (await request.json()) as Partial<CreateChartFields>;
          if (!body.name || !body.chart_type || !body.chart_config) {
            return json(
              {
                success: false,
                error: { message: "Missing required fields: name, chart_type, chart_config" },
              },
              { status: 400 }
            );
          }

          const data = await createChart({ actor: session.user }, body);
          return json({ success: true, data }, { status: 201 });
        } catch (error) {
          throw serverFailure(error, "Failed to create chart");
        }
      }),
    },
  },
});
