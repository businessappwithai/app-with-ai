import { createFileRoute } from "@tanstack/react-router";
import { serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";
import { refuseWithoutPermission } from "@/lib/permissions/resource-guard";
import {
  deleteReport,
  getReport,
  setReportColorTheme,
  setReportMobile,
  type UpdateReportFields,
  updateReport,
} from "@/lib/services/reports";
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

export const Route = createFileRoute("/api/reports/$id")({
  server: {
    handlers: {
      GET: withApiHandler("/api/reports/$id", async ({ request, params }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) return notAuthenticated();

          const denied = refuseWithoutPermission(session.user, "report", "view");
          if (denied) return denied;

          const report = await getReport({ actor: session.user }, params.id);
          return json({ success: true, data: report });
        } catch (error) {
          throw serverFailure(error, "Failed to fetch report");
        }
      }),

      PUT: withApiHandler("/api/reports/$id", async ({ request, params }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) return notAuthenticated();

          const denied = refuseWithoutPermission(session.user, "report", "edit");
          if (denied) return denied;

          const body = (await request.json()) as UpdateReportFields;
          const report = await updateReport({ actor: session.user }, params.id, {
            name: body.name,
            description: body.description,
            savedQueryId: body.savedQueryId,
            columnConfig: body.columnConfig,
            filterConfig: body.filterConfig,
            sortConfig: body.sortConfig,
            paginationConfig: body.paginationConfig,
            exportFormats: body.exportFormats,
            filenameTemplate: body.filenameTemplate,
            colorTheme: body.colorTheme,
          });
          return json({ success: true, data: report });
        } catch (error) {
          throw serverFailure(error, "Failed to update report");
        }
      }),

      PATCH: withApiHandler("/api/reports/$id", async ({ request, params }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) return notAuthenticated();

          const denied = refuseWithoutPermission(session.user, "report", "edit");
          if (denied) return denied;

          const body = (await request.json()) as { colorTheme?: unknown; isMobile?: unknown };
          const isMobile = readMobile(body);
          if (isMobile !== undefined) {
            const data = await setReportMobile({ actor: session.user }, params.id, isMobile);
            return json({ success: true, data });
          }
          const report = await setReportColorTheme({ actor: session.user }, params.id, body.colorTheme);
          return json({ success: true, data: report });
        } catch (error) {
          throw serverFailure(error, "Failed to update report");
        }
      }),

      DELETE: withApiHandler("/api/reports/$id", async ({ request, params }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) return notAuthenticated();

          const denied = refuseWithoutPermission(session.user, "report", "delete");
          if (denied) return denied;

          await deleteReport({ actor: session.user }, params.id);
          return json({ success: true });
        } catch (error) {
          throw serverFailure(error, "Failed to delete report");
        }
      }),
    },
  },
});
