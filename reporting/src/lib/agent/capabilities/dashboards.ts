import { z } from "zod/v4";
import * as dashboards from "@/lib/services/dashboards";
import { defineCapability } from "../types";
import { descriptionInput, nameInput, pageInput, rowId, serviceCall } from "./common";

const layout = z
  .record(z.string(), z.unknown())
  .describe("The grid layout, as the dashboard editor stores it.");

const position = z
  .strictObject({
    x: z.number().int().min(0),
    y: z.number().int().min(0),
    w: z.number().int().min(1),
    h: z.number().int().min(1),
  })
  .describe("The widget's place on the twelve-column grid, in grid units.");

const widgetConfig = z
  .record(z.string(), z.unknown())
  .describe("The widget's own settings: a title, a metric's field, a text widget's text.");

export const dashboardCapabilities = [
  defineCapability({
    name: "dashboard.list",
    title: "List dashboards",
    description: "List dashboards, newest first, one page at a time.",
    input: pageInput,
    permission: { resource: "dashboard", actions: ["view"] },
    effect: "read",
    confirm: false,
    longRunning: false,
    handler: (input, context) =>
      dashboards.listDashboards(serviceCall(context, "dashboard.list"), input),
  }),

  defineCapability({
    name: "dashboard.get",
    title: "Read a dashboard",
    description: "Read one dashboard's name, description, layout and visibility.",
    input: z.strictObject({ id: rowId("dashboard") }),
    permission: { resource: "dashboard", actions: ["view"] },
    effect: "read",
    confirm: false,
    longRunning: false,
    handler: (input, context) =>
      dashboards.getDashboard(serviceCall(context, "dashboard.get"), input.id),
  }),

  defineCapability({
    name: "dashboard.create",
    title: "Create a dashboard",
    description:
      "Create an empty dashboard that belongs to the caller; place charts and reports on it with dashboard.widget.add.",
    input: z.strictObject({
      name: nameInput.describe("The dashboard's name."),
      description: descriptionInput.optional(),
      layout,
      isPublic: z.boolean().default(false).describe("Whether its share link shows a public page."),
    }),
    // Creating a dashboard has always taken `dashboard:edit`; no role is granted a separate create.
    permission: { resource: "dashboard", actions: ["edit"] },
    effect: "write",
    confirm: true,
    longRunning: false,
    handler: (input, context) =>
      dashboards.createDashboard(serviceCall(context, "dashboard.create"), input),
  }),

  defineCapability({
    name: "dashboard.update",
    title: "Change a dashboard",
    description:
      "Change a dashboard the caller owns (an administrator may change any). Fields left out keep their stored value.",
    input: z.strictObject({
      id: rowId("dashboard"),
      name: nameInput.optional(),
      description: descriptionInput.nullable().optional(),
      layoutConfig: layout.optional(),
      isPublic: z.boolean().optional(),
    }),
    permission: { resource: "dashboard", actions: ["edit"] },
    ownership: "owner-or-admin",
    effect: "write",
    confirm: true,
    longRunning: false,
    handler: ({ id, ...fields }, context) =>
      dashboards.updateDashboard(serviceCall(context, "dashboard.update"), id, fields),
  }),

  defineCapability({
    name: "dashboard.delete",
    title: "Delete a dashboard",
    description:
      "Permanently delete a dashboard the caller owns (an administrator may delete any). It cannot be restored.",
    input: z.strictObject({ id: rowId("dashboard") }),
    permission: { resource: "dashboard", actions: ["delete"] },
    ownership: "owner-or-admin",
    effect: "destructive",
    confirm: true,
    longRunning: false,
    handler: async (input, context) => {
      await dashboards.deleteDashboard(serviceCall(context, "dashboard.delete"), input.id);
      return { id: input.id, deleted: true };
    },
  }),

  defineCapability({
    name: "dashboard.widget.list",
    title: "List a dashboard's widgets",
    description: "List the widgets placed on one dashboard, with the chart or report each shows.",
    input: z.strictObject({ dashboardId: rowId("dashboard") }),
    permission: { resource: "dashboard", actions: ["view"] },
    effect: "read",
    confirm: false,
    longRunning: false,
    handler: (input, context) =>
      dashboards.listWidgets(serviceCall(context, "dashboard.widget.list"), input.dashboardId),
  }),

  defineCapability({
    name: "dashboard.widget.add",
    title: "Add a widget to a dashboard",
    description:
      "Place a chart, a report, a metric or a text block on a dashboard the caller owns. A chart widget names chartId; a report widget names reportId.",
    input: z
      .strictObject({
        dashboardId: rowId("dashboard"),
        widgetType: z.enum(dashboards.WIDGET_TYPES),
        chartId: rowId("chart").optional(),
        reportId: rowId("report").optional(),
        positionConfig: position.optional(),
        widgetConfig: widgetConfig.optional(),
      })
      .refine((w) => w.widgetType !== "chart" || w.chartId !== undefined, {
        message: "A chart widget needs chartId",
        path: ["chartId"],
      })
      .refine((w) => w.widgetType !== "report" || w.reportId !== undefined, {
        message: "A report widget needs reportId",
        path: ["reportId"],
      }),
    permission: { resource: "dashboard", actions: ["edit"] },
    ownership: "owner-or-admin",
    effect: "write",
    confirm: true,
    longRunning: false,
    handler: ({ dashboardId, ...fields }, context) =>
      dashboards.addWidget(serviceCall(context, "dashboard.widget.add"), dashboardId, fields),
  }),

  defineCapability({
    name: "dashboard.widget.update",
    title: "Move or reconfigure a widget",
    description: "Change where a widget sits on its dashboard, or its own settings.",
    input: z.strictObject({
      dashboardId: rowId("dashboard"),
      widgetId: rowId("widget"),
      positionConfig: position.optional(),
      widgetConfig: widgetConfig.nullable().optional(),
    }),
    permission: { resource: "dashboard", actions: ["edit"] },
    ownership: "owner-or-admin",
    effect: "write",
    confirm: true,
    longRunning: false,
    handler: ({ dashboardId, widgetId, ...fields }, context) =>
      dashboards.updateWidget(
        serviceCall(context, "dashboard.widget.update"),
        dashboardId,
        widgetId,
        fields
      ),
  }),

  defineCapability({
    name: "dashboard.widget.remove",
    title: "Remove a widget from a dashboard",
    description:
      "Take a widget off a dashboard the caller owns. The chart or report it showed is not deleted.",
    input: z.strictObject({ dashboardId: rowId("dashboard"), widgetId: rowId("widget") }),
    permission: { resource: "dashboard", actions: ["edit"] },
    ownership: "owner-or-admin",
    effect: "destructive",
    confirm: true,
    longRunning: false,
    handler: async (input, context) => {
      await dashboards.removeWidget(
        serviceCall(context, "dashboard.widget.remove"),
        input.dashboardId,
        input.widgetId
      );
      return { id: input.widgetId, removed: true };
    },
  }),
];
