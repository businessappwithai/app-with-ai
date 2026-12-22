/**
 * Which reports, charts and dashboards the phone app shows: one switch on each (`is_mobile`), off
 * until somebody who may change the row turns it on, or the application's model did.
 *
 * `is_mobile_declared` is what the model said when the pack was last loaded. The pack is loaded
 * again on every regeneration, so this is how the seeder tells a switch somebody set here (the two
 * differ), which it keeps, from one the model set, which follows the model.
 *
 * The switch never gives anybody a table: a report on the phone still runs through
 * `decideQueryRun` for the person asking.
 */

import { type RawBuilder, sql } from "kysely";
import { getDb } from "@/lib/db/config";
import { appError, ServerFunctionError } from "@/lib/errors/app-error";
import { audit, type PageRequest, type ServiceCall } from "./service-call";

/** What narrows a list. The phone app's own calls are narrowed to `mobile: true` whatever they ask. */
export interface CatalogRequest extends PageRequest {
  /** Part of a name or description. */
  q?: string;
  /** Only what is switched on for the phone app (true), or only what is not (false). */
  mobile?: boolean;
}

/** Text somebody typed, as an `ILIKE` pattern: `%` and `_` in it are text, not wildcards. */
export function containsPattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}

const isPhone = (call: ServiceCall): boolean => call.actor.channel === "mobile";

/** The `WHERE` of a list of reports, charts or dashboards. All three tables carry these columns. */
export function catalogWhere(
  call: ServiceCall,
  request: Pick<CatalogRequest, "q" | "mobile">
): RawBuilder<boolean> {
  const parts: RawBuilder<unknown>[] = [];
  const mobile = isPhone(call) ? true : request.mobile;
  if (mobile !== undefined) parts.push(sql`is_mobile = ${mobile}`);
  const q = request.q?.trim().slice(0, 200);
  if (q) {
    const pattern = containsPattern(q);
    parts.push(sql`(name ILIKE ${pattern} OR description ILIKE ${pattern})`);
  }
  return parts.length > 0 ? sql<boolean>`${sql.join(parts, sql` AND `)}` : sql<boolean>`TRUE`;
}

/** The list filters in a request's address: `?q=&mobile=true|false`. */
export function catalogFiltersFrom(params: URLSearchParams): Pick<CatalogRequest, "q" | "mobile"> {
  const q = params.get("q");
  const mobile = params.get("mobile");
  return {
    ...(q !== null && { q }),
    ...((mobile === "true" || mobile === "false") && { mobile: mobile === "true" }),
  };
}

/** The row, unless the phone app asks for one that is not switched on: then it is not there. */
export function visibleToCaller<Row extends { is_mobile: boolean }>(
  call: ServiceCall,
  row: Row | undefined,
  notFound: string
): Row {
  if (!row || (isPhone(call) && !row.is_mobile)) throw appError("NOT_FOUND", { message: notFound });
  return row;
}

const TABLES = {
  report: "report_definitions",
  chart: "chart_definitions",
  dashboard: "dashboard_layouts",
} as const;

/** The switch a `PATCH` body carries, or undefined when it is about something else. */
export function readMobile(body: unknown): boolean | undefined {
  const value = (body as { isMobile?: unknown } | null)?.isMobile;
  if (value === undefined) return undefined;
  if (typeof value !== "boolean") {
    throw new ServerFunctionError("isMobile must be true or false", "INVALID_INPUT", 422);
  }
  return value;
}

/** Write the switch. The caller has already been asked whether they may change this row. */
export async function writeMobile(
  call: ServiceCall,
  kind: keyof typeof TABLES,
  id: string,
  isMobile: boolean
): Promise<{ id: string; is_mobile: boolean }> {
  await getDb()
    .updateTable(TABLES[kind])
    .set({ is_mobile: isMobile, updated_at: new Date().toISOString() })
    .where("id", "=", id)
    .execute();
  await audit(call, {
    action: "update",
    resourceType: kind,
    resourceId: id,
    details: { is_mobile: isMobile },
  });
  return { id, is_mobile: isMobile };
}
