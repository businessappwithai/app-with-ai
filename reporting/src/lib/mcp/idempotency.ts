/**
 * Idempotency for writes made through an agent surface.
 *
 * An agent that times out retries; without a key the retry creates a second report. With one,
 * the first attempt claims `(caller, key)` in a single INSERT (the pattern `job_executions`
 * uses to run a scheduled job once) and stores its result, and a retry gets that result back.
 *
 *   - the same key and the same request: the stored result, flagged as a replay;
 *   - the same key and a different request: refused, because the key no longer means one thing;
 *   - the same key while the first attempt is still running: refused, to be retried shortly.
 *
 * Only completed results are kept. A call that was refused or failed releases its key, so the
 * agent can correct the request and send it again under the same key.
 */

import { createHash } from "node:crypto";
import { getDb } from "@/lib/db/config";

/** Rows older than this are dropped and their keys may be used again. */
export const IDEMPOTENCY_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const KEY_PATTERN = /^[\x21-\x7e]{1,255}$/;

export function isValidIdempotencyKey(key: unknown): key is string {
  return typeof key === "string" && KEY_PATTERN.test(key);
}

/** JSON with object keys in sorted order, so two spellings of one request hash alike. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const record = value as Record<string, unknown>;
  const members = Object.keys(record)
    .sort()
    .filter((key) => record[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`);
  return `{${members.join(",")}}`;
}

export function payloadHash(capability: string, input: unknown): string {
  return createHash("sha256").update(`${capability}\n${stableStringify(input)}`).digest("hex");
}

export type ClaimOutcome =
  | { kind: "claimed" }
  | { kind: "replay"; result: unknown }
  | { kind: "reused" }
  | { kind: "in_progress" };

export interface IdempotencyRequest {
  actor: string;
  key: string;
  capability: string;
  hash: string;
}

export interface IdempotencyStore {
  claim(request: IdempotencyRequest, now?: number): Promise<ClaimOutcome>;
  complete(actor: string, key: string, result: unknown): Promise<void>;
  release(actor: string, key: string): Promise<void>;
}

export const databaseIdempotencyStore: IdempotencyStore = {
  async claim(request, now = Date.now()) {
    const db = getDb();
    await db
      .deleteFrom("agent_idempotency")
      .where("created_at", "<", now - IDEMPOTENCY_TTL_MS)
      .execute();
    const inserted = await db
      .insertInto("agent_idempotency")
      .values({
        actor_id: request.actor,
        idem_key: request.key,
        capability: request.capability,
        payload_hash: request.hash,
        result_json: null,
        created_at: now,
      })
      .onConflict((conflict) => conflict.columns(["actor_id", "idem_key"]).doNothing())
      .returning("idem_key")
      .executeTakeFirst();
    if (inserted !== undefined) return { kind: "claimed" };

    const existing = await db
      .selectFrom("agent_idempotency")
      .select(["capability", "payload_hash", "result_json"])
      .where("actor_id", "=", request.actor)
      .where("idem_key", "=", request.key)
      .executeTakeFirst();
    // Deleted between the insert and the read: the key is free again.
    if (!existing) return this.claim(request, now);
    if (existing.capability !== request.capability || existing.payload_hash !== request.hash) {
      return { kind: "reused" };
    }
    if (existing.result_json === null) return { kind: "in_progress" };
    return { kind: "replay", result: JSON.parse(existing.result_json) as unknown };
  },

  async complete(actor, key, result) {
    await getDb()
      .updateTable("agent_idempotency")
      .set({ result_json: JSON.stringify(result ?? null) })
      .where("actor_id", "=", actor)
      .where("idem_key", "=", key)
      .execute();
  },

  async release(actor, key) {
    await getDb()
      .deleteFrom("agent_idempotency")
      .where("actor_id", "=", actor)
      .where("idem_key", "=", key)
      .execute();
  },
};
