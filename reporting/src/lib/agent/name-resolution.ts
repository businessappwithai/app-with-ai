/**
 * A person says "the weekly sales query"; the form wants an id. This turns the first into the
 * second without letting a model guess: it finds what the caller may see with that name and
 * says how many there are.
 *
 * One match is an answer. None and several are returned as they are, and the copilot asks the
 * person to choose by name. Names and ids only: no SQL, no rows.
 */

import { getDb } from "@/lib/db/config";
import { refuseWithoutPermission } from "@/lib/permissions/resource-guard";
import type { SessionUser } from "@/lib/auth/session";

export type NamedKind = "report" | "query" | "chart" | "dashboard";

const SOURCES = {
  report: { table: "report_definitions", resource: "report" },
  query: { table: "saved_queries", resource: "query" },
  chart: { table: "chart_definitions", resource: "chart" },
  dashboard: { table: "dashboard_layouts", resource: "dashboard" },
} as const;

export interface NameMatch {
  id: string;
  name: string;
}

export const MAX_MATCHES = 6;

export type NameResolver = (
  kind: NamedKind,
  name: string,
  actor: SessionUser
) => Promise<NameMatch[]>;

/** Exact (case-insensitive) matches win; only when there are none are partial matches offered. */
export const resolveName: NameResolver = async (kind, name, actor) => {
  const source = SOURCES[kind];
  if (refuseWithoutPermission(actor, source.resource, "view")) return [];
  const wanted = name.trim().slice(0, 200);
  if (!wanted) return [];

  const db = getDb();
  const exact = await db
    .selectFrom(source.table)
    .select(["id", "name"])
    .where((eb) => eb(eb.fn("lower", ["name"]), "=", wanted.toLowerCase()))
    .orderBy("name")
    .limit(MAX_MATCHES)
    .execute();
  if (exact.length > 0) return exact.map((row) => ({ id: String(row.id), name: row.name }));

  const pattern = `%${wanted.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
  const partial = await db
    .selectFrom(source.table)
    .select(["id", "name"])
    .where("name", "ilike", pattern)
    .orderBy("name")
    .limit(MAX_MATCHES)
    .execute();
  return partial.map((row) => ({ id: String(row.id), name: row.name }));
};
