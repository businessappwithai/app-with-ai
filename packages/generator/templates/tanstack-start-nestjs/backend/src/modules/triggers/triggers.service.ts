/**
 * Runs the model's `%%trigger` directives.
 *
 * A `cron:` trigger runs on its schedule: the scheduler wakes at the top of
 * every minute and asks `cronMatches` (src/common/cron.ts — the reading the
 * checker refuses a schedule with) for each one. A firing is claimed by
 * inserting a sys_trigger_runs row for (trigger, minute) under a unique index,
 * so with several backends running each firing runs once. Set
 * TRIGGERS_ENABLED=false to stop the schedules (webhooks still answer).
 *
 * A `webhook:` trigger runs when TriggersController receives a signed
 * POST /api/hooks/<name>.
 */

import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import type { Kysely } from "kysely";
import { type CronSchedule, cronMatches, parseCron } from "../../common/cron";
import { getLogger } from "../../common/logging/logger.service";
import { KYSELY_CONNECTION } from "../../database/database.constants";
import { WorkflowService } from "../workflow/workflow.service";
import { MODEL_TRIGGERS, TRIGGER_HANDLERS } from "./handlers";
import type { ModelTrigger, StartWorkflowOptions, TriggerContext } from "./trigger.types";

export interface TriggerOutcome {
  trigger: string;
  runId: string | null;
  status: "success" | "failed" | "skipped";
  result?: unknown;
  error?: string;
}

@Injectable()
export class TriggersService implements OnModuleInit, OnModuleDestroy {
  private readonly log = getLogger("workflow");
  private readonly schedules: Array<{ trigger: ModelTrigger; schedule: CronSchedule }> = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    @Inject(KYSELY_CONNECTION) private readonly db: Kysely<any>,
    private readonly workflows: WorkflowService,
  ) {
    for (const trigger of MODEL_TRIGGERS) {
      if (trigger.kind !== "cron") continue;
      const parsed = parseCron(trigger.spec);
      if (parsed.ok) this.schedules.push({ trigger, schedule: parsed.schedule });
    }
  }

  onModuleInit(): void {
    const webhooks = MODEL_TRIGGERS.filter((t) => t.kind === "webhook").length;
    if (process.env.TRIGGERS_ENABLED === "false" || !this.schedules.length) {
      this.log.event("workflow.schedule.started", { schedules: 0, webhooks });
      return;
    }
    this.log.event("workflow.schedule.started", { schedules: this.schedules.length, webhooks });
    this.scheduleNextTick();
  }

  onModuleDestroy(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  /** Wake at the start of the next minute, then every minute after it. */
  private scheduleNextTick(): void {
    const now = Date.now();
    const delay = 60_000 - (now % 60_000) + 50;
    this.timer = setTimeout(() => {
      void this.tick(new Date()).finally(() => this.scheduleNextTick());
    }, delay);
    this.timer.unref?.();
  }

  /** Run every schedule that fires in the minute `at` falls in. */
  async tick(at: Date): Promise<TriggerOutcome[]> {
    const minute = new Date(Math.floor(at.getTime() / 60_000) * 60_000);
    const due = this.schedules.filter(({ schedule }) => cronMatches(schedule, minute));
    const outcomes: TriggerOutcome[] = [];
    for (const { trigger } of due) {
      outcomes.push(await this.run(trigger, minute, {}));
    }
    return outcomes;
  }

  /** The webhook trigger named `name`, if the model declares one. */
  webhook(name: string): ModelTrigger | undefined {
    return MODEL_TRIGGERS.find((t) => t.kind === "webhook" && t.spec === name);
  }

  /** Run one trigger's handler and record the run. */
  async run(
    trigger: ModelTrigger,
    firedAt: Date,
    payload: Record<string, unknown>,
  ): Promise<TriggerOutcome> {
    const runId = await this.claim(trigger, firedAt);
    if (runId === undefined) return { trigger: trigger.key, runId: null, status: "skipped" };

    const handler = TRIGGER_HANDLERS[trigger.key];
    const started = Date.now();
    try {
      if (!handler) throw new Error(`No handler "${trigger.handler}" for ${trigger.key}`);
      const result = await handler(this.context(trigger, firedAt, payload));
      await this.finish(runId, "success", null, Date.now() - started);
      this.log.event("workflow.schedule.fired", {
        trigger: trigger.key,
        handler: trigger.handler,
        entity: trigger.entity,
        durationMs: Date.now() - started,
      });
      return { trigger: trigger.key, runId, status: "success", result };
    } catch (err: any) {
      const message = String(err?.message ?? err);
      await this.finish(runId, "failed", message, Date.now() - started);
      this.log.event("workflow.schedule.failed", {
        trigger: trigger.key,
        handler: trigger.handler,
        entity: trigger.entity,
        err,
      });
      return { trigger: trigger.key, runId, status: "failed", error: message };
    }
  }

  private context(
    trigger: ModelTrigger,
    firedAt: Date,
    payload: Record<string, unknown>,
  ): TriggerContext {
    return {
      trigger,
      firedAt,
      payload,
      db: this.db,
      startWorkflow: (options: StartWorkflowOptions = {}) =>
        this.startWorkflow(trigger, payload, options),
    };
  }

  private async startWorkflow(
    trigger: ModelTrigger,
    payload: Record<string, unknown>,
    options: StartWorkflowOptions,
  ): Promise<Record<string, unknown>[]> {
    const recordId =
      options.recordId ?? (typeof payload.id === "string" ? payload.id : undefined);
    let data = options.data;
    if (!data && recordId) {
      data = await this.db
        .selectFrom(trigger.table)
        .selectAll()
        .where("id", "=", recordId)
        .executeTakeFirst()
        .catch(() => undefined);
    }
    return this.workflows.triggerByWorkflowName(
      options.name ?? trigger.handler,
      trigger.table,
      recordId ?? "",
      "update",
      data ?? payload,
    );
  }

  /** A run row, or undefined when another backend already claimed this firing. */
  private async claim(trigger: ModelTrigger, firedAt: Date): Promise<string | null | undefined> {
    try {
      const row = await this.db
        .insertInto("sys_trigger_runs")
        .values({
          trigger_key: trigger.key,
          kind: trigger.kind,
          handler: trigger.handler,
          entity_name: trigger.table,
          fired_for: firedAt,
        })
        .onConflict((oc: any) =>
          oc.columns(["trigger_key", "fired_for"]).where("kind", "=", "cron").doNothing(),
        )
        .returning("id")
        .executeTakeFirst();
      return row ? (row.id as string) : undefined;
    } catch {
      // No sys_trigger_runs (an older database): run without a record.
      return null;
    }
  }

  private async finish(
    runId: string | null,
    status: "success" | "failed",
    error: string | null,
    durationMs: number,
  ): Promise<void> {
    if (!runId) return;
    await this.db
      .updateTable("sys_trigger_runs")
      .set({ status, error, duration_ms: durationMs, completed_at: new Date() })
      .where("id", "=", runId)
      .execute()
      .catch(() => undefined);
  }

  /** The latest runs, newest first. */
  async recentRuns(limit = 50): Promise<unknown[]> {
    return this.db
      .selectFrom("sys_trigger_runs")
      .selectAll()
      .orderBy("created_at", "desc")
      .limit(Math.min(Math.max(limit, 1), 500))
      .execute();
  }
}
