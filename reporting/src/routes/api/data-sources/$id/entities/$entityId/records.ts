import { createFileRoute } from "@tanstack/react-router";
import { serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { listRecords } from "@/lib/services/records";
import { json } from "@/lib/server/response";
import { requireRecordCaller } from "@/lib/services/record-route";

export const Route = createFileRoute("/api/data-sources/$id/entities/$entityId/records")({
  server: {
    handlers: {
      /** One page of an entity's records: the columns the caller may read, filtered at the database. */
      GET: withApiHandler(
        "/api/data-sources/$id/entities/$entityId/records",
        async ({ request, params }) => {
          try {
            const caller = await requireRecordCaller(request, params.id, params.entityId);
            if (caller.response) return caller.response;

            const url = new URL(request.url);
            const page = Math.max(1, Number.parseInt(url.searchParams.get("page") ?? "1", 10) || 1);
            const limit = Math.min(
              100,
              Math.max(1, Number.parseInt(url.searchParams.get("limit") ?? "25", 10) || 25)
            );
            const search = url.searchParams.get("search") ?? undefined;
            const sort = url.searchParams.get("sort") ?? undefined;
            const order = url.searchParams.get("order") === "desc" ? "desc" : "asc";

            // The screen counts pages from 1; the service from 0.
            const result = await listRecords({ actor: caller.user }, params.entityId, {
              page: page - 1,
              pageSize: limit,
              ...(search && { search }),
              ...(sort && { sort }),
              order,
            });
            return json({
              success: true,
              data: {
                records: result.items,
                total: result.meta.total,
                pageCount: result.meta.totalPages,
                page,
                limit,
              },
            });
          } catch (error) {
            throw serverFailure(error, "Failed to fetch records");
          }
        }
      ),
    },
  },
});
