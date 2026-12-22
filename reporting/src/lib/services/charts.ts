/**
 * Chart definitions: the one implementation behind `/api/charts`, `/api/charts/:id` and the
 * `chart.*` agent capabilities.
 *
 * See `service-call.ts` for why the checks are here rather than in each caller.
 */

import { randomUUID } from "node:crypto";
import type { Selectable } from "kysely";
import { getDb } from "@/lib/db/config";
import type { ChartDefinitionsTable } from "@/lib/db/kysely-db";
import { appError, ServerFunctionError } from "@/lib/errors/app-error";
import { assertOwnerOrAdmin, assertPermission } from "@/lib/permissions/resource-guard";
import { type CatalogRequest, catalogWhere, visibleToCaller, writeMobile } from "./mobile";
import { runSavedQuery } from "./queries";
import { audit, type Page, pageOf, type ServiceCall } from "./service-call";
import { readVisibility } from "./visibility";

export type ChartRow = Selectable<ChartDefinitionsTable>;

/** The chart types the chart editor draws. */
export const CHART_TYPES = [
  "line",
  "bar",
  "pie",
  "area",
  "scatter",
  "heatmap",
  "gauge",
  "funnel",
  "sankey",
  "treemap",
] as const;

const NOT_FOUND = "Chart not found";

/** An empty mapping: no x field and no series, which the editor reads as "not mapped yet". */
const EMPTY_DATA_MAPPING = { xAxis: { field: "" }, yAxis: [] };

export interface CreateChartFields {
  name: string;
  description?: string;
  chart_type: string;
  chart_config: object;
  saved_query_id?: string;
  data_mapping?: object;
}

/** A partial change, merged as `PUT /api/charts/:id` has always merged it. */
export interface UpdateChartFields {
  name?: string;
  description?: string | null;
  chart_type?: string;
  chart_config?: object;
  data_mapping?: object;
  saved_query_id?: string | null;
  refresh_interval?: number | null;
}

async function readChart(id: string): Promise<ChartRow | undefined> {
  return getDb().selectFrom("chart_definitions").selectAll().where("id", "=", id).executeTakeFirst();
}

async function chartToChange(call: ServiceCall, id: string, action: "edit" | "delete"): Promise<ChartRow> {
  assertPermission(call.actor, "chart", action);
  const existing = await readChart(id);
  if (!existing) throw appError("NOT_FOUND", { message: NOT_FOUND });
  assertOwnerOrAdmin(call.actor, existing.created_by, "chart");
  return existing;
}

export async function listCharts(call: ServiceCall, request: CatalogRequest): Promise<Page<ChartRow>> {
  assertPermission(call.actor, "chart", "view");
  const db = getDb();
  const where = catalogWhere(call, request);
  const items = await db
    .selectFrom("chart_definitions")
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
    .selectFrom("chart_definitions")
    .select(db.fn.count<number>("id").as("count"))
    .where(where)
    .executeTakeFirstOrThrow();
  return pageOf(items, Number(counted.count), request);
}

export async function getChart(call: ServiceCall, id: string): Promise<ChartRow> {
  assertPermission(call.actor, "chart", "view");
  const chart = await readChart(id);
  return visibleToCaller(call, chart, NOT_FOUND);
}

/** The most rows `showChart` hands back; `rowCount` always says how many the query returned. */
export const CHART_SHOW_ROW_LIMIT = 200;

export interface ChartShown {
  chart: ChartRow;
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  truncated: boolean;
  /** Where the platform draws this chart for a person. */
  viewPath: string;
}

/**
 * A chart and what it draws: its definition plus the rows of its saved query, run for the caller
 * through `runSavedQuery` (read-only statement, and every table the caller may read). A chart
 * with no saved query has no rows.
 */
export async function showChart(call: ServiceCall, id: string): Promise<ChartShown> {
  const chart = await getChart(call, id);
  const viewPath = `/charts/viewer/${chart.id}`;
  if (!chart.saved_query_id) {
    return { chart, columns: [], rows: [], rowCount: 0, truncated: false, viewPath };
  }
  const result = await runSavedQuery(call, chart.saved_query_id);
  return {
    chart,
    columns: result.columns,
    rows: result.rows.slice(0, CHART_SHOW_ROW_LIMIT),
    rowCount: result.rowCount,
    truncated: result.rowCount > CHART_SHOW_ROW_LIMIT,
    viewPath,
  };
}

/**
 * The fields a chart cannot be saved without. The route has always answered their absence with
 * a 400 and this message, and no code; the error keeps both.
 */
function requireChartFields(fields: Partial<CreateChartFields>): asserts fields is CreateChartFields {
  if (!fields.name || !fields.chart_type || !fields.chart_config) {
    throw new ServerFunctionError(
      "Missing required fields: name, chart_type, chart_config",
      "INVALID_INPUT",
      400
    );
  }
}

export async function createChart(
  call: ServiceCall,
  fields: Partial<CreateChartFields>
): Promise<{ id: string }> {
  assertPermission(call.actor, "chart", "create");
  requireChartFields(fields);
  const id = randomUUID();
  const now = new Date().toISOString();
  await getDb()
    .insertInto("chart_definitions")
    .values({
      id,
      name: fields.name,
      description: fields.description || null,
      chart_type: fields.chart_type,
      chart_config: JSON.stringify(fields.chart_config),
      saved_query_id: fields.saved_query_id || null,
      data_mapping: JSON.stringify(fields.data_mapping ?? EMPTY_DATA_MAPPING),
      created_by: call.actor.id,
      created_at: now,
      updated_at: now,
    })
    .executeTakeFirstOrThrow();

  // The REST route has never audited a chart's creation; an agent's creation is audited, so
  // that a row written by an agent always says so.
  if (call.origin) {
    await audit(call, {
      action: "create",
      resourceType: "chart",
      resourceId: id,
      details: { name: fields.name },
    });
  }
  return { id };
}

export async function updateChart(
  call: ServiceCall,
  id: string,
  fields: UpdateChartFields
): Promise<ChartRow> {
  const existing = await chartToChange(call, id, "edit");
  await getDb()
    .updateTable("chart_definitions")
    .set({
      name: fields.name ?? existing.name,
      description: fields.description !== undefined ? fields.description : existing.description,
      chart_type: fields.chart_type ?? existing.chart_type,
      chart_config: fields.chart_config
        ? JSON.stringify(fields.chart_config)
        : existing.chart_config,
      data_mapping: fields.data_mapping
        ? JSON.stringify(fields.data_mapping)
        : existing.data_mapping,
      saved_query_id:
        fields.saved_query_id !== undefined ? fields.saved_query_id : existing.saved_query_id,
      refresh_interval: fields.refresh_interval ?? existing.refresh_interval,
      updated_at: new Date().toISOString(),
    })
    .where("id", "=", id)
    .execute();

  await audit(call, { action: "update", resourceType: "chart", resourceId: id });

  const updated = await readChart(id);
  if (!updated) throw appError("NOT_FOUND", { message: NOT_FOUND });
  return updated;
}

/** Make a chart public or private. `body` is checked after the ownership question, as before. */
export async function setChartVisibility(
  call: ServiceCall,
  id: string,
  body: unknown
): Promise<{ id: string; is_public: boolean }> {
  await chartToChange(call, id, "edit");
  const isPublic = readVisibility(body);
  await getDb()
    .updateTable("chart_definitions")
    .set({ is_public: isPublic, updated_at: new Date().toISOString() })
    .where("id", "=", id)
    .execute();
  await audit(call, {
    action: "update",
    resourceType: "chart",
    resourceId: id,
    details: { is_public: isPublic },
  });
  return { id, is_public: isPublic };
}

/** Put this chart in the phone app, or take it out. */
export async function setChartMobile(
  call: ServiceCall,
  id: string,
  isMobile: boolean
): Promise<{ id: string; is_mobile: boolean }> {
  await chartToChange(call, id, "edit");
  return writeMobile(call, "chart", id, isMobile);
}

export async function deleteChart(call: ServiceCall, id: string): Promise<void> {
  await chartToChange(call, id, "delete");
  await getDb().deleteFrom("chart_definitions").where("id", "=", id).execute();
  await audit(call, { action: "delete", resourceType: "chart", resourceId: id });
}
