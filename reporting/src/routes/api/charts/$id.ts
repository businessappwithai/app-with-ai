import { createFileRoute } from "@tanstack/react-router";
import { serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";
import { refuseWithoutPermission } from "@/lib/permissions/resource-guard";
import {
  deleteChart,
  getChart,
  setChartMobile,
  setChartVisibility,
  type UpdateChartFields,
  updateChart,
} from "@/lib/services/charts";
import { readMobile } from "@/lib/services/mobile";

async function getSession(request: Request) {
  const { auth } = await import("@/lib/auth/config");
  return auth(request);
}

function notAuthenticated(): Response {
  return json(
    { success: false, error: { code: "UNAUTHORIZED", message: "Not authenticated" } },
    { status: 401 }
  );
}

export const Route = createFileRoute("/api/charts/$id")({
  server: {
    handlers: {
      GET: withApiHandler("/api/charts/$id", async ({ request, params }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) return notAuthenticated();

          const denied = refuseWithoutPermission(session.user, "chart", "view");
          if (denied) return denied;

          const chart = await getChart({ actor: session.user }, params.id);
          return json({ success: true, data: chart });
        } catch (error) {
          throw serverFailure(error, "Failed to fetch chart");
        }
      }),

      PUT: withApiHandler("/api/charts/$id", async ({ request, params }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) return notAuthenticated();

          const denied = refuseWithoutPermission(session.user, "chart", "edit");
          if (denied) return denied;

          const body = (await request.json()) as UpdateChartFields;
          const chart = await updateChart({ actor: session.user }, params.id, {
            name: body.name,
            description: body.description,
            chart_type: body.chart_type,
            chart_config: body.chart_config,
            data_mapping: body.data_mapping,
            saved_query_id: body.saved_query_id,
            refresh_interval: body.refresh_interval,
          });
          return json({ success: true, data: chart });
        } catch (error) {
          throw serverFailure(error, "Failed to update chart");
        }
      }),

      /*
       * PATCH changes one switch: { isMobile } puts it in the phone app or takes it out, and
       * { isPublic } its visibility. The Share dialog sends { isPublic } to
       * this URL; with no PATCH handler the request fell through to the application's HTML page
       * — a 200 that changed nothing — so a chart could not be made public or private at all.
       */
      PATCH: withApiHandler("/api/charts/$id", async ({ request, params }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) return notAuthenticated();

          const denied = refuseWithoutPermission(session.user, "chart", "edit");
          if (denied) return denied;

          const body: unknown = await request.json().catch(() => null);
          const isMobile = readMobile(body);
          const data =
            isMobile === undefined
              ? await setChartVisibility({ actor: session.user }, params.id, body)
              : await setChartMobile({ actor: session.user }, params.id, isMobile);
          return json({ success: true, data });
        } catch (error) {
          throw serverFailure(error, "Failed to update visibility");
        }
      }),

      DELETE: withApiHandler("/api/charts/$id", async ({ request, params }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) return notAuthenticated();

          const denied = refuseWithoutPermission(session.user, "chart", "delete");
          if (denied) return denied;

          await deleteChart({ actor: session.user }, params.id);
          return json({ success: true });
        } catch (error) {
          throw serverFailure(error, "Failed to delete chart");
        }
      }),
    },
  },
});
