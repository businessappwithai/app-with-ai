/**
 * Report definitions: the one implementation behind `/api/reports`, `/api/reports/:id`, the
 * report server functions and the `report.*` agent capabilities.
 *
 * See `service-call.ts` for why the checks are here rather than in each caller.
 */

import { randomUUID } from "node:crypto";
import type { Selectable } from "kysely";
import { getDb } from "@/lib/db/config";
import type { ReportDefinitionsTable } from "@/lib/db/kysely-db";
import { appError } from "@/lib/errors/app-error";
import { assertOwnerOrAdmin, assertPermission } from "@/lib/permissions/resource-guard";
import { type CatalogRequest, catalogWhere, visibleToCaller, writeMobile } from "./mobile";
import { audit, type Page, pageOf, type ServiceCall } from "./service-call";

export type ReportRow = Selectable<ReportDefinitionsTable>;

export const REPORT_EXPORT_FORMATS = ["csv", "xlsx", "pdf"] as const;
export type ReportExportFormat = (typeof REPORT_EXPORT_FORMATS)[number];

const DEFAULT_EXPORT_FORMATS: readonly ReportExportFormat[] = REPORT_EXPORT_FORMATS;

const NOT_FOUND = "Report not found";

export interface CreateReportFields {
  name: string;
  description?: string;
  savedQueryId?: string;
  columnConfig?: unknown[];
  filterConfig?: unknown;
  sortConfig?: unknown;
  paginationConfig?: unknown;
  exportFormats?: readonly ReportExportFormat[];
}

/**
 * A partial change. The merge rules are the ones `PUT /api/reports/:id` has always applied:
 * `name` keeps the stored value when absent; `description` and `savedQueryId` take any value
 * that is present, null included; the JSON settings change only when given a value.
 */
export interface UpdateReportFields {
  name?: string;
  description?: string | null;
  savedQueryId?: string | null;
  columnConfig?: unknown;
  filterConfig?: unknown;
  sortConfig?: unknown;
  paginationConfig?: unknown;
  exportFormats?: readonly string[];
  filenameTemplate?: unknown;
  colorTheme?: unknown;
}

async function readReport(id: string): Promise<ReportRow | undefined> {
  return getDb().selectFrom("report_definitions").selectAll().where("id", "=", id).executeTakeFirst();
}

/** The report, for a change: the caller may `report:<action>` it and owns it, or is an administrator. */
async function reportToChange(call: ServiceCall, id: string, action: "edit" | "delete"): Promise<ReportRow> {
  assertPermission(call.actor, "report", action);
  const existing = await readReport(id);
  if (!existing) throw appError("NOT_FOUND", { message: NOT_FOUND });
  assertOwnerOrAdmin(call.actor, existing.created_by, "report");
  return existing;
}

export async function listReports(call: ServiceCall, request: CatalogRequest): Promise<Page<ReportRow>> {
  assertPermission(call.actor, "report", "view");
  const db = getDb();
  const where = catalogWhere(call, request);
  const items = await db
    .selectFrom("report_definitions")
    .selectAll()
    .where(where)
    .orderBy("created_at", "desc")
    // A tie-breaker: rows seeded together share a timestamp, and without one the order of equal
    // rows is not stable between pages, so offset pagination skips some and repeats others.
    .orderBy("id", "desc")
    .limit(request.pageSize)
    .offset(request.page * request.pageSize)
    .execute();
  const counted = await db
    .selectFrom("report_definitions")
    .select(db.fn.count<number>("id").as("count"))
    .where(where)
    .executeTakeFirstOrThrow();
  return pageOf(items, Number(counted.count), request);
}

export async function getReport(call: ServiceCall, id: string): Promise<ReportRow> {
  assertPermission(call.actor, "report", "view");
  const report = await readReport(id);
  return visibleToCaller(call, report, NOT_FOUND);
}

export async function createReport(call: ServiceCall, fields: CreateReportFields): Promise<ReportRow> {
  assertPermission(call.actor, "report", "create");
  const id = randomUUID();
  const now = new Date().toISOString();
  await getDb()
    .insertInto("report_definitions")
    .values({
      id,
      name: fields.name,
      description: fields.description ?? null,
      saved_query_id: fields.savedQueryId ?? null,
      column_config: JSON.stringify(fields.columnConfig || []),
      filter_config: fields.filterConfig ? JSON.stringify(fields.filterConfig) : null,
      sort_config: fields.sortConfig ? JSON.stringify(fields.sortConfig) : null,
      pagination_config: fields.paginationConfig ? JSON.stringify(fields.paginationConfig) : null,
      export_formats: JSON.stringify(fields.exportFormats ?? DEFAULT_EXPORT_FORMATS),
      color_theme: null,
      is_public: false,
      is_deleted: false,
      deleted_at: null,
      deleted_by: null,
      created_by: call.actor.id,
      created_at: now,
      updated_at: now,
    })
    .execute();

  await audit(call, {
    action: "create",
    resourceType: "report",
    resourceId: id,
    details: { name: fields.name },
  });

  const created = await readReport(id);
  if (!created) throw appError("NOT_FOUND", { message: NOT_FOUND });
  return created;
}

export async function updateReport(
  call: ServiceCall,
  id: string,
  fields: UpdateReportFields
): Promise<ReportRow> {
  const existing = await reportToChange(call, id, "edit");
  await getDb()
    .updateTable("report_definitions")
    .set({
      name: fields.name ?? existing.name,
      description: fields.description !== undefined ? fields.description : existing.description,
      saved_query_id:
        fields.savedQueryId !== undefined ? fields.savedQueryId : existing.saved_query_id,
      column_config: fields.columnConfig
        ? JSON.stringify(fields.columnConfig)
        : existing.column_config,
      filter_config: fields.filterConfig
        ? JSON.stringify(fields.filterConfig)
        : existing.filter_config,
      sort_config: fields.sortConfig ? JSON.stringify(fields.sortConfig) : existing.sort_config,
      pagination_config: fields.paginationConfig
        ? JSON.stringify(fields.paginationConfig)
        : existing.pagination_config,
      export_formats: fields.exportFormats
        ? JSON.stringify(fields.exportFormats)
        : existing.export_formats,
      filename_template: fields.filenameTemplate
        ? JSON.stringify(fields.filenameTemplate)
        : existing.filename_template,
      color_theme: fields.colorTheme ? JSON.stringify(fields.colorTheme) : existing.color_theme,
      updated_at: new Date().toISOString(),
    })
    .where("id", "=", id)
    .execute();

  await audit(call, { action: "update", resourceType: "report", resourceId: id });

  const updated = await readReport(id);
  if (!updated) throw appError("NOT_FOUND", { message: NOT_FOUND });
  return updated;
}

/** `PATCH /api/reports/:id`: the colour theme alone; an absent theme only touches `updated_at`. */
export async function setReportColorTheme(
  call: ServiceCall,
  id: string,
  colorTheme: unknown
): Promise<ReportRow> {
  await reportToChange(call, id, "edit");
  await getDb()
    .updateTable("report_definitions")
    .set({
      updated_at: new Date().toISOString(),
      ...(colorTheme !== undefined && { color_theme: JSON.stringify(colorTheme) }),
    })
    .where("id", "=", id)
    .execute();

  await audit(call, { action: "update", resourceType: "report", resourceId: id });

  const updated = await readReport(id);
  if (!updated) throw appError("NOT_FOUND", { message: NOT_FOUND });
  return updated;
}

/** Put this report in the phone app, or take it out. */
export async function setReportMobile(
  call: ServiceCall,
  id: string,
  isMobile: boolean
): Promise<{ id: string; is_mobile: boolean }> {
  await reportToChange(call, id, "edit");
  return writeMobile(call, "report", id, isMobile);
}

export async function deleteReport(call: ServiceCall, id: string): Promise<void> {
  await reportToChange(call, id, "delete");
  await getDb().deleteFrom("report_definitions").where("id", "=", id).execute();
  await audit(call, { action: "delete", resourceType: "report", resourceId: id });
}
