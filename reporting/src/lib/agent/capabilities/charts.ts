import { z } from "zod/v4";
import * as charts from "@/lib/services/charts";
import { defineCapability } from "../types";
import { descriptionInput, nameInput, pageInput, rowId, serviceCall } from "./common";

const chartType = z.enum(charts.CHART_TYPES).describe("How the chart draws its data.");

const chartConfig = z
  .record(z.string(), z.unknown())
  .describe("Axes, legend, series and tooltip settings, as the chart editor stores them.");

const dataMapping = z
  .record(z.string(), z.unknown())
  .describe("Which result columns feed the axes: { xAxis: { field }, yAxis: [{ field }] }.");

export const chartCapabilities = [
  defineCapability({
    name: "chart.list",
    title: "List charts",
    description: "List chart definitions, newest first, one page at a time.",
    input: pageInput,
    permission: { resource: "chart", actions: ["view"] },
    effect: "read",
    confirm: false,
    longRunning: false,
    handler: (input, context) => charts.listCharts(serviceCall(context, "chart.list"), input),
  }),

  defineCapability({
    name: "chart.get",
    title: "Read a chart",
    description: "Read one chart definition: its type, saved query, configuration and data mapping.",
    input: z.strictObject({ id: rowId("chart") }),
    permission: { resource: "chart", actions: ["view"] },
    effect: "read",
    confirm: false,
    longRunning: false,
    handler: (input, context) => charts.getChart(serviceCall(context, "chart.get"), input.id),
  }),

  defineCapability({
    name: "chart.show",
    title: "Show a chart",
    description: `Show a chart: its definition, the rows its saved query returns for the caller (at most ${charts.CHART_SHOW_ROW_LIMIT}, with the full count) and the path where the platform draws it. Refused when the query names a table the caller may not read.`,
    input: z.strictObject({ id: rowId("chart") }),
    permission: { resource: "chart", actions: ["view"] },
    effect: "read",
    confirm: false,
    longRunning: false,
    handler: (input, context) => charts.showChart(serviceCall(context, "chart.show"), input.id),
  }),

  defineCapability({
    name: "chart.create",
    title: "Create a chart",
    description:
      "Create a chart over a saved query. The chart belongs to the caller. Find the saved query with query.list first.",
    input: z.strictObject({
      name: nameInput.describe("The chart's name."),
      description: descriptionInput.optional(),
      chart_type: chartType,
      chart_config: chartConfig,
      saved_query_id: rowId("saved query").optional(),
      data_mapping: dataMapping.optional(),
    }),
    permission: { resource: "chart", actions: ["create"] },
    effect: "write",
    confirm: true,
    longRunning: false,
    handler: (input, context) => charts.createChart(serviceCall(context, "chart.create"), input),
  }),

  defineCapability({
    name: "chart.update",
    title: "Change a chart",
    description:
      "Change a chart the caller owns (an administrator may change any). Fields left out keep their stored value.",
    input: z.strictObject({
      id: rowId("chart"),
      name: nameInput.optional(),
      description: descriptionInput.nullable().optional(),
      chart_type: chartType.optional(),
      chart_config: chartConfig.optional(),
      data_mapping: dataMapping.optional(),
      saved_query_id: rowId("saved query").nullable().optional(),
      refresh_interval: z
        .number()
        .int()
        .min(0)
        .nullable()
        .optional()
        .describe("Seconds between automatic refreshes; 0 or null for none."),
    }),
    permission: { resource: "chart", actions: ["edit"] },
    ownership: "owner-or-admin",
    effect: "write",
    confirm: true,
    longRunning: false,
    handler: ({ id, ...fields }, context) =>
      charts.updateChart(serviceCall(context, "chart.update"), id, fields),
  }),

  defineCapability({
    name: "chart.setVisibility",
    title: "Make a chart public or private",
    description:
      "Set whether the chart's share link shows its public page to people who are not signed in.",
    input: z.strictObject({ id: rowId("chart"), isPublic: z.boolean() }),
    permission: { resource: "chart", actions: ["edit"] },
    ownership: "owner-or-admin",
    effect: "write",
    confirm: true,
    longRunning: false,
    handler: (input, context) =>
      charts.setChartVisibility(serviceCall(context, "chart.setVisibility"), input.id, {
        isPublic: input.isPublic,
      }),
  }),

  defineCapability({
    name: "chart.delete",
    title: "Delete a chart",
    description:
      "Permanently delete a chart the caller owns (an administrator may delete any). It cannot be restored.",
    input: z.strictObject({ id: rowId("chart") }),
    permission: { resource: "chart", actions: ["delete"] },
    ownership: "owner-or-admin",
    effect: "destructive",
    confirm: true,
    longRunning: false,
    handler: async (input, context) => {
      await charts.deleteChart(serviceCall(context, "chart.delete"), input.id);
      return { id: input.id, deleted: true };
    },
  }),
];
