/**
 * What the record routes share: a signed-in caller, and an entity that really belongs to the
 * data source named in the URL. The URL says whose record it is; a route that took the entity id
 * alone would let `/data-sources/A/entities/<an entity of B>/…` reach B's rows under A's name.
 */

import type { SessionUser } from "@/lib/auth/session";
import { EntityService } from "@/lib/metadata/entity-service";
import { json } from "@/lib/server/response";

export async function requireRecordCaller(
  request: Request,
  dataSourceId: string,
  entityId: string
): Promise<{ user: SessionUser; response?: undefined } | { user?: undefined; response: Response }> {
  const { auth } = await import("@/lib/auth/config");
  const session = await auth(request);
  if (!session?.user) {
    return {
      response: json(
        { success: false, error: { code: "UNAUTHORIZED", message: "Not authenticated" } },
        { status: 401 }
      ),
    };
  }
  const entity = await EntityService.getById(entityId);
  if (!entity || entity.data_source_id !== dataSourceId) {
    return {
      response: json(
        { success: false, error: { code: "NOT_FOUND", message: "That record type is not available" } },
        { status: 404 }
      ),
    };
  }
  return { user: session.user };
}
