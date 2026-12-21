import * as tasks from "@/lib/services/tasks";
import { z } from "zod/v4";
import { isValidCron } from "@/lib/jobs/cron";
import { JOB_FORMATS, JOB_TYPES } from "@/lib/jobs/job-vocabulary";
import * as jobs from "@/lib/services/jobs";
import { defineCapability } from "../types";
import { nameInput, rowId, serviceCall } from "./common";

export const jobCapabilities = [
  defineCapability({
    name: "job.list",
    title: "List scheduled jobs",
    description: "List job definitions — reports and exports that run unattended — newest first.",
    input: z.strictObject({
      page: z.number().int().min(0).default(0),
      pageSize: z.number().int().min(1).max(100).default(50),
    }),
    permission: { resource: "job", actions: ["view"] },
    // Who a job's results are mailed to is personal data the model choosing a tool has no use for.
    sensitiveOutput: ["items.notification_config"],
    effect: "read",
    confirm: false,
    longRunning: false,
    handler: (input, context) => jobs.listJobs(serviceCall(context, "job.list"), input),
  }),

  defineCapability({
    name: "job.schedule",
    title: "Schedule a report or an export",
    description:
      "Create a job that renders a report (job_type report, target_id a report's id) or exports a saved query (job_type export, target_id a saved query's id), on a five-field UTC cron schedule or, with no schedule, when run. The job runs as the caller, and is refused if the caller could not run its query now.",
    input: z.strictObject({
      name: nameInput.describe("The job's name."),
      job_type: z.enum(JOB_TYPES),
      target_id: rowId("report or saved query"),
      schedule_cron: z
        .string()
        .trim()
        .refine(isValidCron, "schedule_cron must be five cron fields (minute hour day month weekday), in UTC")
        .nullish()
        .describe("When it runs, as five cron fields in UTC: \"0 7 * * 1\" is 07:00 every Monday."),
      parameters: z
        .looseObject({ format: z.enum(JOB_FORMATS).default("csv") })
        .default({ format: "csv" })
        .describe("The output file's format."),
      is_active: z.boolean().default(true),
    }),
    permission: { resource: "job", actions: jobs.JOB_CREATE_ACTIONS },
    effect: "write",
    confirm: true,
    longRunning: false,
    handler: (input, context) => jobs.createJob(serviceCall(context, "job.schedule"), input),
  }),

  defineCapability({
    name: "job.executions",
    title: "Read a job's runs",
    description:
      "List the latest runs of a job the caller owns (an administrator may read any): when each ran, whether it completed, and why it failed.",
    input: z.strictObject({ id: rowId("job") }),
    permission: { resource: "job", actions: ["view"] },
    ownership: "owner-or-admin",
    effect: "read",
    confirm: false,
    longRunning: false,
    handler: (input, context) =>
      jobs.listJobExecutions(serviceCall(context, "job.executions"), input.id),
  }),

  defineCapability({
    name: "job.runNow",
    title: "Run a job now",
    description:
      "Start a job definition immediately, as its owner, and return a task handle. The run takes longer than a request should wait: ask `tasks/get` with the handle until it is completed or failed. The caller must own the job (an administrator may run any), and at most four tasks may be waiting or running at once.",
    input: z.strictObject({ id: rowId("job") }),
    permission: { resource: "job", actions: jobs.JOB_CREATE_ACTIONS },
    ownership: "owner-or-admin",
    effect: "write",
    confirm: true,
    longRunning: true,
    handler: (input, context) => tasks.runJobNow(serviceCall(context, "job.runNow"), input.id),
  }),
];
