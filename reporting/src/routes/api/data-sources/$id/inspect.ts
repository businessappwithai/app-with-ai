import { createFileRoute } from "@tanstack/react-router";
import { getLogger } from "@/lib/logging/logger";
import { recordFailure } from "@/lib/logging/request-context";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";
import { readSessionToken, verifySession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/config";
import { getConnection } from "@/lib/db/connection-manager";
import { introspectSchema } from "@/lib/sql/schema-introspection";
import type { SchemaInfo } from "@/types/api";
import { isAdminUser } from "@/lib/permissions/resource-guard";
import { SyncService } from "@/lib/metadata/sync-service";

async function getSession(request: Request) {
  const cookie = request.headers.get("cookie") || "";
  const token = readSessionToken(cookie);
  if (!token) return null;
  return verifySession(token);
}

export const Route = createFileRoute("/api/data-sources/$id/inspect")({
  server: {
    handlers: {
      POST: withApiHandler("/api/data-sources/$id/inspect", async ({ request, params }: { request: Request; params: { id: string } }) => {
        try {
          const session = await getSession(request);
          if (!session?.user) {
            return json({ error: { message: "Unauthorized" } }, { status: 401 });
          }

          const db = getDb();

          // Check if data source exists
          const dataSource = await db
            .selectFrom("data_sources")
            .selectAll()
            .where("id", "=", params.id)
            .where("is_deleted", "=", false)
            .executeTakeFirst();

          if (!dataSource) {
            return json({ error: { message: "Data source not found" } }, { status: 404 });
          }

          // Allow owner or admins to inspect
          const isAdmin = isAdminUser(session.user);
          const isOwner = dataSource.created_by === session.user.id;

          if (!isAdmin && !isOwner) {
            return json({ error: { message: "Forbidden" } }, { status: 403 });
          }

          // Introspect the schema with extended timeout for external databases
          const connection = await getConnection(dataSource);

          // Wrap introspection in a timeout promise (increased for external databases)
          let schema: SchemaInfo;
          try {
            const introspectionPromise = introspectSchema(connection, dataSource.client_type);
            const timeoutPromise = new Promise<never>((_, reject) =>
              setTimeout(
                () => reject(new Error("Schema introspection timeout (exceeded 300 seconds)")),
                300000
              )
            );
            const result = await Promise.race([introspectionPromise, timeoutPromise]);
            schema = result.schema;
          } catch (error) {
            if (error instanceof Error && error.message.includes("timeout")) {
              throw new Error(
                `Schema introspection timeout: ${error.message}. This may indicate the database is slow or unreachable.`
              );
            }
            throw error;
          }

          const applied = await db.transaction().execute((trx) =>
            SyncService.applySchema(trx as never, params.id, schema, session.user.id)
          );
          if (applied.errors.length > 0) {
            getLogger("datasource").event("datasource.inspect.failed", {
              errorCode: "ENTITY_SYNC",
            });
          }
          const totalEntities = schema.tables.length + schema.views.length;

          // Mark as inspected with timestamp
          const inspectedAt = new Date().toISOString();
          await db
            .updateTable("data_sources")
            .set({
              is_inspected: true,
              last_inspected_at: inspectedAt,
              updated_at: inspectedAt,
            } as any)
            .where("id", "=", params.id)
            .execute();

          return json({
            success: true,
            data: {
              entities_count: applied.entitiesCreated,
              entities_updated: applied.entitiesUpdated,
              total_entities: totalEntities,
              errors: applied.errors,
              message: `Schema inspection completed. ${applied.entitiesCreated} new and ${applied.entitiesUpdated} existing entities read.`,
            },
          });
        } catch (error) {
          let errorCode = "";
          let errorMessage = "Internal server error";

          // Try to extract code and message from various error formats
          try {
            if (error instanceof Error) {
              errorMessage = error.message || String(error);
              // Check if Error object has code property (from pg)
              errorCode = (error as any).code || "";
            } else if (typeof error === "object" && error !== null) {
              // Try to access code property directly
              errorCode = (error as any).code || (error as any).errno || "";
              errorMessage = (error as any).message || errorCode || String(error);
            } else {
              errorMessage = String(error);
            }

            // Ensure we have some message
            if (!errorMessage || errorMessage === "Unknown error" || errorMessage === "") {
              errorMessage = errorCode || "Unknown error";
            }
          } catch (parseError) {
            recordFailure(parseError, "Error parsing error object:");
            errorMessage = "Failed to inspect schema";
          }

          getLogger("datasource").event("datasource.inspect.failed", { errorCode: String(errorCode ?? "UNKNOWN") });
          recordFailure(error, "Data source inspect failed");

          // Provide helpful error messages for common issues
          let userMessage = errorMessage;

          if (errorCode === "ETIMEDOUT" || errorMessage.includes("ETIMEDOUT")) {
            userMessage =
              "Connection timeout: The database server is not responding. This usually means the server is unreachable or the network is blocking the connection.";
          } else if (errorCode === "ECONNREFUSED" || errorMessage.includes("ECONNREFUSED")) {
            userMessage =
              "Connection refused: The database server rejected the connection. Verify the host, port, and credentials.";
          } else if (errorMessage.includes("timeout")) {
            userMessage = `Schema introspection timeout: The database took too long to respond.`;
          } else if (errorMessage.includes("connect")) {
            userMessage =
              "Failed to connect to the database. The server may be unreachable or the network may be restricted.";
          }

          return json(
            {
              error: {
                message: userMessage || "Failed to inspect schema",
              },
            },
            { status: 500 }
          );
        }
      }),
    },
  },
});
