import { createFileRoute } from "@tanstack/react-router";
import { serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";
import { refuseWithoutPermission } from "@/lib/permissions/resource-guard";
import {
  type AddWidgetFields,
  addWidget,
  assertDashboardChangeable,
  listWidgets,
} from "@/lib/services/dashboards";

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

export const Route = createFileRoute("/api/dashboards/$id/widgets")({
  server: {
    handlers: {
      GET: withApiHandler("/api/dashboards/$id/widgets", async ({ request, params }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) return notAuthenticated();

          const denied = refuseWithoutPermission(session.user, "dashboard", "view");
          if (denied) return denied;

          const data = await listWidgets({ actor: session.user }, params.id);
          return json({ success: true, data });
        } catch (error) {
          throw serverFailure(error, "Failed to fetch dashboard widgets");
        }
      }),

      POST: withApiHandler("/api/dashboards/$id/widgets", async ({ request, params }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) return notAuthenticated();

          const denied = refuseWithoutPermission(session.user, "dashboard", "edit");
          if (denied) return denied;

          const call = { actor: session.user };
          await assertDashboardChangeable(call, params.id);

          const body = (await request.json()) as Partial<AddWidgetFields>;
          const widget = await addWidget(call, params.id, {
            widgetType: body.widgetType,
            reportId: body.reportId,
            chartId: body.chartId,
            positionConfig: body.positionConfig,
            widgetConfig: body.widgetConfig,
          });
          return json({ success: true, data: widget }, { status: 201 });
        } catch (error) {
          throw serverFailure(error, "Failed to add widget");
        }
      }),
    },
  },
});
