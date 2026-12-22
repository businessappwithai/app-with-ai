import { createFileRoute } from "@tanstack/react-router";
import { serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";
import { refuseWithoutPermission } from "@/lib/permissions/resource-guard";
import { createReportSchema } from "@/lib/schemas/reports";
import { createReport, listReports } from "@/lib/services/reports";
import { catalogFiltersFrom } from "@/lib/services/mobile";

async function getSession(request: Request) {
  const { auth } = await import("@/lib/auth/config");
  return auth(request);
}

export const Route = createFileRoute("/api/reports")({
  server: {
    handlers: {
      GET: withApiHandler("/api/reports", async ({ request }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) {
            return json(
              { success: false, error: { code: "UNAUTHORIZED", message: "Not authenticated" } },
              { status: 401 }
            );
          }

          const denied = refuseWithoutPermission(session.user, "report", "view");
          if (denied) return denied;

          const { searchParams } = new URL(request.url);
          const page = parseInt(searchParams.get("page") || "0", 10);
          const pageSize = parseInt(searchParams.get("pageSize") || "20", 10);

          const data = await listReports(
            { actor: session.user },
            { page, pageSize, ...catalogFiltersFrom(searchParams) }
          );
          return json({ success: true, data });
        } catch (error) {
          throw serverFailure(error, "Failed to fetch reports");
        }
      }),

      POST: withApiHandler("/api/reports", async ({ request }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) {
            return json(
              { success: false, error: { code: "UNAUTHORIZED", message: "Not authenticated" } },
              { status: 401 }
            );
          }

          const denied = refuseWithoutPermission(session.user, "report", "create");
          if (denied) return denied;

          const body = await request.json();
          const result = await createReportSchema.safeParseAsync(body);

          if (!result.success) {
            return json(
              {
                success: false,
                error: {
                  code: "INVALID_INPUT",
                  message: "Validation failed",
                  details: result.error.flatten(),
                },
              },
              { status: 422 }
            );
          }

          const report = await createReport({ actor: session.user }, result.data);
          return json({ success: true, data: report }, { status: 201 });
        } catch (error) {
          throw serverFailure(error, "Failed to create report");
        }
      }),
    },
  },
});
