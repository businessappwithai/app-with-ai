import { JOB_CREATE_ACTIONS } from "@/lib/services/jobs";
import * as tasks from "@/lib/services/tasks";
import { JOB_FORMATS } from "@/lib/jobs/job-vocabulary";
import { z } from "zod/v4";
import * as queries from "@/lib/services/queries";
import { usableDataSourceIds } from "../caller-enums";
import { defineCapability } from "../types";
import { descriptionInput, MAX_AGENT_PAGE_SIZE, nameInput, rowId, serviceCall } from "./common";

export const queryCapabilities = [
  defineCapability({
    name: "query.list",
    title: "List saved queries",
    description:
      "List saved queries, newest first, one page at a time; `search` matches the name, the description and the data source's name.",
    input: z.strictObject({
      page: z.number().int().min(0).default(0),
      pageSize: z.number().int().min(1).max(MAX_AGENT_PAGE_SIZE).default(20),
      search: z.string().max(200).optional().describe("Text to look for; case is ignored."),
    }),
    permission: { resource: "query", actions: ["view"] },
    effect: "read",
    confirm: false,
    longRunning: false,
    handler: (input, context) =>
      queries.listSavedQueries(serviceCall(context, "query.list"), input),
  }),

  defineCapability({
    name: "query.get",
    title: "Read a saved query",
    description: "Read one saved query: its SQL and the data source it runs on.",
    input: z.strictObject({ id: rowId("saved query") }),
    permission: { resource: "query", actions: ["view"] },
    effect: "read",
    confirm: false,
    longRunning: false,
    handler: (input, context) =>
      queries.getSavedQuery(serviceCall(context, "query.get"), input.id),
  }),

  defineCapability({
    name: "query.save",
    title: "Save a query",
    description:
      "Save a read-only SQL query on a data source, for reports, charts and jobs to use. It must be one SELECT, WITH, EXPLAIN, SHOW or DESCRIBE statement, and every table it names must be one the caller may read.",
    input: z.strictObject({
      name: nameInput.describe("The saved query's name."),
      description: descriptionInput.optional(),
      dataSourceId: rowId("data source").describe(
        "The data source the query runs on; only data sources the caller can query are offered."
      ),
      sqlContent: z.string().trim().min(1).max(50000).describe("The SQL statement."),
    }),
    permission: { resource: "query", actions: ["create"] },
    effect: "write",
    confirm: true,
    longRunning: false,
    callerEnums: async (actor) => ({ dataSourceId: await usableDataSourceIds(actor) }),
    handler: (input, context) =>
      queries.createSavedQuery(serviceCall(context, "query.save"), input),
  }),

  defineCapability({
    name: "query.run",
    title: "Run a saved query",
    description: `Run a saved query for the caller and return its rows: at most ${queries.SAVED_QUERY_RUN_LIMIT} unless the statement sets its own LIMIT. It is refused when the statement names a table the caller may not read.`,
    input: z.strictObject({ id: rowId("saved query") }),
    permission: { resource: "query", actions: ["view"] },
    effect: "read",
    confirm: false,
    longRunning: false,
    handler: (input, context) =>
      queries.runSavedQuery(serviceCall(context, "query.run"), input.id),
  }),

  defineCapability({
    name: "query.export",
    title: "Export a saved query to a file",
    description:
      "Export a saved query's rows to a csv, xlsx or pdf file and return a task handle. The file is made as the caller, who must be able to read every table the query names; ask `tasks/get` with the handle until it is completed, then download the file from the path it gives.",
    input: z.strictObject({
      id: rowId("saved query"),
      format: z.enum(JOB_FORMATS).default("csv").describe("The file's format."),
    }),
    permission: { resource: "job", actions: JOB_CREATE_ACTIONS },
    effect: "write",
    confirm: true,
    longRunning: true,
    handler: (input, context) =>
      tasks.startExport(serviceCall(context, "query.export"), {
        kind: "export",
        targetId: input.id,
        format: input.format,
      }),
  }),
];
