/**
 * What a `%%trigger` handler is handed.
 *
 * A handler lives in ./handlers/<Entity>.ts, generated once as a stub that
 * starts the workflow of the same name, and then left alone: what you write
 * there survives regeneration.
 */

import type { Kysely } from "kysely";

export interface ModelTrigger {
  kind: "cron" | "webhook";
  /** The cron expression, or the webhook's name. */
  spec: string;
  handler: string;
  /** The model's entity name. */
  entity: string;
  /** Its table, `bus_<entity>`. */
  table: string;
  /** Unique per trigger. */
  key: string;
}

export interface StartWorkflowOptions {
  /** The workflow to start. Default: the workflow named like the handler. */
  name?: string;
  /** The record it runs on. Default: the payload's `id`, if it has one. */
  recordId?: string;
  /** The values it runs with. Default: that record as stored, else the payload. */
  data?: Record<string, unknown>;
}

export interface TriggerContext {
  trigger: ModelTrigger;
  /** The minute a schedule fired for, or when a webhook arrived. */
  firedAt: Date;
  /** A webhook's JSON body; `{}` for a schedule. */
  payload: Record<string, unknown>;
  /** The application's database. */
  db: Kysely<any>;
  /**
   * Start a workflow, as a rule's trigger-workflow action does. Answers the
   * mutations it applied; a workflow that does not exist is logged and skipped.
   */
  startWorkflow(options?: StartWorkflowOptions): Promise<Record<string, unknown>[]>;
}

export type TriggerHandler = (context: TriggerContext) => Promise<unknown>;
