/**
 * Dashboards and their widgets: the one implementation behind `/api/dashboards`,
 * `/api/dashboards/:id`, `/api/dashboards/:id/widgets[/:widgetId]` and the `dashboard.*`
 * agent capabilities.
 *
 * A widget has no owner of its own: changing one is changing its dashboard, so it takes
 * `dashboard:edit` and the dashboard's ownership.
 *
 * See `service-call.ts` for why the checks are here rather than in each caller.
 */

import { randomUUID } from "node:crypto";
import type { Selectable } from "kysely";
import { getDb } from "@/lib/db/config";
import type { DashboardLayoutsTable, DashboardWidgetsTable } from "@/lib/db/kysely-db";
import { appError, ServerFunctionError } from "@/lib/errors/app-error";
import { assertOwnerOrAdmin, assertPermission } from "@/lib/permissions/resource-guard";
import { type CatalogRequest, catalogWhere, visibleToCaller, writeMobile } from "./mobile";
import {
  audit,
  auditWithoutFailing,
  type Page,
  pageOf,
  type ServiceCall,
} from "./service-call";
import { readVisibility } from "./visibility";

export type DashboardRow = Selectable<DashboardLayoutsTable>;
export type DashboardWidgetRow = Selectable<DashboardWidgetsTable>;

/** The widget kinds the Add Widget dialog offers (`components/dashboard/add-widget-dialog.tsx`). */
export const WIDGET_TYPES = ["chart", "report", "metric", "text"] as const;

const NOT_FOUND = "Dashboard not found";
const WIDGET_NOT_FOUND = "Widget not found";

export interface CreateDashboardFields {
  name: string;
  description?: string;
  /** The grid layout; the editor sends it as `layout` and older clients as `layoutConfig`. */
  layout: object;
  isPublic?: boolean;
}

/** A partial change, merged as `PUT /api/dashboards/:id` has always merged it. */
export interface UpdateDashboardFields {
  name?: string;
  description?: string | null;
  layoutConfig?: object;
  isPublic?: boolean;
}

export interface AddWidgetFields {
  widgetType: string;
  reportId?: string | null;
  chartId?: string | null;
  positionConfig?: object;
  widgetConfig?: object | null;
}

export interface UpdateWidgetFields {
  positionConfig?: object;
  widgetConfig?: object | null;
}

async function readDashboard(id: string): Promise<DashboardRow | undefined> {
  return getDb().selectFrom("dashboard_layouts").selectAll().where("id", "=", id).executeTakeFirst();
}

async function dashboardToChange(
  call: ServiceCall,
  id: string,
  action: "edit" | "delete"
): Promise<DashboardRow> {
  assertPermission(call.actor, "dashboard", action);
  const existing = await readDashboard(id);
  if (!existing) throw appError("NOT_FOUND", { message: NOT_FOUND });
  assertOwnerOrAdmin(call.actor, existing.created_by, "dashboard");
  return existing;
}

/**
 * Refuse a change to this dashboard (or its widgets) before anything else is read. A route
 * calls it before reading its body, so a refusal is answered ahead of a malformed body, as
 * the routes always have.
 */
export async function assertDashboardChangeable(call: ServiceCall, id: string): Promise<void> {
  await dashboardToChange(call, id, "edit");
}

export async function listDashboards(
  call: ServiceCall,
  request: CatalogRequest
): Promise<Page<DashboardRow>> {
  assertPermission(call.actor, "dashboard", "view");
  const db = getDb();
  const where = catalogWhere(call, request);
  const items = await db
    .selectFrom("dashboard_layouts")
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
    .selectFrom("dashboard_layouts")
    .select(db.fn.count<number>("id").as("count"))
    .where(where)
    .executeTakeFirstOrThrow();
  return pageOf(items, Number(counted.count), request);
}

export async function getDashboard(call: ServiceCall, id: string): Promise<DashboardRow> {
  assertPermission(call.actor, "dashboard", "view");
  const dashboard = await readDashboard(id);
  return visibleToCaller(call, dashboard, NOT_FOUND);
}

/**
 * Creating a dashboard takes `dashboard:edit`, as `POST /api/dashboards` always has: the seeded
 * Analyst role holds `dashboard:view` and `dashboard:edit`, and no role is granted a separate
 * create.
 */
export async function createDashboard(
  call: ServiceCall,
  fields: CreateDashboardFields
): Promise<{ id: string }> {
  assertPermission(call.actor, "dashboard", "edit");
  if (!fields.name || !fields.layout) {
    throw new ServerFunctionError("Missing required fields", "INVALID_INPUT", 400);
  }
  const id = randomUUID();
  const now = new Date().toISOString();
  await getDb()
    .insertInto("dashboard_layouts")
    .values({
      id,
      name: fields.name,
      description: fields.description || null,
      layout_config: JSON.stringify(fields.layout),
      is_public: fields.isPublic ?? false,
      created_by: call.actor.id,
      created_at: now,
      updated_at: now,
    })
    .executeTakeFirstOrThrow();

  // The REST route has never audited a dashboard's creation; an agent's creation is audited,
  // so that a row written by an agent always says so.
  if (call.origin) {
    await audit(call, {
      action: "create",
      resourceType: "dashboard",
      resourceId: id,
      details: { name: fields.name },
    });
  }
  return { id };
}

export async function updateDashboard(
  call: ServiceCall,
  id: string,
  fields: UpdateDashboardFields
): Promise<DashboardRow> {
  const existing = await dashboardToChange(call, id, "edit");
  await getDb()
    .updateTable("dashboard_layouts")
    .set({
      name: fields.name ?? existing.name,
      description: fields.description !== undefined ? fields.description : existing.description,
      layout_config: fields.layoutConfig
        ? JSON.stringify(fields.layoutConfig)
        : existing.layout_config,
      is_public: fields.isPublic !== undefined ? fields.isPublic : existing.is_public,
      updated_at: new Date().toISOString(),
    })
    .where("id", "=", id)
    .execute();

  // Non-fatal — an audit write that fails must not fail the save.
  auditWithoutFailing(call, { action: "update", resourceType: "dashboard", resourceId: id });

  const updated = await readDashboard(id);
  if (!updated) throw appError("NOT_FOUND", { message: NOT_FOUND });
  return updated;
}

/** Make a dashboard public or private. `body` is checked after the ownership question. */
export async function setDashboardVisibility(
  call: ServiceCall,
  id: string,
  body: unknown
): Promise<{ id: string; is_public: boolean }> {
  await dashboardToChange(call, id, "edit");
  const isPublic = readVisibility(body);
  await getDb()
    .updateTable("dashboard_layouts")
    .set({ is_public: isPublic, updated_at: new Date().toISOString() })
    .where("id", "=", id)
    .execute();
  await audit(call, {
    action: "update",
    resourceType: "dashboard",
    resourceId: id,
    details: { is_public: isPublic },
  });
  return { id, is_public: isPublic };
}

/** Put this dashboard in the phone app, or take it out. */
export async function setDashboardMobile(
  call: ServiceCall,
  id: string,
  isMobile: boolean
): Promise<{ id: string; is_mobile: boolean }> {
  await dashboardToChange(call, id, "edit");
  return writeMobile(call, "dashboard", id, isMobile);
}

export async function deleteDashboard(call: ServiceCall, id: string): Promise<void> {
  await dashboardToChange(call, id, "delete");
  // `dashboard_widgets.dashboard_id` has no foreign key, so deleting only the layout left every one
  // of its widgets behind, unreachable and counted by nothing. They go with it, together.
  await getDb()
    .transaction()
    .execute(async (trx) => {
      await trx.deleteFrom("dashboard_widgets").where("dashboard_id", "=", id).execute();
      await trx.deleteFrom("dashboard_layouts").where("id", "=", id).execute();
    });
  await audit(call, { action: "delete", resourceType: "dashboard", resourceId: id });
}

export async function listWidgets(
  call: ServiceCall,
  dashboardId: string
): Promise<{ items: DashboardWidgetRow[] }> {
  assertPermission(call.actor, "dashboard", "view");
  const db = getDb();
  const dashboard = await db
    .selectFrom("dashboard_layouts")
    .select(["id", "is_mobile"])
    .where("id", "=", dashboardId)
    .executeTakeFirst();
  visibleToCaller(call, dashboard, NOT_FOUND);
  let widgets = db.selectFrom("dashboard_widgets").selectAll().where("dashboard_id", "=", dashboardId);
  if (call.actor.channel === "mobile") {
    // A tile whose chart or report is not in the phone app is left out rather than drawn as a refusal.
    widgets = widgets
      .where((eb) =>
        eb.or([
          eb("chart_id", "is", null),
          eb("chart_id", "in", eb.selectFrom("chart_definitions").select("id").where("is_mobile", "=", true)),
        ])
      )
      .where((eb) =>
        eb.or([
          eb("report_id", "is", null),
          eb("report_id", "in", eb.selectFrom("report_definitions").select("id").where("is_mobile", "=", true)),
        ])
      );
  }
  return { items: await widgets.execute() };
}

export async function addWidget(
  call: ServiceCall,
  dashboardId: string,
  fields: Partial<AddWidgetFields>
): Promise<DashboardWidgetRow> {
  await dashboardToChange(call, dashboardId, "edit");
  if (!fields.widgetType) {
    // A 400 with VALIDATION_ERROR, as the route has always answered it.
    throw new ServerFunctionError("widgetType is required", "VALIDATION_ERROR", 400);
  }
  const db = getDb();
  const now = new Date().toISOString();
  const widgetId = randomUUID();
  await db
    .insertInto("dashboard_widgets")
    .values({
      id: widgetId,
      dashboard_id: dashboardId,
      widget_type: fields.widgetType,
      report_id: fields.reportId ?? null,
      chart_id: fields.chartId ?? null,
      position_config: JSON.stringify(fields.positionConfig ?? {}),
      widget_config: fields.widgetConfig ? JSON.stringify(fields.widgetConfig) : null,
      created_at: now,
      updated_at: now,
    })
    .execute();

  if (call.origin) {
    await audit(call, {
      action: "create",
      resourceType: "dashboard_widget",
      resourceId: widgetId,
      details: { dashboardId, widgetType: fields.widgetType },
    });
  }

  const widget = await db
    .selectFrom("dashboard_widgets")
    .selectAll()
    .where("id", "=", widgetId)
    .executeTakeFirst();
  if (!widget) throw appError("NOT_FOUND", { message: WIDGET_NOT_FOUND });
  return widget;
}

async function assertWidgetOnDashboard(dashboardId: string, widgetId: string): Promise<void> {
  const widget = await getDb()
    .selectFrom("dashboard_widgets")
    .select("id")
    .where("id", "=", widgetId)
    .where("dashboard_id", "=", dashboardId)
    .executeTakeFirst();
  if (!widget) throw appError("NOT_FOUND", { message: WIDGET_NOT_FOUND });
}

/**
 * Refuse a change to this widget before the body is read: the dashboard is changeable by the
 * caller and the widget is on it.
 */
export async function assertWidgetChangeable(
  call: ServiceCall,
  dashboardId: string,
  widgetId: string
): Promise<void> {
  await dashboardToChange(call, dashboardId, "edit");
  await assertWidgetOnDashboard(dashboardId, widgetId);
}

export async function updateWidget(
  call: ServiceCall,
  dashboardId: string,
  widgetId: string,
  fields: UpdateWidgetFields
): Promise<DashboardWidgetRow | undefined> {
  await assertWidgetChangeable(call, dashboardId, widgetId);
  const db = getDb();
  await db
    .updateTable("dashboard_widgets")
    .set({
      ...(fields.positionConfig !== undefined && {
        position_config: JSON.stringify(fields.positionConfig),
      }),
      ...(fields.widgetConfig !== undefined && {
        widget_config: fields.widgetConfig ? JSON.stringify(fields.widgetConfig) : null,
      }),
      updated_at: new Date().toISOString(),
    })
    .where("id", "=", widgetId)
    .where("dashboard_id", "=", dashboardId)
    .execute();

  if (call.origin) {
    await audit(call, {
      action: "update",
      resourceType: "dashboard_widget",
      resourceId: widgetId,
      details: { dashboardId },
    });
  }

  return db.selectFrom("dashboard_widgets").selectAll().where("id", "=", widgetId).executeTakeFirst();
}

export async function removeWidget(
  call: ServiceCall,
  dashboardId: string,
  widgetId: string
): Promise<void> {
  await assertWidgetChangeable(call, dashboardId, widgetId);
  await getDb()
    .deleteFrom("dashboard_widgets")
    .where("id", "=", widgetId)
    .where("dashboard_id", "=", dashboardId)
    .execute();

  if (call.origin) {
    await audit(call, {
      action: "delete",
      resourceType: "dashboard_widget",
      resourceId: widgetId,
      details: { dashboardId },
    });
  }
}
