import { createFileRoute } from "@tanstack/react-router";
import { serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";
import { refuseWithoutPermission } from "@/lib/permissions/resource-guard";
import {
  assertWidgetChangeable,
  removeWidget,
  type UpdateWidgetFields,
  updateWidget,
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

export const Route = createFileRoute("/api/dashboards/$id/widgets/$widgetId")({
  server: {
    handlers: {
      DELETE: withApiHandler("/api/dashboards/$id/widgets/$widgetId", async ({ request, params }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) return notAuthenticated();

          const denied = refuseWithoutPermission(session.user, "dashboard", "edit");
          if (denied) return denied;

          await removeWidget({ actor: session.user }, params.id, params.widgetId);
          return json({ success: true });
        } catch (error) {
          throw serverFailure(error, "Failed to delete widget");
        }
      }),

      PUT: withApiHandler("/api/dashboards/$id/widgets/$widgetId", async ({ request, params }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) return notAuthenticated();

          const denied = refuseWithoutPermission(session.user, "dashboard", "edit");
          if (denied) return denied;

          const call = { actor: session.user };
          await assertWidgetChangeable(call, params.id, params.widgetId);

          const body = (await request.json()) as UpdateWidgetFields;
          const updated = await updateWidget(call, params.id, params.widgetId, {
            positionConfig: body.positionConfig,
            widgetConfig: body.widgetConfig,
          });
          return json({ success: true, data: updated });
        } catch (error) {
          throw serverFailure(error, "Failed to update widget");
        }
      }),
    },
  },
});
