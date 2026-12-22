import { JOB_CREATE_ACTIONS } from "@/lib/services/jobs";
import * as tasks from "@/lib/services/tasks";
import { JOB_FORMATS } from "@/lib/jobs/job-vocabulary";
import { z } from "zod/v4";
import * as reports from "@/lib/services/reports";
import { reportRows } from "@/lib/services/report-data";
import { defineCapability } from "../types";
import { descriptionInput, nameInput, pageInput, rowId, serviceCall } from "./common";

const exportFormats = z
  .array(z.enum(reports.REPORT_EXPORT_FORMATS))
  .min(1)
  .describe("The file formats the report may be exported as.");

const columnConfig = z
  .array(z.unknown())
  .describe("The report's columns, in display order, as the report editor stores them.");

/** The most rows `report.preview` returns: a look at a report, not a copy of it. */
export const REPORT_PREVIEW_MAX_ROWS = 50;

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
    handler: (input, context) => reports.listReports(serviceCall(context, "report.list"), input),
  }),

  defineCapability({
    name: "report.get",
    title: "Read a report",
    description:
      "Read one report definition: its saved query, columns, filters, sorting and formats.",
    input: z.strictObject({ id: rowId("report") }),
    permission: { resource: "report", actions: ["view"] },
    effect: "read",
    confirm: false,
    longRunning: false,
    handler: (input, context) => reports.getReport(serviceCall(context, "report.get"), input.id),
  }),

  defineCapability({
    name: "report.preview",
    title: "Show a report's first rows",
    description:
      "Run a report's saved query as the caller and return its first rows (at most 50) and the total row count. Read-only and immediate; the caller must be able to read every table the query names. For a whole report as a file use report.export.",
    input: z.strictObject({
      id: rowId("report"),
      rows: z
        .number()
        .int()
        .min(1)
        .max(REPORT_PREVIEW_MAX_ROWS)
        .default(20)
        .describe("How many rows to return."),
    }),
    permission: { resource: "report", actions: ["view"] },
    effect: "read",
    confirm: false,
    longRunning: false,
    handler: (input, context) =>
      reportRows(serviceCall(context, "report.preview"), input.id, {
        page: 0,
        pageSize: input.rows,
      }),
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
      filterConfig: z
        .unknown()
        .optional()
        .describe("The report's filters, as the editor stores them."),
      sortConfig: z.unknown().optional().describe("The report's default sort."),
      paginationConfig: z.unknown().optional().describe("Rows per page when the report is viewed."),
      exportFormats: exportFormats.optional(),
    }),
    permission: { resource: "report", actions: ["create"] },
    effect: "write",
    confirm: true,
    longRunning: false,
    handler: (input, context) => reports.createReport(serviceCall(context, "report.create"), input),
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

  defineCapability({
    name: "report.export",
    title: "Export a report to a file",
    description:
      "Render a report to a csv, xlsx or pdf file and return a task handle. The file is made as the caller, who must be able to run the report's query now; ask `tasks/get` with the handle until it is completed, then download the file from the path it gives.",
    input: z.strictObject({
      id: rowId("report"),
      format: z.enum(JOB_FORMATS).default("csv").describe("The file's format."),
    }),
    permission: { resource: "job", actions: JOB_CREATE_ACTIONS },
    effect: "write",
    confirm: true,
    longRunning: true,
    handler: (input, context) =>
      tasks.startExport(serviceCall(context, "report.export"), {
        kind: "report",
        targetId: input.id,
        format: input.format,
      }),
  }),
];
