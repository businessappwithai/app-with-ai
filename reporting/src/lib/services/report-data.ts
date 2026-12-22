/**
 * A report's rows: the one implementation behind `GET /api/reports/:id/data` and the
 * `report.preview` agent capability.
 *
 * The report's stored SQL runs for this caller, now: `decideQueryRun` asks whether it is one
 * read-only statement and whether the caller may read every table it names, so a role that has
 * lost a table is refused here exactly as on the report's own page.
 */

import { sql as kyselySql } from "kysely";
import { getDb } from "@/lib/db/config";
import { appError } from "@/lib/errors/app-error";
import { assertPermission } from "@/lib/permissions/resource-guard";
import { decideQueryRun } from "@/lib/permissions/runnable-query";
import { visibleToCaller } from "./mobile";
import type { ServiceCall } from "./service-call";

export interface ReportRows {
  rows: Record<string, unknown>[];
  totalRows: number;
  pageIndex: number;
  pageSize: number;
}

/** The largest page the REST route serves. */
export const REPORT_DATA_MAX_PAGE_SIZE = 1000;

/**
 * How one page of a query is read. A query with a LIMIT of its own ("the ten largest accounts")
 * cannot take a second one, so it runs as written and `cut` takes the page out of its rows;
 * without that, every page held every row.
 */
export function pageOf(
  sql: string,
  page: number,
  pageSize: number
): { sql: string; cut: <T>(rows: T[]) => T[] } {
  const start = page * pageSize;
  if (/\bLIMIT\s+\d+/i.test(sql)) return { sql, cut: (rows) => rows.slice(start, start + pageSize) };
  return { sql: `${sql} LIMIT ${pageSize} OFFSET ${start}`, cut: (rows) => rows };
}

export async function reportRows(
  call: ServiceCall,
  reportId: string,
  request: { page: number; pageSize: number }
): Promise<ReportRows> {
  assertPermission(call.actor, "report", "view");
  const page = Math.max(Math.trunc(request.page) || 0, 0);
  const pageSize = Math.min(
    Math.max(Math.trunc(request.pageSize) || 50, 1),
    REPORT_DATA_MAX_PAGE_SIZE
  );
  const db = getDb();

  const report = visibleToCaller(
    call,
    await db
      .selectFrom("report_definitions")
      .selectAll()
      .where("id", "=", reportId)
      .executeTakeFirst(),
    "Report not found"
  );

  if (!report.saved_query_id) return { rows: [], totalRows: 0, pageIndex: page, pageSize };

  const savedQuery = await db
    .selectFrom("saved_queries")
    .selectAll()
    .where("id", "=", report.saved_query_id)
    .executeTakeFirst();
  if (!savedQuery) throw appError("NOT_FOUND", { message: "Saved query not found" });

  const dataSource = await db
    .selectFrom("data_sources")
    .selectAll()
    .where("id", "=", savedQuery.data_source_id)
    .where("is_active", "=", true)
    .executeTakeFirst();
  if (!dataSource) throw appError("NOT_FOUND", { message: "Data source not found or inactive" });

  const decision = await decideQueryRun(
    call.actor,
    savedQuery.sql_content,
    savedQuery.data_source_id
  );
  if (!decision.ok) throw appError(decision.code, { message: decision.message });

  const { getConnection } = await import("@/lib/db/connection-manager");
  const connection = await getConnection(dataSource);
  const cleanSql = savedQuery.sql_content.trim().replace(/;$/, "");

  let totalRows = 0;
  try {
    const { rows: countRows } = await kyselySql
      .raw(`SELECT COUNT(*) as total FROM (${cleanSql}) as count_query`)
      .execute(connection);
    totalRows = Number((countRows[0] as Record<string, unknown>)?.total) || 0;
  } catch {
    // The count failed; the rows are still worth returning.
  }

  const paged = pageOf(cleanSql, page, pageSize);
  const { rows } = await kyselySql.raw(paged.sql).execute(connection);
  return {
    rows: paged.cut(rows as Record<string, unknown>[]),
    totalRows,
    pageIndex: page,
    pageSize,
  };
}
