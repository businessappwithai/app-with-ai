import { createFileRoute } from "@tanstack/react-router";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";
import { refuseWithoutPermission } from "@/lib/permissions/resource-guard";
import { auth } from "@/lib/auth/config";
import { createLogger } from "@/lib/logging/logger";
import { AUDIT_ACTIONS } from "@/types/actions";
import { LOG_COMPONENTS } from "@/types/components";
import { ServerFunctionError } from "@/lib/errors/app-error";
import { createSavedQuery, listSavedQueries } from "@/lib/services/queries";

async function getSession(request: Request) {
  return auth(request);
}

export const Route = createFileRoute("/api/queries")({
  server: {
    handlers: {
      GET: withApiHandler("/api/queries", async ({ request }) => {
        const logger = createLogger({ component: LOG_COMPONENTS.SAVED_QUERIES_API });
        try {
          const session = await getSession(request);
          if (!session?.user) {
            logger.warn("Unauthorized access attempt to queries list", {
              timestamp: new Date().toISOString(),
              remoteIp: request.headers.get("x-forwarded-for") || "unknown",
            });
            return json(
              { success: false, error: { message: "Not authenticated" } },
              { status: 401 }
            );
          }

          const denied = refuseWithoutPermission(session.user, "query", "view");
          if (denied) return denied;

          /*
           * Paginate and search at the database. This used to select the whole table and report
           * `meta.total` as the length of what it had fetched; see `listSavedQueries`.
           */
          const { searchParams } = new URL(request.url);
          const page = Number.parseInt(searchParams.get("page") || "0", 10);
          const pageSize = Number.parseInt(searchParams.get("pageSize") || "20", 10);
          const search = searchParams.get("search") || "";

          const data = await listSavedQueries(
            { actor: session.user },
            { page, pageSize, search }
          );
          return json({ success: true, data });
        } catch (error) {
          const errorMessage = error instanceof Error ? error.message : "Unknown error";
          logger.error(
            "Failed to fetch queries",
            error instanceof Error ? error : new Error(errorMessage),
            {
              errorMessage,
              timestamp: new Date().toISOString(),
            }
          );
          return json(
            { success: false, error: { message: "Failed to fetch queries" } },
            { status: 500 }
          );
        }
      }),
      POST: withApiHandler("/api/queries", async ({ request }) => {
        const logger = createLogger({ component: LOG_COMPONENTS.SAVED_QUERIES_API });
        const startTime = Date.now();
        try {
          const session = await getSession(request);
          if (!session?.user) {
            logger.warn("Unauthorized access attempt to create query", {
              timestamp: new Date().toISOString(),
              remoteIp: request.headers.get("x-forwarded-for") || "unknown",
            });
            return json(
              { success: false, error: { message: "Not authenticated" } },
              { status: 401 }
            );
          }

          const denied = refuseWithoutPermission(session.user, "query", "create");
          if (denied) return denied;

          const body = (await request.json()) as {
            name: string;
            description?: string;
            dataSourceId: string;
            sqlContent: string;
          };

          if (!body.name || !body.dataSourceId || !body.sqlContent) {
            logger.warn("Query creation attempted with missing required fields", {
              userId: session.user.id,
              email: session.user.email,
              action: AUDIT_ACTIONS.QUERIES.VALIDATION_FAILED,
              missingFields: {
                name: !body.name,
                dataSourceId: !body.dataSourceId,
                sqlContent: !body.sqlContent,
              },
              timestamp: new Date().toISOString(),
            });
            return json(
              { success: false, error: { message: "Missing required fields" } },
              { status: 400 }
            );
          }

          // Refused here if it is not one read-only statement, or names a table the caller may
          // not read; `POST /api/queries/:id/execute` asks both again at the run.
          const data = await createSavedQuery({ actor: session.user }, body);
          return json({ success: true, data }, { status: 201 });
        } catch (error) {
          if (error instanceof ServerFunctionError) throw error;
          const errorMessage = error instanceof Error ? error.message : "Unknown error";
          const executionTime = Date.now() - startTime;
          logger.error(
            "Failed to create query",
            error instanceof Error ? error : new Error(errorMessage),
            {
              errorMessage,
              errorType: error?.constructor?.name,
              action: AUDIT_ACTIONS.QUERIES.CREATE_FAILED,
              executionTime,
              timestamp: new Date().toISOString(),
            }
          );
          return json(
            { success: false, error: { message: "Failed to create query" } },
            { status: 500 }
          );
        }
      }),
    },
  },
});
