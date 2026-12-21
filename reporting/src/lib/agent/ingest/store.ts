/** The pipeline's storage: items, runs and the review notification, in the configuration database. */

import { getDb } from "@/lib/db/config";
import type { ItemRow, ItemStore, PipelineDefinition } from "./pipeline";

function json(value: unknown): string | null {
  return value === null || value === undefined ? null : JSON.stringify(value);
}

export const databaseItemStore: ItemStore = {
  async exists(definitionId, sourceRef) {
    const row = await getDb()
      .selectFrom("agent_run_items")
      .select("id")
      .where("definition_id", "=", definitionId)
      .where("source_ref", "=", sourceRef)
      .executeTakeFirst();
    return row !== undefined;
  },

  async insert(row) {
    const inserted = await getDb()
      .insertInto("agent_run_items")
      .values({
        id: row.id,
        run_id: row.runId,
        definition_id: row.definitionId,
        source_ref: row.sourceRef,
        payload_hash: row.payloadHash,
        sender: row.sender,
        subject: row.subject?.slice(0, 500) ?? null,
        source_text: row.sourceText,
        extracted_json: json(row.extracted),
        provenance_json: json(row.provenance),
        verdicts_json: json(row.verdicts),
        confidence: row.confidence,
        decision: row.decision,
        status: row.status,
        reason: row.reason,
        idempotency_key: row.idempotencyKey,
        result_json: json(row.result),
        reviewed_by: null,
        reviewed_at: null,
        created_at: row.createdAt,
      })
      .onConflict((conflict) => conflict.columns(["definition_id", "source_ref"]).doNothing())
      .returning("id")
      .executeTakeFirst();
    return inserted !== undefined;
  },

  async notifyReview(definition: PipelineDefinition, row: ItemRow) {
    const now = new Date().toISOString();
    await getDb()
      .insertInto("notifications")
      .values({
        id: crypto.randomUUID(),
        user_id: definition.ownerId,
        type: "agent_review",
        title: `Review needed: ${definition.name}`,
        message: row.reason ?? "An item is waiting for review.",
        metadata: JSON.stringify({ itemId: row.id, definitionId: definition.id }),
        is_read: false,
        created_at: now,
        updated_at: now,
      })
      .execute();
  },
};

export interface RunCounts {
  received: number;
  dispatched: number;
  queued: number;
  rejected: number;
  duplicates: number;
}

export async function startRun(
  definitionId: string,
  trigger: "schedule" | "webhook" | "manual"
): Promise<string> {
  const id = crypto.randomUUID();
  await getDb()
    .insertInto("agent_runs")
    .values({
      id,
      definition_id: definitionId,
      trigger,
      status: "running",
      started_at: new Date().toISOString(),
      finished_at: null,
      error: null,
    })
    .execute();
  return id;
}

export async function finishRun(runId: string, counts: RunCounts, error: string | null): Promise<void> {
  await getDb()
    .updateTable("agent_runs")
    .set({
      status: error === null ? "completed" : "failed",
      finished_at: new Date().toISOString(),
      ...counts,
      error,
    })
    .where("id", "=", runId)
    .execute();
}
