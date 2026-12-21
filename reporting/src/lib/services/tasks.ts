/**
 * Tasks: a capability that takes longer than a request should wait runs in the background, and
 * its caller is handed a handle to ask about.
 *
 * There is no task store of its own. A task **is** a `job_executions` row of a real job
 * definition, so the Jobs page lists it, `GET /api/jobs/:executionId/result` serves its file to
 * its owner, and the claim-once index that stops a schedule running twice stops this too. What
 * a task adds to the row is only its metadata: who asked, through which capability.
 *
 *   job.runNow      runs a job definition now, as its owner, exactly as its schedule would
 *   report.export   renders a report to a file
 *   query.export    exports a saved query to a file
 *
 * The last two create a one-off, inactive job definition, so what a task did is on the same
 * record as everything else a job did. Permission and query access are decided **before** the
 * row is written, so a refusal is the answer to the call and not a task that fails a moment later.
 * The worker then asks again as the owner (`refuseJobQuery`), as a scheduled run does.
 *
 * Nothing here can interrupt a run, which is why there is no cancel. A row that is still
 * `queued` or `running` long after it started was lost with its process, and is reported failed.
 */

import { randomUUID } from "node:crypto";
import { getDb } from "@/lib/db/config";
import { appError, ServerFunctionError } from "@/lib/errors/app-error";
import { resolveJobTarget, type JobTarget } from "@/lib/jobs/job-input";
import type { RunnableJobType } from "@/lib/jobs/job-vocabulary";
import type { JobResult } from "@/lib/jobs/types";
import { processExportJob } from "@/lib/jobs/workers/export-worker";
import { processReportJob } from "@/lib/jobs/workers/report-worker";
import { getLogger } from "@/lib/logging/logger";
import { refuseJobQuery } from "@/lib/permissions/actor";
import { assertAnyPermission, assertOwnerOrAdmin, assertPermission, isAdminUser } from "@/lib/permissions/resource-guard";
import { audit, type AuditRecord, type ServiceCall } from "./service-call";
import { createJob, JOB_CREATE_ACTIONS } from "./jobs";

export type TaskStatus = "queued" | "running" | "completed" | "failed";

export interface TaskView {
  taskId: string;
  capability: string;
  status: TaskStatus;
  /** A sentence about the state: what is running, or why it failed. */
  statusMessage: string;
  jobId: string;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  rowCount: number | null;
  durationMs: number | null;
  /** Whether a file was produced. It is downloaded from `resultPath`, by its owner. */
  hasResult: boolean;
  resultPath: string | null;
}

/** How long a task may stay queued or running before it is taken as lost with its process. */
export const QUEUED_STALE_MS = 10 * 60 * 1000;
export const RUNNING_STALE_MS = 60 * 60 * 1000;
/** Tasks one caller may have waiting or running at a time. */
export const MAX_ACTIVE_TASKS = 4;
/** Suggested delay between asking. */
export const POLL_INTERVAL_MS = 2000;

export interface TaskDefinition {
  id: string;
  job_type: string;
  target_id: string;
  parameters: string | null;
  created_by: string | null;
}

export interface TaskRow {
  id: string;
  job_definition_id: string;
  status: string;
  started_at: string | null;
  completed_at: string | null;
  result_location: string | null;
  error_message: string | null;
  execution_metadata: string | null;
  created_at: string | null;
}

export interface TaskStore {
  loadDefinition(jobId: string): Promise<TaskDefinition | null>;
  loadTarget(type: RunnableJobType, targetId: string): Promise<JobTarget | null>;
  /** Tasks this caller has queued or running that are not yet stale. */
  countActive(ownerId: string, since: Date): Promise<number>;
  insert(row: {
    id: string;
    jobId: string;
    createdAt: string;
    metadata: Record<string, unknown>;
  }): Promise<void>;
  markRunning(id: string, startedAt: string): Promise<void>;
  finish(
    id: string,
    outcome: { status: "completed" | "failed"; result?: JobResult; error?: string },
    metadata: Record<string, unknown>
  ): Promise<void>;
  load(id: string): Promise<TaskRow | null>;
}

export interface TaskDeps {
  store: TaskStore;
  /** Null when `userId` may run the SQL; otherwise the reason. */
  refuse(userId: string | null, sql: string, dataSourceId: string): Promise<string | null>;
  run(type: RunnableJobType, targetId: string, userId: string, format: string): Promise<JobResult>;
  /** The audit row of the run. */
  audit(call: ServiceCall, record: AuditRecord): Promise<void>;
  /** Starts the background work. A test passes a function that collects it. */
  schedule(work: () => Promise<void>): void;
  now(): Date;
}

function parse(metadata: string | null): Record<string, unknown> {
  if (!metadata) return {};
  try {
    const value: unknown = JSON.parse(metadata);
    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function formatOf(parameters: string | null): string {
  try {
    const format = (JSON.parse(parameters ?? "{}") as { format?: unknown }).format;
    return typeof format === "string" ? format : "csv";
  } catch {
    return "csv";
  }
}

/** A row as the caller sees it. Pure: the clock is an argument. */
export function toTaskView(row: TaskRow, now: Date): TaskView {
  const metadata = parse(row.execution_metadata);
  const createdAt = row.created_at ?? row.started_at ?? now.toISOString();
  let status: TaskStatus =
    row.status === "completed" || row.status === "failed" || row.status === "running"
      ? row.status
      : "queued";
  let message: string;
  let error = row.error_message;

  const age = now.getTime() - Date.parse(row.started_at ?? createdAt);
  if (
    (status === "queued" && age > QUEUED_STALE_MS) ||
    (status === "running" && age > RUNNING_STALE_MS)
  ) {
    status = "failed";
    error = "The task was interrupted before it finished.";
  }

  if (status === "failed") message = error ?? "The task failed.";
  else if (status === "completed") message = "Done.";
  else if (status === "running") message = "Running.";
  else message = "Waiting to start.";

  const hasResult = status === "completed" && !!row.result_location;
  return {
    taskId: row.id,
    capability: typeof metadata.capability === "string" ? metadata.capability : "",
    status,
    statusMessage: message,
    jobId: row.job_definition_id,
    createdAt,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    rowCount: typeof metadata.rowCount === "number" ? metadata.rowCount : null,
    durationMs: typeof metadata.duration === "number" ? metadata.duration : null,
    hasResult,
    resultPath: hasResult ? `/api/jobs/${row.id}/result` : null,
  };
}

function ownerOf(row: TaskRow): string | null {
  const owner = parse(row.execution_metadata).owner;
  return typeof owner === "string" ? owner : null;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

export const databaseStore: TaskStore = {
  async loadDefinition(jobId) {
    const row = await getDb()
      .selectFrom("job_definitions")
      .select(["id", "job_type", "target_id", "parameters", "created_by"])
      .where("id", "=", jobId)
      .where("is_deleted", "=", false)
      .executeTakeFirst();
    return row ?? null;
  },

  loadTarget: (type, targetId) => resolveJobTarget(type, targetId),

  async countActive(ownerId, since) {
    const result = await getDb()
      .selectFrom("job_executions")
      .select((eb) => eb.fn.count("id").as("total"))
      .where("status", "in", ["queued", "running"])
      .where("created_at", ">=", since.toISOString())
      .where("execution_metadata", "like", `%"owner":"${escapeLike(ownerId)}"%`)
      .executeTakeFirst();
    return Number(result?.total ?? 0);
  },

  async insert(row) {
    await getDb()
      .insertInto("job_executions")
      .values({
        id: row.id,
        job_definition_id: row.jobId,
        status: "queued",
        started_at: null,
        completed_at: null,
        result_location: null,
        error_message: null,
        execution_metadata: JSON.stringify(row.metadata),
        // The claim-once index is (job, scheduled_for); a task takes a slot of its own.
        scheduled_for: `task:${row.id}`,
        created_at: row.createdAt,
      })
      .execute();
  },

  async markRunning(id, startedAt) {
    await getDb()
      .updateTable("job_executions")
      .set({ status: "running", started_at: startedAt })
      .where("id", "=", id)
      .where("status", "=", "queued")
      .execute();
  },

  async finish(id, outcome, metadata) {
    await getDb()
      .updateTable("job_executions")
      .set({
        status: outcome.status,
        completed_at: new Date().toISOString(),
        result_location: outcome.result?.outputLocation ?? null,
        error_message: outcome.error ?? null,
        execution_metadata: JSON.stringify({
          ...metadata,
          rowCount: outcome.result?.rowCount ?? null,
          duration: outcome.result?.duration ?? null,
        }),
      })
      .where("id", "=", id)
      .execute();
  },

  async load(id) {
    const row = await getDb()
      .selectFrom("job_executions")
      .select([
        "id",
        "job_definition_id",
        "status",
        "started_at",
        "completed_at",
        "result_location",
        "error_message",
        "execution_metadata",
        "created_at",
      ])
      .where("id", "=", id)
      .executeTakeFirst();
    return row ?? null;
  },
};

export const defaultDeps: TaskDeps = {
  store: databaseStore,
  refuse: (userId, sql, dataSourceId) => refuseJobQuery(userId, sql, dataSourceId),
  audit,
  run: (type, targetId, userId, format) => {
    const asFormat = format as "csv" | "xlsx" | "pdf";
    return type === "report"
      ? processReportJob({ type: "report:generate", reportId: targetId, userId, format: asFormat })
      : processExportJob({ type: "data:export", queryId: targetId, userId, format: asFormat });
  },
  schedule: (work) => {
    setTimeout(() => {
      work().catch((err) =>
        getLogger("jobs").event("jobs.runner.failed", { what: "A task could not be recorded", err })
      );
    }, 0);
  },
  now: () => new Date(),
};

function isRunnable(type: string): type is RunnableJobType {
  return type === "report" || type === "export";
}

/** Queue one run of a definition and start it in the background. */
async function launch(
  call: ServiceCall,
  definition: TaskDefinition,
  capability: string,
  deps: TaskDeps
): Promise<TaskView> {
  if (!isRunnable(definition.job_type)) {
    throw appError("INVALID_ACTION", { message: "Only report and export jobs can be run" });
  }
  const type = definition.job_type;
  const target = await deps.store.loadTarget(type, definition.target_id);
  if (!target) throw appError("NOT_FOUND", { message: `No ${type} with that target_id` });

  // Decided here, so a refusal is the answer to the call, not a task that fails a moment later.
  const refusal = await deps.refuse(definition.created_by, target.sql_content, target.data_source_id);
  if (refusal !== null) throw new ServerFunctionError(refusal, "QUERY_ACCESS_DENIED", 403);

  const now = deps.now();
  const active = await deps.store.countActive(
    call.actor.id,
    new Date(now.getTime() - QUEUED_STALE_MS)
  );
  if (active >= MAX_ACTIVE_TASKS) {
    throw appError("RATE_LIMITED", {
      message: `You already have ${active} tasks waiting or running. Wait for one to finish.`,
    });
  }

  const id = randomUUID();
  const createdAt = now.toISOString();
  const metadata = { trigger: "task", capability, owner: call.actor.id };
  await deps.store.insert({ id, jobId: definition.id, createdAt, metadata });
  await deps.audit(call, {
    action: "execute",
    resourceType: "job",
    resourceId: definition.id,
    details: { task: id, job_type: type, target_id: definition.target_id },
  });

  const ownerId = definition.created_by;
  const format = formatOf(definition.parameters);
  deps.schedule(async () => {
    await deps.store.markRunning(id, deps.now().toISOString());
    try {
      if (!ownerId) throw new Error("The job has no owner to run as.");
      const result = await deps.run(type, definition.target_id, ownerId, format);
      await deps.store.finish(
        id,
        result.success
          ? { status: "completed", result }
          : { status: "failed", result, error: result.error ?? "The task failed." },
        metadata
      );
    } catch (error) {
      await deps.store.finish(
        id,
        { status: "failed", error: error instanceof Error ? error.message : String(error) },
        metadata
      );
    }
  });

  return toTaskView(
    {
      id,
      job_definition_id: definition.id,
      status: "queued",
      started_at: null,
      completed_at: null,
      result_location: null,
      error_message: null,
      execution_metadata: JSON.stringify(metadata),
      created_at: createdAt,
    },
    now
  );
}

/** `job.runNow`: run an existing definition now, as its owner. */
export async function runJobNow(
  call: ServiceCall,
  jobId: string,
  deps: TaskDeps = defaultDeps
): Promise<TaskView> {
  assertAnyPermission(call.actor, "job", JOB_CREATE_ACTIONS, "You do not have permission to run jobs");
  const definition = await deps.store.loadDefinition(jobId);
  if (!definition) throw appError("NOT_FOUND", { message: "Job not found" });
  assertOwnerOrAdmin(call.actor, definition.created_by, "job");
  return launch(call, definition, "job.runNow", deps);
}

export interface ExportRequest {
  kind: "report" | "export";
  targetId: string;
  format: "csv" | "xlsx" | "pdf";
}

/** `report.export` and `query.export`: render a target to a file, as the caller. */
export async function startExport(
  call: ServiceCall,
  request: ExportRequest,
  deps: TaskDeps = defaultDeps
): Promise<TaskView> {
  assertAnyPermission(call.actor, "job", JOB_CREATE_ACTIONS, "You do not have permission to run jobs");
  assertPermission(call.actor, request.kind === "report" ? "report" : "query", "view");
  const target = await deps.store.loadTarget(request.kind, request.targetId);
  if (!target) throw appError("NOT_FOUND", { message: `No ${request.kind === "report" ? "report" : "saved query"} with that id` });

  // `createJob` asks `decideQueryRun` as the caller, and writes the definition and its audit row.
  const { id } = await createJob(call, {
    name: `${request.kind === "report" ? "Report export" : "Query export"}: ${target.name}`.slice(0, 255),
    job_type: request.kind,
    target_id: request.targetId,
    schedule_cron: null,
    parameters: { format: request.format },
    notification_config: null,
    // One-off: nothing schedules it, and the Jobs page shows it as inactive.
    is_active: false,
  });
  const definition = await deps.store.loadDefinition(id);
  if (!definition) throw appError("NOT_FOUND", { message: "Job not found" });
  return launch(
    call,
    definition,
    request.kind === "report" ? "report.export" : "query.export",
    deps
  );
}

/**
 * A task by its handle, to the caller who started it or an administrator. A handle that does not
 * exist and one that belongs to someone else are answered alike.
 */
export async function getTask(
  call: ServiceCall,
  taskId: string,
  deps: TaskDeps = defaultDeps
): Promise<TaskView> {
  const row = await deps.store.load(taskId);
  const owner = row === null ? null : ownerOf(row);
  if (row === null || owner === null || (owner !== call.actor.id && !isAdminUser(call.actor))) {
    throw appError("NOT_FOUND", { message: "No such task" });
  }
  return toTaskView(row, deps.now());
}
