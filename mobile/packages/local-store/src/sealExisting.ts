import {
  SEALED_PREFIX, protectedColumnAad, type FieldCipher, type LocalAgentStore,
} from "@lap/agent-domain";

export interface SealReport { memory: number; turns: number; cache: number; queue: number }

const BATCH = 200;

/**
 * ADR-0012 — seals rows written before the device had a key. Reads already pass plaintext through,
 * so this is not needed for correctness; it closes the window in which old data sits unprotected.
 *
 * Safe to run on every launch: a sealed row is skipped by the predicate, so a finished database costs
 * one cheap query per table. Each batch is one transaction, so an interrupted run leaves every row
 * either sealed or untouched, never half-written. Runs per tenant-agnostic table, bounded by `limit`
 * rows per call so a first launch with a large history cannot block start-up.
 */
export async function sealExistingRows(
  store: LocalAgentStore, cipher: FieldCipher, limit = 2_000,
): Promise<SealReport> {
  const report: SealReport = { memory: 0, turns: 0, cache: 0, queue: 0 };
  const like = `${SEALED_PREFIX}%`;
  let budget = limit;

  const jsonUnsealed = (col: string): string =>
    `NOT (jsonb_typeof(${col}) = 'string' AND ${col} #>> '{}' LIKE $1)`;

  while (budget > 0) {
    const rows = await store.query<{ id: string; tenant_id: string; value: unknown }>(
      `SELECT id, tenant_id, value FROM agent_memory WHERE ${jsonUnsealed("value")} LIMIT ${Math.min(BATCH, budget)}`, [like]);
    if (rows.length === 0) break;
    await store.transaction(async () => {
      for (const r of rows) {
        const aad = protectedColumnAad("agent_memory", "value", { tenant_id: r.tenant_id }) ?? "";
        const sealed = await cipher.seal(JSON.stringify(r.value ?? null), aad);
        await store.execute("UPDATE agent_memory SET value = $2::jsonb WHERE id = $1", [r.id, JSON.stringify(sealed)]);
      }
    });
    report.memory += rows.length;
    budget -= rows.length;
  }

  while (budget > 0) {
    const rows = await store.query<{ id: string; conversation_id: string; content: string }>(
      `SELECT id, conversation_id, content FROM conversation_turn WHERE content NOT LIKE $1 LIMIT ${Math.min(BATCH, budget)}`, [like]);
    if (rows.length === 0) break;
    await store.transaction(async () => {
      for (const r of rows) {
        const sealed = await cipher.seal(r.content, `conversation_turn.content:${r.conversation_id}`);
        await store.execute("UPDATE conversation_turn SET content = $2 WHERE id = $1", [r.id, sealed]);
      }
    });
    report.turns += rows.length;
    budget -= rows.length;
  }

  while (budget > 0) {
    const rows = await store.query<{ tenant_id: string; key: string; payload: unknown }>(
      `SELECT tenant_id, key, payload FROM local_business_cache WHERE ${jsonUnsealed("payload")} LIMIT ${Math.min(BATCH, budget)}`, [like]);
    if (rows.length === 0) break;
    await store.transaction(async () => {
      for (const r of rows) {
        const aad = protectedColumnAad("local_business_cache", "payload", { tenant_id: r.tenant_id, key: r.key }) ?? "";
        const sealed = await cipher.seal(JSON.stringify(r.payload ?? null), aad);
        await store.execute(
          "UPDATE local_business_cache SET payload = $3::jsonb WHERE tenant_id = $1 AND key = $2",
          [r.tenant_id, r.key, JSON.stringify(sealed)]);
      }
    });
    report.cache += rows.length;
    budget -= rows.length;
  }

  while (budget > 0) {
    const rows = await store.query<{ id: string; tenant_id: string; payload: unknown }>(
      `SELECT id, tenant_id, payload FROM sync_queue WHERE ${jsonUnsealed("payload")} LIMIT ${Math.min(BATCH, budget)}`, [like]);
    if (rows.length === 0) break;
    await store.transaction(async () => {
      for (const r of rows) {
        const sealed = await cipher.seal(JSON.stringify(r.payload ?? null), `sync_queue.payload:${r.tenant_id}`);
        await store.execute("UPDATE sync_queue SET payload = $2::jsonb WHERE id = $1", [r.id, JSON.stringify(sealed)]);
      }
    });
    report.queue += rows.length;
    budget -= rows.length;
  }
  return report;
}
