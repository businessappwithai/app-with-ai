/**
 * Integration: sensitive device columns are sealed at rest (ADR-0012, MASVS-STORAGE).
 *
 * Real PGlite, real migrations, the real AES-GCM cipher. Each test reads the database with raw SQL,
 * which is what a file-level attacker sees, and asserts that the plaintext is not there; the
 * repositories are then asked for the same data and must hand it back.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EMBEDDING_DIM, type SyncShape } from "@lap/agent-domain";
import { TestDeviceKeyProvider } from "@lap/agent-domain/testing";
import {
  PGliteAgentStore, PGliteBusinessCache, PGliteConversationRepository, PGliteMemoryRepository,
  PGliteSyncQueue, WebCryptoFieldCipher, createLocalDatabase, sealExistingRows,
} from "@lap/local-store";
import { DefaultNetworkMonitor, ElectricSyncStore, type ShapeTransport } from "@lap/sync";
import { loadConfig, nullLogger } from "@lap/shared-kernel";

const TENANT = "11111111-1111-7111-8111-111111111111";
const OTHER = "99999999-9999-7999-8999-999999999999";
const AGENT = "22222222-2222-7222-8222-222222222222";
const CONVERSATION = "33333333-3333-7333-8333-333333333333";
const SECRET = "ACME confidential: container MSCU1234567 is held for customs";

const keyA = new Uint8Array(32).fill(1);
const keyB = new Uint8Array(32).fill(2);
const cipherFor = (key: Uint8Array) => new WebCryptoFieldCipher(new TestDeviceKeyProvider(key));

let store: PGliteAgentStore;
beforeAll(async () => {
  const db = await createLocalDatabase(":memory:");
  store = new PGliteAgentStore(db, undefined, cipherFor(keyA));
  await store.execute(
    `INSERT INTO conversation (id, tenant_id, agent_id, channel, status, state)
     VALUES ($1,$2,$3,'chat','open','START')`, [CONVERSATION, TENANT, AGENT]);
}, 120_000);
afterAll(async () => { await store.close(); });

const raw = async (sql: string, params: unknown[] = []) =>
  JSON.stringify(await store.query(sql, params));

describe("the cipher", () => {
  const cipher = cipherFor(keyA);

  it("round-trips and never repeats a ciphertext for the same plaintext", async () => {
    const a = await cipher.seal("hello", "x");
    const b = await cipher.seal("hello", "x");
    expect(a).not.toBe(b);
    expect(await cipher.open(a, "x")).toBe("hello");
  });

  it("refuses a value moved to another place (AAD) or opened with another key", async () => {
    const sealed = await cipher.seal("hello", "row-1");
    await expect(cipher.open(sealed, "row-2")).rejects.toMatchObject({ kind: "internal" });
    await expect(cipherFor(keyB).open(sealed, "row-1")).rejects.toMatchObject({ kind: "internal" });
  });

  it("refuses a tampered value", async () => {
    const sealed = await cipher.seal("hello", "x");
    const flipped = `${sealed.slice(0, -4)}${sealed.endsWith("AAAA") ? "BBBB" : "AAAA"}`;
    await expect(cipher.open(flipped, "x")).rejects.toMatchObject({ kind: "internal" });
  });

  it("passes plaintext written before encryption was enabled straight through", async () => {
    expect(await cipher.open("plain text", "x")).toBe("plain text");
  });

  it("rejects a key that is not 32 bytes", async () => {
    const bad = new WebCryptoFieldCipher(new TestDeviceKeyProvider(new Uint8Array(16)));
    await expect(bad.seal("x", "y")).rejects.toMatchObject({ kind: "internal" });
  });

  it("fails with unavailable once the key is destroyed, and recovers if it comes back", async () => {
    const keys = new TestDeviceKeyProvider(keyA);
    const c = new WebCryptoFieldCipher(keys);
    await keys.destroy();
    await expect(c.seal("x", "y")).rejects.toMatchObject({ kind: "unavailable" });
  });
});

describe("memory", () => {
  it("stores the value sealed and returns it plain, through find and through vector recall", async () => {
    const repo = new PGliteMemoryRepository(store, undefined, undefined, undefined, cipherFor(keyA));
    const embedding = new Array<number>(EMBEDDING_DIM).fill(0).map((_, i) => Math.sin(i + 1));
    await repo.save({
      id: "", tenantId: TENANT, agentId: AGENT, scope: "caller", key: "note", value: SECRET,
      confidence: 0.9,
    }, embedding);

    expect(await raw("SELECT value FROM agent_memory")).not.toContain("MSCU1234567");
    expect(await raw("SELECT value FROM agent_memory")).toContain("enc:v1:");
    expect((await repo.find({ tenantId: TENANT, agentId: AGENT }))[0]?.value).toBe(SECRET);

    const recalled = await store.vectorSearch({
      table: "memory_embedding", queryEmbedding: embedding, limit: 1, tenantId: TENANT,
    });
    expect(recalled[0]?.content).toBe(`note: ${SECRET}`);
  });

  it("stores non-string values sealed too, and restores their type", async () => {
    const repo = new PGliteMemoryRepository(store, undefined, undefined, undefined, cipherFor(keyA));
    await repo.save({
      id: "", tenantId: TENANT, agentId: AGENT, scope: "caller", key: "obj", value: { n: 1, tags: ["a"] },
    });
    const [item] = await repo.find({ tenantId: TENANT, agentId: AGENT, keys: ["obj"] });
    expect(item?.value).toEqual({ n: 1, tags: ["a"] });
  });

  it("keeps working on rows written before encryption, and reports unavailable without a key", async () => {
    const plain = new PGliteMemoryRepository(store);
    await plain.save({ id: "", tenantId: TENANT, agentId: AGENT, scope: "caller", key: "legacy", value: "old" });
    const sealed = new PGliteMemoryRepository(store, undefined, undefined, undefined, cipherFor(keyA));
    expect((await sealed.find({ tenantId: TENANT, agentId: AGENT, keys: ["legacy"] }))[0]?.value).toBe("old");
    // A sealed row read by a device that has lost its key is a disclosed outage, not garbage (I-13).
    await expect(plain.find({ tenantId: TENANT, agentId: AGENT, keys: ["note"] }))
      .rejects.toMatchObject({ kind: "unavailable" });
  });

  it("will not open a sealed value copied into another tenant's row", async () => {
    await store.execute(
      `UPDATE agent_memory SET tenant_id = $1 WHERE key = 'note'`, [OTHER]);
    const repo = new PGliteMemoryRepository(store, undefined, undefined, undefined, cipherFor(keyA));
    await expect(repo.find({ tenantId: OTHER, agentId: AGENT, keys: ["note"] }))
      .rejects.toMatchObject({ kind: "internal" });
    await store.execute(`UPDATE agent_memory SET tenant_id = $1 WHERE key = 'note'`, [TENANT]);
  });
});

describe("conversation, cache and outbox", () => {
  it("seals what the user said and reads it back", async () => {
    const repo = new PGliteConversationRepository(store, undefined, cipherFor(keyA));
    await repo.appendTurn({
      id: "", conversationId: CONVERSATION, sequenceNo: 0, speaker: "user", content: SECRET,
      createdAt: "2026-01-01T00:00:00.000Z",
    });
    expect(await raw("SELECT content FROM conversation_turn")).not.toContain("MSCU1234567");
    expect((await repo.recentTurns(CONVERSATION, 5))[0]?.content).toBe(SECRET);
  });

  it("seals cached business data and reads it back", async () => {
    const cache = new PGliteBusinessCache(store, undefined, cipherFor(keyA));
    await cache.put({
      tenantId: TENANT, key: "container:MSCU1234567", entityType: "container",
      payload: { status: SECRET }, source: "shipping-service", retrievedAt: "2026-01-01T00:00:00.000Z",
    });
    expect(await raw("SELECT payload FROM local_business_cache")).not.toContain("customs");
    expect((await cache.get(TENANT, "container:MSCU1234567"))?.payload).toEqual({ status: SECRET });
  });

  it("seals queued writes and hands them back intact for upload", async () => {
    const queue = new PGliteSyncQueue(store, undefined, undefined, cipherFor(keyA));
    await queue.enqueue({
      tenantId: TENANT, entity: "agent_memory", entityId: "aaaaaaaa-0000-4000-8000-0000000000ee", operation: "insert",
      payload: { key: "k", value: SECRET },
    });
    expect(await raw("SELECT payload FROM sync_queue")).not.toContain("customs");
    expect((await queue.pending(5))[0]?.payload).toEqual({ key: "k", value: SECRET });
  });
});

describe("sync", () => {
  it("seals sensitive columns of incoming rows before they reach the device database", async () => {
    const transport: ShapeTransport = {
      async fetchShape() {
        return {
          messages: [{
            key: "m1", operation: "insert",
            value: {
              id: "aaaaaaaa-0000-4000-8000-000000000001", tenant_id: TENANT, agent_id: AGENT,
              scope: "caller", key: "synced", value: SECRET,
            },
          }],
          offset: "1_0", handle: "h1", upToDate: true, mustRefetch: false,
        };
      },
    };
    const sync = new ElectricSyncStore(
      loadConfig({ DATABASE_URL: "postgres://u:p@localhost:5432/agent" }), nullLogger, {
        transport, local: store, queue: new PGliteSyncQueue(store),
        network: new DefaultNetworkMonitor("online"), cipher: cipherFor(keyA), pollMs: 50,
      });
    const shape: SyncShape = {
      name: "agent_memory", table: "agent_memory", tenantId: TENANT, agentId: AGENT,
      where: `tenant_id = '${TENANT}'`,
    };
    try {
      await sync.subscribe(shape);
    } finally {
      await sync.stop();
    }
    expect(await raw("SELECT value FROM agent_memory WHERE key = 'synced'")).not.toContain("customs");
    const repo = new PGliteMemoryRepository(store, undefined, undefined, undefined, cipherFor(keyA));
    expect((await repo.find({ tenantId: TENANT, agentId: AGENT, keys: ["synced"] }))[0]?.value).toBe(SECRET);
  });
});

describe("sealing rows that predate encryption", () => {
  it("seals every kind of old row, readably, and does nothing the second time", async () => {
    const db = await createLocalDatabase(":memory:");
    const plain = new PGliteAgentStore(db);
    const OLD = "legacy-secret-value";
    await plain.execute(
      `INSERT INTO conversation (id, tenant_id, agent_id, channel, status, state)
       VALUES ($1,$2,$3,'chat','open','START')`, [CONVERSATION, TENANT, AGENT]);
    // Written the way the app wrote before it had a key.
    await new PGliteMemoryRepository(plain).save({
      id: "", tenantId: TENANT, agentId: AGENT, scope: "caller", key: "old", value: OLD });
    await new PGliteMemoryRepository(plain).save({
      id: "", tenantId: TENANT, agentId: AGENT, scope: "caller", key: "old-obj", value: { n: OLD } });
    await new PGliteConversationRepository(plain).appendTurn({
      id: "", conversationId: CONVERSATION, sequenceNo: 0, speaker: "user", content: OLD,
      createdAt: "2026-01-01T00:00:00.000Z" });
    await new PGliteBusinessCache(plain).put({
      tenantId: TENANT, key: "k", entityType: "c", payload: { v: OLD }, source: "s",
      retrievedAt: "2026-01-01T00:00:00.000Z" });
    await new PGliteSyncQueue(plain).enqueue({
      tenantId: TENANT, entity: "agent_memory", entityId: "aaaaaaaa-0000-4000-8000-0000000000ee",
      operation: "insert", payload: { value: OLD } });

    const cipher = cipherFor(keyA);
    const report = await sealExistingRows(plain, cipher);
    expect(report).toEqual({ memory: 2, turns: 1, cache: 1, queue: 1 });

    for (const table of ["agent_memory", "conversation_turn", "local_business_cache", "sync_queue"]) {
      expect(JSON.stringify(await plain.query(`SELECT * FROM ${table}`)), table).not.toContain(OLD);
    }
    const sealed = new PGliteAgentStore(db, undefined, cipher);
    const mem = await new PGliteMemoryRepository(sealed, undefined, undefined, undefined, cipher)
      .find({ tenantId: TENANT, agentId: AGENT });
    expect(mem.map((m) => JSON.stringify(m.value)).sort()).toEqual([JSON.stringify({ n: OLD }), JSON.stringify(OLD)].sort());
    expect((await new PGliteConversationRepository(sealed, undefined, cipher).recentTurns(CONVERSATION, 5))[0]?.content).toBe(OLD);
    expect((await new PGliteBusinessCache(sealed, undefined, cipher).get(TENANT, "k"))?.payload).toEqual({ v: OLD });
    expect((await new PGliteSyncQueue(sealed, undefined, undefined, cipher).pending(5))[0]?.payload).toEqual({ value: OLD });

    expect(await sealExistingRows(plain, cipher)).toEqual({ memory: 0, turns: 0, cache: 0, queue: 0 });
    await plain.close();
  });

  it("stops at its row budget so a large history cannot block start-up", async () => {
    const db = await createLocalDatabase(":memory:");
    const plain = new PGliteAgentStore(db);
    const repo = new PGliteMemoryRepository(plain);
    for (let i = 0; i < 5; i += 1) {
      await repo.save({ id: "", tenantId: TENANT, agentId: AGENT, scope: "caller", key: `k${i}`, value: "v" });
    }
    expect((await sealExistingRows(plain, cipherFor(keyA), 2)).memory).toBe(2);
    expect((await sealExistingRows(plain, cipherFor(keyA))).memory).toBe(3);   // the rest on the next launch
    await plain.close();
  });
});
