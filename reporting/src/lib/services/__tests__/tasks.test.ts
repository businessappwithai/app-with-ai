import { beforeEach, describe, expect, test } from "bun:test";
import { administrator, analyst, viewer } from "@/lib/agent/__tests__/roles";
import type { SessionUser } from "@/lib/auth/session";
import { AppError, ServerFunctionError } from "@/lib/errors/app-error";
import type { JobTarget } from "@/lib/jobs/job-input";
import type { JobResult } from "@/lib/jobs/types";
import {
  getTask,
  MAX_ACTIVE_TASKS,
  QUEUED_STALE_MS,
  RUNNING_STALE_MS,
  runJobNow,
  toTaskView,
  type TaskDefinition,
  type TaskDeps,
  type TaskRow,
  type TaskStore,
} from "../tasks";

/**
 * The service against an in-memory `TaskStore`. The store is the only thing replaced: the
 * lifecycle, the permission checks and the status rules are the real ones. The database half
 * (the SQL of `databaseStore`) and the workers are exercised live, where the rows are real.
 */
class MemoryStore implements TaskStore {
  rows = new Map<string, TaskRow>();
  definitions = new Map<string, TaskDefinition>();
  targets = new Map<string, JobTarget>();
  async loadDefinition(id: string) {
    return this.definitions.get(id) ?? null;
  }
  async loadTarget(_type: string, targetId: string) {
    return this.targets.get(targetId) ?? null;
  }
  async countActive(ownerId: string, since: Date) {
    return [...this.rows.values()].filter(
      (row) =>
        (row.status === "queued" || row.status === "running") &&
        Date.parse(row.created_at ?? "") >= since.getTime() &&
        (row.execution_metadata ?? "").includes(`"owner":"${ownerId}"`)
    ).length;
  }
  async insert(row: { id: string; jobId: string; createdAt: string; metadata: Record<string, unknown> }) {
    this.rows.set(row.id, {
      id: row.id,
      job_definition_id: row.jobId,
      status: "queued",
      started_at: null,
      completed_at: null,
      result_location: null,
      error_message: null,
      execution_metadata: JSON.stringify(row.metadata),
      created_at: row.createdAt,
    });
  }
  async markRunning(id: string, startedAt: string) {
    const row = this.rows.get(id);
    if (row?.status === "queued") Object.assign(row, { status: "running", started_at: startedAt });
  }
  async finish(
    id: string,
    outcome: { status: "completed" | "failed"; result?: JobResult; error?: string },
    metadata: Record<string, unknown>
  ) {
    const row = this.rows.get(id);
    if (!row) return;
    Object.assign(row, {
      status: outcome.status,
      completed_at: "2026-12-21T10:00:05.000Z",
      result_location: outcome.result?.outputLocation ?? null,
      error_message: outcome.error ?? null,
      execution_metadata: JSON.stringify({
        ...metadata,
        rowCount: outcome.result?.rowCount ?? null,
        duration: outcome.result?.duration ?? null,
      }),
    });
  }
  async load(id: string) {
    return this.rows.get(id) ?? null;
  }
}

let clock = new Date("2026-12-21T10:00:00.000Z");
let store: MemoryStore;
let pending: Array<() => Promise<void>>;
let refusals: string[];
let runs: Array<{ type: string; targetId: string; userId: string; format: string }>;
let outcome: JobResult | Error;
let audited: Array<{ action: string; resourceId: string; details?: Record<string, unknown> }>;

function deps(): TaskDeps {
  return {
    store,
    refuse: async () => refusals.shift() ?? null,
    audit: async (_call, record) => {
      audited.push(record);
    },
    run: async (type, targetId, userId, format) => {
      runs.push({ type, targetId, userId, format });
      if (outcome instanceof Error) throw outcome;
      return outcome;
    },
    schedule: (work) => {
      pending.push(work);
    },
    now: () => clock,
  };
}

const call = (actor: SessionUser) => ({ actor });
const ownerId = analyst.id;

beforeEach(() => {
  clock = new Date("2026-12-21T10:00:00.000Z");
  store = new MemoryStore();
  pending = [];
  refusals = [];
  runs = [];
  audited = [];
  outcome = { success: true, outputLocation: "/out/report.csv", rowCount: 42, duration: 1500 };
  store.definitions.set("job-1", {
    id: "job-1",
    job_type: "report",
    target_id: "report-1",
    parameters: JSON.stringify({ format: "xlsx" }),
    created_by: ownerId,
  });
  store.targets.set("report-1", { name: "Pipeline", sql_content: "SELECT 1", data_source_id: "ds-1" });
});

async function refusal(promise: Promise<unknown>): Promise<AppError | ServerFunctionError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ServerFunctionError) return error;
    throw error;
  }
  throw new Error("expected a refusal");
}

describe("starting a task", () => {
  test("it answers at once with a queued handle, and the work has not run yet", async () => {
    const task = await runJobNow(call(analyst), "job-1", deps());
    expect(task.status).toBe("queued");
    expect(task.capability).toBe("job.runNow");
    expect(task.jobId).toBe("job-1");
    expect(store.rows.get(task.taskId)?.status).toBe("queued");
    expect(audited).toEqual([
      expect.objectContaining({ action: "execute", resourceId: "job-1", details: expect.objectContaining({ task: task.taskId }) }),
    ]);
    expect(pending).toHaveLength(1);
    expect(runs).toEqual([]);
  });

  test("the work runs once, as the job's owner and in the job's format, and completes", async () => {
    const task = await runJobNow(call(analyst), "job-1", deps());
    await pending[0]?.();
    expect(runs).toEqual([
      { type: "report", targetId: "report-1", userId: ownerId, format: "xlsx" },
    ]);
    const done = await getTask(call(analyst), task.taskId, deps());
    expect(done.status).toBe("completed");
    expect(done.rowCount).toBe(42);
    expect(done.durationMs).toBe(1500);
    expect(done.hasResult).toBe(true);
    expect(done.resultPath).toBe(`/api/jobs/${task.taskId}/result`);
  });

  test("asking about a task never runs it, however often it is asked", async () => {
    const task = await runJobNow(call(analyst), "job-1", deps());
    for (let index = 0; index < 5; index += 1) await getTask(call(analyst), task.taskId, deps());
    expect(pending).toHaveLength(1);
    expect(runs).toEqual([]);
    await pending[0]?.();
    for (let index = 0; index < 5; index += 1) await getTask(call(analyst), task.taskId, deps());
    expect(runs).toHaveLength(1);
  });

  test("a worker that reports failure, and one that throws, both end failed with the reason", async () => {
    outcome = { success: false, duration: 10, error: "No rows to export" };
    const first = await runJobNow(call(analyst), "job-1", deps());
    await pending[0]?.();
    const failed = await getTask(call(analyst), first.taskId, deps());
    expect(failed.status).toBe("failed");
    expect(failed.statusMessage).toBe("No rows to export");
    expect(failed.hasResult).toBe(false);

    outcome = new Error("disk full");
    const second = await runJobNow(call(analyst), "job-1", deps());
    await pending[1]?.();
    const thrown = await getTask(call(analyst), second.taskId, deps());
    expect(thrown.status).toBe("failed");
    expect(thrown.statusMessage).toBe("disk full");
  });

  test("a refusal is the answer to the call: no row, no work", async () => {
    refusals.push("You may not read bus_account");
    const error = await refusal(runJobNow(call(analyst), "job-1", deps()));
    expect(error.statusCode).toBe(403);
    expect(error.message).toContain("bus_account");
    expect(store.rows.size).toBe(0);
    expect(pending).toHaveLength(0);
  });

  test("only report and export jobs can be run", async () => {
    store.definitions.set("job-2", {
      id: "job-2",
      job_type: "monitoring:evaluate",
      target_id: "rule-1",
      parameters: null,
      created_by: ownerId,
    });
    const error = await refusal(runJobNow(call(analyst), "job-2", deps()));
    expect(error.code).toBe("INVALID_ACTION");
    expect(store.rows.size).toBe(0);
  });

  test("a job or target that is gone is not found", async () => {
    expect((await refusal(runJobNow(call(analyst), "nope", deps()))).statusCode).toBe(404);
    store.targets.clear();
    expect((await refusal(runJobNow(call(analyst), "job-1", deps()))).statusCode).toBe(404);
  });

  test("a caller may have only so many tasks waiting or running", async () => {
    for (let index = 0; index < MAX_ACTIVE_TASKS; index += 1) {
      await runJobNow(call(analyst), "job-1", deps());
    }
    const error = await refusal(runJobNow(call(analyst), "job-1", deps()));
    expect(error.code).toBe("RATE_LIMITED");
    expect(store.rows.size).toBe(MAX_ACTIVE_TASKS);
    // Finishing one makes room.
    await pending[0]?.();
    await runJobNow(call(analyst), "job-1", deps());
    expect(store.rows.size).toBe(MAX_ACTIVE_TASKS + 1);
  });
});

describe("who may start one", () => {
  test("a caller with no job permission is refused", async () => {
    const error = await refusal(runJobNow(call(viewer), "job-1", deps()));
    expect(error.statusCode).toBe(403);
    expect(store.rows.size).toBe(0);
  });

  test("a job that is not the caller's is refused, an administrator's call is not", async () => {
    const other: SessionUser = { ...analyst, id: "analyst-2" };
    expect((await refusal(runJobNow(call(other), "job-1", deps()))).statusCode).toBe(403);
    const task = await runJobNow(call(administrator), "job-1", deps());
    expect(task.status).toBe("queued");
  });
});

describe("asking about a task", () => {
  test("only the caller who started it, or an administrator, can", async () => {
    const task = await runJobNow(call(analyst), "job-1", deps());
    const stranger: SessionUser = { ...analyst, id: "analyst-2" };
    const strangerError = await refusal(getTask(call(stranger), task.taskId, deps()));
    const missingError = await refusal(getTask(call(stranger), "no-such-task", deps()));
    expect(strangerError.statusCode).toBe(404);
    expect(strangerError.message).toBe(missingError.message);
    expect((await getTask(call(administrator), task.taskId, deps())).taskId).toBe(task.taskId);
  });

  test("an execution that no task started is not a task", async () => {
    store.rows.set("scheduled-1", {
      id: "scheduled-1",
      job_definition_id: "job-1",
      status: "completed",
      started_at: clock.toISOString(),
      completed_at: clock.toISOString(),
      result_location: "/out/x.csv",
      error_message: null,
      execution_metadata: JSON.stringify({ trigger: "schedule" }),
      created_at: clock.toISOString(),
    });
    expect((await refusal(getTask(call(administrator), "scheduled-1", deps()))).statusCode).toBe(404);
  });
});

describe("what a row looks like to the caller", () => {
  const row = (over: Partial<TaskRow>): TaskRow => ({
    id: "t1",
    job_definition_id: "job-1",
    status: "queued",
    started_at: null,
    completed_at: null,
    result_location: null,
    error_message: null,
    execution_metadata: JSON.stringify({ capability: "report.export", owner: "x" }),
    created_at: "2026-12-21T10:00:00.000Z",
    ...over,
  });
  const at = (ms: number) => new Date(Date.parse("2026-12-21T10:00:00.000Z") + ms);

  test("a task that has waited too long was lost with its process, and is reported failed", () => {
    expect(toTaskView(row({}), at(QUEUED_STALE_MS - 1)).status).toBe("queued");
    const lostQueued = toTaskView(row({}), at(QUEUED_STALE_MS + 1));
    expect(lostQueued.status).toBe("failed");
    expect(lostQueued.statusMessage).toContain("interrupted");

    const running = row({ status: "running", started_at: "2026-12-21T10:00:00.000Z" });
    expect(toTaskView(running, at(RUNNING_STALE_MS - 1)).status).toBe("running");
    expect(toTaskView(running, at(RUNNING_STALE_MS + 1)).status).toBe("failed");
  });

  test("a finished task is never made stale by time", () => {
    const done = row({
      status: "completed",
      started_at: "2026-12-21T10:00:00.000Z",
      result_location: "/out/x.csv",
    });
    expect(toTaskView(done, at(7 * 24 * 3600 * 1000)).status).toBe("completed");
  });

  test("a completed task with no file has no result path", () => {
    const view = toTaskView(row({ status: "completed", started_at: "2026-12-21T10:00:00.000Z" }), at(1000));
    expect(view.hasResult).toBe(false);
    expect(view.resultPath).toBeNull();
  });

  test("a server path is never part of the view", () => {
    const view = toTaskView(
      row({ status: "completed", started_at: "2026-12-21T10:00:00.000Z", result_location: "/srv/out/secret.csv" }),
      at(1000)
    );
    expect(JSON.stringify(view)).not.toContain("/srv/out");
  });
});
