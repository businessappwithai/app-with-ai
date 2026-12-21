/**
 * The review queue: items an agent would not act on alone.
 *
 * A person who owns the agent (or an administrator) sees the message beside what was extracted,
 * may correct the values, and approves or rejects. Approval runs the capability as the agent
 * account with the reviewer recorded as `onBehalfOf`; the same schema, caller values and service
 * checks apply, so a reviewer cannot make an item do more than the agent may. An item is claimed
 * by one conditional UPDATE, so two reviewers (or a double click) act once.
 */

import type { SessionUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db/config";
import { appError, AppError } from "@/lib/errors/app-error";
import { databaseIdempotencyStore, payloadHash } from "@/lib/mcp/idempotency";
import { isAdminUser } from "@/lib/permissions/resource-guard";
import { dispatch } from "../dispatch";
import { loadDefinition, toPipelineDefinition } from "./definitions";
import { mergeInput } from "./extract";
import { collaboratorsFor } from "./run";

export interface ReviewItem {
  id: string;
  definitionId: string;
  agent: string;
  capability: string;
  sender: string | null;
  subject: string | null;
  sourceText: string;
  extracted: Record<string, unknown>;
  fixed: Record<string, unknown>;
  provenance: Record<string, { quote: string | null; start: number | null; end: number | null; pointer: string | null; confidence: number }>;
  verdicts: unknown;
  confidence: number | null;
  reason: string | null;
  createdAt: string;
}

function parse<T>(text: string | null, fallback: T): T {
  if (text === null) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

function mayReview(user: SessionUser, ownerId: string): boolean {
  return user.kind !== "agent" && (isAdminUser(user) || user.id === ownerId);
}

export async function listReviewItems(user: SessionUser, limit = 50): Promise<ReviewItem[]> {
  if (user.kind === "agent") return [];
  let query = getDb()
    .selectFrom("agent_run_items as i")
    .innerJoin("agent_definitions as d", "d.id", "i.definition_id")
    .select([
      "i.id", "i.definition_id", "d.name as agent", "d.target_capability", "d.fixed_input", "d.owner_id",
      "i.sender", "i.subject", "i.source_text", "i.extracted_json", "i.provenance_json",
      "i.verdicts_json", "i.confidence", "i.reason", "i.created_at",
    ])
    .where("i.status", "=", "pending_review")
    .orderBy("i.created_at")
    .limit(Math.min(Math.max(limit, 1), 100));
  if (!isAdminUser(user)) query = query.where("d.owner_id", "=", user.id);
  const rows = await query.execute();
  return rows.map((row) => ({
    id: row.id,
    definitionId: row.definition_id,
    agent: row.agent,
    capability: row.target_capability,
    sender: row.sender,
    subject: row.subject,
    sourceText: row.source_text,
    extracted: parse(row.extracted_json, {}),
    fixed: parse(row.fixed_input, {}),
    provenance: parse(row.provenance_json, {}),
    verdicts: parse(row.verdicts_json, null),
    confidence: row.confidence === null ? null : Number(row.confidence),
    reason: row.reason,
    createdAt: row.created_at,
  }));
}

async function claim(itemId: string, user: SessionUser, to: "approved" | "rejected", reason: string | null) {
  const db = getDb();
  const item = await db
    .selectFrom("agent_run_items as i")
    .innerJoin("agent_definitions as d", "d.id", "i.definition_id")
    .select(["i.id", "i.status", "i.extracted_json", "i.idempotency_key", "d.owner_id", "d.id as definition_id"])
    .where("i.id", "=", itemId)
    .executeTakeFirst();
  // Not yours and not there read the same, so a stranger learns nothing about which exist.
  if (!item || !mayReview(user, item.owner_id)) throw appError("NOT_FOUND", { message: "Item not found" });
  if (item.status !== "pending_review") {
    throw appError("CONFLICT", { message: "This item has already been reviewed" });
  }
  const claimed = await db
    .updateTable("agent_run_items")
    .set({ status: to, reviewed_by: user.id, reviewed_at: new Date().toISOString(), ...(reason !== null && { reason }) })
    .where("id", "=", itemId)
    .where("status", "=", "pending_review")
    .returning("id")
    .executeTakeFirst();
  if (!claimed) throw appError("CONFLICT", { message: "This item has already been reviewed" });
  return item;
}

export async function rejectItem(itemId: string, user: SessionUser, reason: string | null): Promise<void> {
  await claim(itemId, user, "rejected", reason?.slice(0, 500) ?? "Rejected by a reviewer.");
}

export async function approveItem(
  itemId: string,
  user: SessionUser,
  edits: Record<string, unknown> | undefined
): Promise<{ result: unknown }> {
  const item = await claim(itemId, user, "approved", null);
  const db = getDb();
  const definitionRow = await loadDefinition({ id: item.definition_id });
  const restore = async (reason: string) => {
    await db
      .updateTable("agent_run_items")
      .set({ status: "pending_review", reviewed_by: null, reviewed_at: null, reason })
      .where("id", "=", itemId)
      .execute();
  };
  if (!definitionRow) {
    await restore("The agent no longer exists.");
    throw appError("NOT_FOUND", { message: "The agent no longer exists" });
  }
  const definition = toPipelineDefinition(definitionRow);
  const values = edits ?? parse<Record<string, unknown>>(item.extracted_json, {});
  const input = mergeInput(values, definition.fixedInput);
  const key = item.idempotency_key;

  try {
    const { agent } = await collaboratorsFor(definition);
    const claimResult = await databaseIdempotencyStore.claim({
      actor: agent.id,
      key,
      capability: definition.targetCapability,
      hash: payloadHash(definition.targetCapability, input),
    });
    if (claimResult.kind === "in_progress" || claimResult.kind === "reused") {
      throw appError("CONFLICT", { message: "This item is already being carried out" });
    }
    let result: unknown;
    if (claimResult.kind === "replay") {
      result = claimResult.result;
    } else {
      try {
        const outcome = await dispatch(
          definition.targetCapability,
          input,
          { actor: agent, surface: "ingest", onBehalfOf: user.id, idempotencyKey: key },
          { confirmed: true }
        );
        result = outcome.status === "completed" ? outcome.result : null;
        await databaseIdempotencyStore.complete(agent.id, key, result);
      } catch (error) {
        await databaseIdempotencyStore.release(agent.id, key);
        throw error;
      }
    }
    await db
      .updateTable("agent_run_items")
      .set({
        status: "approved",
        decision: "review",
        extracted_json: JSON.stringify(values),
        result_json: JSON.stringify(result ?? null),
        reason: null,
      })
      .where("id", "=", itemId)
      .execute();
    return { result };
  } catch (error) {
    await restore(error instanceof AppError ? error.message : "The request could not be carried out.");
    throw error;
  }
}
