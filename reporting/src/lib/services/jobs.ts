/**
 * Job definitions — a report or an export that runs unattended, on a schedule or once — and
 * their executions: the one implementation behind `GET`/`POST /api/jobs` and the `job.*`
 * agent capabilities.
 *
 * A job runs as its creator, and the worker asks `decideQueryRun` again every time it fires
 * (`refuseJobQuery`). Asking it here too means nobody can schedule what they could not run now.
 *
 * See `service-call.ts` for why the checks are here rather than in each caller.
 */

import { randomUUID } from "node:crypto";
import type { Selectable } from "kysely";
import { getDb } from "@/lib/db/config";
import type { JobDefinitionsTable, JobExecutionsTable } from "@/lib/db/kysely-db";
import { appError, ServerFunctionError } from "@/lib/errors/app-error";
import { type CreateJobInput, resolveJobTarget } from "@/lib/jobs/job-input";
import { decideQueryRun } from "@/lib/permissions/runnable-query";
import {
  assertAnyPermission,
  assertOwnerOrAdmin,
  assertPermission,
} from "@/lib/permissions/resource-guard";
import { audit, type PageRequest, type ServiceCall } from "./service-call";

export type JobDefinitionRow = Selectable<JobDefinitionsTable>;

/**
 * An execution as a caller sees it. `result_location` is a path on this server's disk and is
 * left out: the file is served by `GET /api/jobs/:executionId/result`, to its owner, from inside
 * the job output directory only.
 */
export type JobExecutionView = Omit<Selectable<JobExecutionsTable>, "result_location"> & {
  has_result: boolean;
};

/** The most executions `listJobExecutions` returns, newest first. */
export const JOB_EXECUTIONS_LIMIT = 50;

export interface JobPage {
  items: JobDefinitionRow[];
  meta: { total: number; page: number; pageSize: number };
}

/**
 * Creating a job is `job:create` — or `job:execute`, which is what the seeded Analyst role holds
 * and what let analysts schedule jobs before this was checked at all.
 */
export const JOB_CREATE_ACTIONS = ["create", "execute"] as const;
const CREATE_REFUSAL = "You do not have permission to create jobs";

export function assertMayCreateJobs(call: ServiceCall): void {
  assertAnyPermission(call.actor, "job", JOB_CREATE_ACTIONS, CREATE_REFUSAL);
}

export async function listJobs(call: ServiceCall, request: PageRequest): Promise<JobPage> {
  assertPermission(call.actor, "job", "view");
  const db = getDb();
  const items = await db
    .selectFrom("job_definitions")
    .selectAll()
    .where("is_deleted", "=", false)
    .orderBy("created_at", "desc")
    // A tie-breaker: rows seeded together share a timestamp, and without one the order of equal
    // rows is not stable between pages, so offset pagination skips some and repeats others.
    .orderBy("id", "desc")
    .limit(request.pageSize)
    .offset(request.page * request.pageSize)
    .execute();
  const totalResult = await db
    .selectFrom("job_definitions")
    .select((eb) => eb.fn.count("id").as("total"))
    .where("is_deleted", "=", false)
    .executeTakeFirst();
  return {
    items,
    meta: { total: Number(totalResult?.total ?? 0), page: request.page, pageSize: request.pageSize },
  };
}

export async function createJob(call: ServiceCall, input: CreateJobInput): Promise<{ id: string }> {
  assertMayCreateJobs(call);
  const { name, job_type, target_id, schedule_cron, parameters, notification_config, is_active } =
    input;

  const target = await resolveJobTarget(job_type, target_id);
  if (!target) throw appError("NOT_FOUND", { message: `No ${job_type} with that target_id` });

  // Nobody can schedule what they could not run.
  const decision = await decideQueryRun(call.actor, target.sql_content, target.data_source_id);
  if (!decision.ok) {
    throw new ServerFunctionError(decision.message, decision.code, decision.status);
  }

  const id = randomUUID();
  const now = new Date().toISOString();
  await getDb()
    .insertInto("job_definitions")
    .values({
      id,
      name,
      job_type,
      target_id,
      schedule_cron: schedule_cron || null,
      parameters: parameters ? JSON.stringify(parameters) : null,
      notification_config: notification_config ? JSON.stringify(notification_config) : null,
      is_active,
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
    resourceType: "job",
    resourceId: id,
    details: { job_type, target_id, schedule_cron: schedule_cron ?? null },
  });
  return { id };
}

/**
 * The executions of one job, newest first — to its owner or an administrator, as the job's
 * result file is.
 */
export async function listJobExecutions(
  call: ServiceCall,
  jobId: string
): Promise<{ items: JobExecutionView[] }> {
  assertPermission(call.actor, "job", "view");
  const db = getDb();
  const job = await db
    .selectFrom("job_definitions")
    .select(["id", "created_by"])
    .where("id", "=", jobId)
    .where("is_deleted", "=", false)
    .executeTakeFirst();
  if (!job) throw appError("NOT_FOUND", { message: "Job not found" });
  assertOwnerOrAdmin(call.actor, job.created_by, "job");

  const rows = await db
    .selectFrom("job_executions")
    .selectAll()
    .where("job_definition_id", "=", jobId)
    .orderBy("created_at", "desc")
    .orderBy("id", "desc")
    .limit(JOB_EXECUTIONS_LIMIT)
    .execute();

  return {
    items: rows.map(({ result_location, ...execution }) => ({
      ...execution,
      has_result: result_location !== null && result_location !== "",
    })),
  };
}
