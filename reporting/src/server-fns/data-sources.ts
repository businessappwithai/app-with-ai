/**
 * Data sources, as a server function — the list the schema-instructions browser reads.
 *
 * Only the list lives here. Reading one data source, creating, changing, deleting and inspecting
 * one are the `/api/data-sources` routes' job, which refuse a caller without the data-source
 * permission, refuse a connection target the platform must not reach, and never return a
 * connection's credentials. Server functions that did the same work beside them had none of those
 * checks — one returned every data source's decrypted password to any signed-in account — and
 * every function in a module the browser imports is callable, whether or not a screen calls it.
 */

import { createServerFn } from "@tanstack/react-start";
import { requireAuth } from "@/lib/auth/middleware";
import { DataSourceService } from "@/lib/services/data-source.service";
import { withErrorHandler } from "@/lib/server-fns/with-error-handler";

export const listDataSources = createServerFn({ method: "GET" }).handler(async () => {
  const session = await requireAuth();
  return withErrorHandler(
    async () => {
      const items = await DataSourceService.list();
      return { items, meta: { total: items.length } };
    },
    {
      userId: session.user.id,
      action: "execute",
      details: { operation: "listDataSources" },
    }
  );
});
