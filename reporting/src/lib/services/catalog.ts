/**
 * Search across the catalogue: reports, charts, dashboards and saved queries by name or
 * description, in one call. The one implementation behind `GET /api/search` and the
 * `catalog.search` agent capability.
 *
 * Each kind is searched only when the caller's role grants its `:view`, the same permission the
 * kind's own list asks for; a kind the caller may not view contributes nothing and is not
 * mentioned. It returns names and ids, never SQL and never data: opening or running a result goes
 * through that result's own service and its own checks.
 */

import { getDb } from "@/lib/db/config";
import { hasPermission } from "@/lib/permissions/permissions";
import type { ResourceType } from "@/types/database";
import { catalogWhere } from "./mobile";
import type { ServiceCall } from "./service-call";

export const CATALOG_KINDS = [
  { kind: "report", table: "report_definitions", resource: "report" },
  { kind: "chart", table: "chart_definitions", resource: "chart" },
  { kind: "dashboard", table: "dashboard_layouts", resource: "dashboard" },
  { kind: "query", table: "saved_queries", resource: "query" },
] as const satisfies ReadonlyArray<{ kind: string; table: string; resource: ResourceType }>;

export type CatalogKind = (typeof CATALOG_KINDS)[number]["kind"];

export interface CatalogItem {
  kind: CatalogKind;
  id: string;
  name: string;
  description: string | null;
}

/** The most results of one kind a search returns. */
export const CATALOG_SEARCH_MAX_LIMIT = 50;

/** The kinds this caller may view, in catalogue order. */
export function searchableKinds(actor: ServiceCall["actor"]): CatalogKind[] {
  return CATALOG_KINDS.filter(
    ({ kind, resource }) =>
      // The phone app has no screen for a saved query, and no switch puts one there.
      !(actor.channel === "mobile" && kind === "query") &&
      hasPermission(actor.permissions ?? [], resource, "view", actor.roles ?? [])
  ).map(({ kind }) => kind);
}

export async function searchCatalog(
  call: ServiceCall,
  request: { q: string; limit: number }
): Promise<{ items: CatalogItem[] }> {
  const q = request.q.trim().slice(0, 200);
  const limit = Math.min(Math.max(Math.trunc(request.limit) || 10, 1), CATALOG_SEARCH_MAX_LIMIT);
  if (!q) return { items: [] };

  const allowed = new Set(searchableKinds(call.actor));
  const db = getDb();

  const items: CatalogItem[] = [];
  for (const { kind, table } of CATALOG_KINDS) {
    if (!allowed.has(kind)) continue;
    const rows = await db
      .selectFrom(table)
      .select(["id", "name", "description"])
      .where(catalogWhere(call, { q }))
      .orderBy("name")
      .limit(limit)
      .execute();
    for (const row of rows) {
      items.push({
        kind,
        id: String(row.id),
        name: row.name,
        description: row.description ?? null,
      });
    }
  }
  return { items };
}
