import { z } from "zod/v4";
import * as reports from "@/lib/services/reports";
import { defineCapability } from "../types";
import { descriptionInput, nameInput, pageInput, rowId, serviceCall } from "./common";

const exportFormats = z
  .array(z.enum(reports.REPORT_EXPORT_FORMATS))
  .min(1)
  .describe("The file formats the report may be exported as.");

const columnConfig = z
  .array(z.unknown())
  .describe("The report's columns, in display order, as the report editor stores them.");

export const reportCapabilities = [
  defineCapability({
    name: "report.list",
    title: "List reports",
    description: "List report definitions, newest first, one page at a time.",
    input: pageInput,
    permission: { resource: "report", actions: ["view"] },
    effect: "read",
    confirm: false,
    longRunning: false,
    handler: (input, context) =>
      reports.listReports(serviceCall(context, "report.list"), input),
  }),

  defineCapability({
    name: "report.get",
    title: "Read a report",
    description: "Read one report definition: its saved query, columns, filters, sorting and formats.",
    input: z.strictObject({ id: rowId("report") }),
    permission: { resource: "report", actions: ["view"] },
    effect: "read",
    confirm: false,
    longRunning: false,
    handler: (input, context) => reports.getReport(serviceCall(context, "report.get"), input.id),
  }),

  defineCapability({
    name: "report.create",
    title: "Create a report",
    description:
      "Create a report definition over a saved query. The report belongs to the caller. Find the saved query with query.list first.",
    input: z.strictObject({
      name: nameInput.describe("The report's name, as people will see it in the list."),
      description: descriptionInput.optional().describe("What the report shows and for whom."),
      savedQueryId: rowId("saved query").optional(),
      columnConfig: columnConfig.optional(),
      filterConfig: z.unknown().optional().describe("The report's filters, as the editor stores them."),
      sortConfig: z.unknown().optional().describe("The report's default sort."),
      paginationConfig: z.unknown().optional().describe("Rows per page when the report is viewed."),
      exportFormats: exportFormats.optional(),
    }),
    permission: { resource: "report", actions: ["create"] },
    effect: "write",
    confirm: true,
    longRunning: false,
    handler: (input, context) =>
      reports.createReport(serviceCall(context, "report.create"), input),
  }),

  defineCapability({
    name: "report.update",
    title: "Change a report",
    description:
      "Change a report the caller owns (an administrator may change any). Fields left out keep their stored value.",
    input: z.strictObject({
      id: rowId("report"),
      name: nameInput.optional(),
      description: descriptionInput.nullable().optional(),
      savedQueryId: rowId("saved query").nullable().optional(),
      columnConfig: columnConfig.optional(),
      filterConfig: z.unknown().optional(),
      sortConfig: z.unknown().optional(),
      paginationConfig: z.unknown().optional(),
      exportFormats: exportFormats.optional(),
    }),
    permission: { resource: "report", actions: ["edit"] },
    ownership: "owner-or-admin",
    effect: "write",
    confirm: true,
    longRunning: false,
    handler: ({ id, ...fields }, context) =>
      reports.updateReport(serviceCall(context, "report.update"), id, fields),
  }),

  defineCapability({
    name: "report.delete",
    title: "Delete a report",
    description:
      "Permanently delete a report the caller owns (an administrator may delete any). It cannot be restored.",
    input: z.strictObject({ id: rowId("report") }),
    permission: { resource: "report", actions: ["delete"] },
    ownership: "owner-or-admin",
    effect: "destructive",
    confirm: true,
    longRunning: false,
    handler: async (input, context) => {
      await reports.deleteReport(serviceCall(context, "report.delete"), input.id);
      return { id: input.id, deleted: true };
    },
  }),
];
