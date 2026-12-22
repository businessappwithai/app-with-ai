import { createFileRoute } from "@tanstack/react-router";
import { serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";
import { refuseWithoutPermission } from "@/lib/permissions/resource-guard";
import { auth } from "@/lib/auth/config";
import { createDashboard, listDashboards } from "@/lib/services/dashboards";
import { catalogFiltersFrom } from "@/lib/services/mobile";

async function getSession(request: Request) {
  return auth(request);
}

export const Route = createFileRoute("/api/dashboards/")({
  server: {
    handlers: {
      GET: withApiHandler("/api/dashboards/", async ({ request }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) {
            return json(
              { success: false, error: { code: "UNAUTHORIZED", message: "Not authenticated" } },
              { status: 401 }
            );
          }

          const denied = refuseWithoutPermission(session.user, "dashboard", "view");
          if (denied) return denied;

          const { searchParams } = new URL(request.url);
          const page = parseInt(searchParams.get("page") || "0", 10);
          const pageSize = parseInt(searchParams.get("pageSize") || "20", 10);

          const data = await listDashboards(
            { actor: session.user },
            { page, pageSize, ...catalogFiltersFrom(searchParams) }
          );
          return json({ success: true, data });
        } catch (error) {
          throw serverFailure(error, "Failed to fetch dashboards");
        }
      }),

      POST: withApiHandler("/api/dashboards/", async ({ request }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) {
            return json(
              { success: false, error: { code: "UNAUTHORIZED", message: "Not authenticated" } },
              { status: 401 }
            );
          }

          const denied = refuseWithoutPermission(session.user, "dashboard", "edit");
          if (denied) return denied;

          const body = (await request.json()) as {
            name: string;
            description?: string;
            layout?: object;
            layoutConfig?: object;
            isPublic?: boolean;
            is_public?: boolean;
          };

          // Accept both layout and layoutConfig from clients
          const layout = body.layout ?? body.layoutConfig;
          if (!body.name || !layout) {
            return json(
              { success: false, error: { message: "Missing required fields" } },
              { status: 400 }
            );
          }

          const data = await createDashboard(
            { actor: session.user },
            {
              name: body.name,
              description: body.description,
              layout,
              isPublic: body.is_public ?? body.isPublic ?? false,
            }
          );
          return json({ success: true, data }, { status: 201 });
        } catch (error) {
          throw serverFailure(error, "Failed to create dashboard");
        }
      }),
    },
  },
});
