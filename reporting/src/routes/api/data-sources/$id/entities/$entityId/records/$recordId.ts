import { createFileRoute } from "@tanstack/react-router";
import { serverFailure } from "@/lib/errors/app-error";
import { withApiHandler } from "@/lib/http/with-api-handler";
import { json } from "@/lib/server/response";
import { getRecord } from "@/lib/services/records";
import { requireRecordCaller } from "@/lib/services/record-route";
import {
  createRecord,
  deleteRecord,
  updateRecord,
  withoutSystemColumns,
} from "@/lib/services/record-writes";

const PATH = "/api/data-sources/$id/entities/$entityId/records/$recordId";

async function body(request: Request, entityId: string): Promise<unknown> {
  try {
    return await withoutSystemColumns(entityId, await request.json());
  } catch {
    return undefined;
  }
}

/**
 * One record: read, create, change, delete. Every write is `services/record-writes`, which asks
 * whether the data source may be written, whether the caller holds the grant, and whether the
 * body is valid — the same questions an agent's `record.*` write is asked.
 */
export const Route = createFileRoute(
  "/api/data-sources/$id/entities/$entityId/records/$recordId"
)({
  server: {
    handlers: {
      GET: withApiHandler(PATH, async ({ request, params }) => {
        try {
          const caller = await requireRecordCaller(request, params.id, params.entityId);
          if (caller.response) return caller.response;
          const record = await getRecord({ actor: caller.user }, params.entityId, params.recordId);
          return json({ success: true, data: record });
        } catch (error) {
          throw serverFailure(error, "Failed to fetch the record");
        }
      }),

      /** Creates. The record editor sends a placeholder id in the path; the database assigns the key. */
      POST: withApiHandler(PATH, async ({ request, params }) => {
        try {
          const caller = await requireRecordCaller(request, params.id, params.entityId);
          if (caller.response) return caller.response;
          const record = await createRecord({ actor: caller.user }, params.entityId, await body(request, params.entityId), {
            dataSourceId: params.id,
          });
          return json({ success: true, data: record }, { status: 201 });
        } catch (error) {
          throw serverFailure(error, "Failed to create the record");
        }
      }),

      PUT: withApiHandler(PATH, async ({ request, params }) => {
        try {
          const caller = await requireRecordCaller(request, params.id, params.entityId);
          if (caller.response) return caller.response;
          const record = await updateRecord(
            { actor: caller.user },
            params.entityId,
            params.recordId,
            await body(request, params.entityId),
            { dataSourceId: params.id }
          );
          return json({ success: true, data: record });
        } catch (error) {
          throw serverFailure(error, "Failed to update the record");
        }
      }),

      DELETE: withApiHandler(PATH, async ({ request, params }) => {
        try {
          const caller = await requireRecordCaller(request, params.id, params.entityId);
          if (caller.response) return caller.response;
          const result = await deleteRecord({ actor: caller.user }, params.entityId, params.recordId, {
            dataSourceId: params.id,
          });
          return json({ success: true, data: result });
        } catch (error) {
          throw serverFailure(error, "Failed to delete the record");
        }
      }),
    },
  },
});
