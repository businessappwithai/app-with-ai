import { createFileRoute } from "@tanstack/react-router";
import { serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";
import { refuseWithoutPermission } from "@/lib/permissions/resource-guard";
import {
  deleteDashboard,
  getDashboard,
  setDashboardMobile,
  setDashboardVisibility,
  updateDashboard,
} from "@/lib/services/dashboards";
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

export const Route = createFileRoute("/api/dashboards/$id")({
  server: {
    handlers: {
      GET: withApiHandler("/api/dashboards/$id", async ({ request, params }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) return notAuthenticated();

          const denied = refuseWithoutPermission(session.user, "dashboard", "view");
          if (denied) return denied;

          const dashboard = await getDashboard({ actor: session.user }, params.id);
          return json({ success: true, data: dashboard });
        } catch (error) {
          throw serverFailure(error, "Failed to fetch dashboard");
        }
      }),

      PUT: withApiHandler("/api/dashboards/$id", async ({ request, params }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) return notAuthenticated();

          const denied = refuseWithoutPermission(session.user, "dashboard", "edit");
          if (denied) return denied;

          // Accept both camelCase (layoutConfig) and snake_case (layout_config) from clients
          const body = (await request.json()) as {
            name?: string;
            description?: string | null;
            layout_config?: object;
            layoutConfig?: object;
            is_public?: boolean;
          };
          const dashboard = await updateDashboard({ actor: session.user }, params.id, {
            name: body.name,
            description: body.description,
            layoutConfig: body.layout_config ?? body.layoutConfig,
            isPublic: body.is_public,
          });
          return json({ success: true, data: dashboard });
        } catch (error) {
          throw serverFailure(error, "Failed to update dashboard");
        }
      }),

      /*
       * PATCH changes one switch: { isMobile } puts it in the phone app or takes it out, and
       * { isPublic } its visibility. The Share dialog sends { isPublic } to
       * this URL; with no PATCH handler the request fell through to the application's HTML page
       * — a 200 that changed nothing — so a dashboard could not be made public or private.
       */
      PATCH: withApiHandler("/api/dashboards/$id", async ({ request, params }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) return notAuthenticated();

          const denied = refuseWithoutPermission(session.user, "dashboard", "edit");
          if (denied) return denied;

          const body: unknown = await request.json().catch(() => null);
          const isMobile = readMobile(body);
          const data =
            isMobile === undefined
              ? await setDashboardVisibility({ actor: session.user }, params.id, body)
              : await setDashboardMobile({ actor: session.user }, params.id, isMobile);
          return json({ success: true, data });
        } catch (error) {
          throw serverFailure(error, "Failed to update visibility");
        }
      }),

      DELETE: withApiHandler("/api/dashboards/$id", async ({ request, params }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) return notAuthenticated();

          const denied = refuseWithoutPermission(session.user, "dashboard", "delete");
          if (denied) return denied;

          await deleteDashboard({ actor: session.user }, params.id);
          return json({ success: true });
        } catch (error) {
          throw serverFailure(error, "Failed to delete dashboard");
        }
      }),
    },
  },
});
