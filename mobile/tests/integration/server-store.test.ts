/**
 * Integration: the device→server direction (Part II §125, I-2).
 *
 * A fact the device observes is queued locally, pushed to the Agent API over HTTP, and becomes
 * authoritative in PostgreSQL. Skipped unless `DATABASE_URL` is set.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { AgentApi, PgServerStore } from "@lap/agent-api";
import { DevHeaderAuthenticator } from "@lap/auth";
import { PGliteAgentStore, PGliteSyncQueue, createLocalDatabase, type LocalDatabase } from "@lap/local-store";
import { ElectricSyncStore, HttpSyncPusher, StaticShapeTransport, DefaultNetworkMonitor } from "@lap/sync";
import { loadConfig, nullLogger } from "@lap/shared-kernel";

const DATABASE_URL = process.env["DATABASE_URL"];
const describeServer = DATABASE_URL === undefined ? describe.skip : describe;

const TENANT = "a1a1a1a1-1111-4111-8111-111111111111";
const OTHER_TENANT = "b2b2b2b2-2222-4222-8222-222222222222";
const AGENT = "c3c3c3c3-3333-4333-8333-333333333333";
const AGENT_TYPE = "d4d4d4d4-4444-4444-8444-444444444444";

let client: pg.Client;
let store: PgServerStore;
let api: AgentApi;
let port: number;
let db: LocalDatabase;
let local: PGliteAgentStore;

beforeAll(async () => {
  if (DATABASE_URL === undefined) return;

  client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();
  await client.query("DELETE FROM agent_memory WHERE tenant_id = ANY($1::uuid[])",
    [[TENANT, OTHER_TENANT]]);
  await client.query(
    `INSERT INTO agent_type (id, code, name, version) VALUES ($1,'secretary','Secretary','1.0.0')
     ON CONFLICT (id) DO NOTHING`, [AGENT_TYPE]);
  await client.query(
    `INSERT INTO agent (id, agent_type_id, tenant_id, name, status)
     VALUES ($1,$2,$3,'Secretary','active') ON CONFLICT (id) DO NOTHING`,
    [AGENT, AGENT_TYPE, TENANT]);

  store = new PgServerStore({ connectionString: DATABASE_URL });
  api = new AgentApi({ logger: nullLogger, store, authenticator: new DevHeaderAuthenticator() });
  port = await api.listen(0);

  db = await createLocalDatabase(":memory:");
  local = new PGliteAgentStore(db);
}, 120_000);

/**
 * Tears down whatever `beforeAll` managed to construct.
 *
 * Guarding on `DATABASE_URL` is the wrong guard: when the database is set but unreachable,
 * `beforeAll` fails partway through and every handle below it is undefined. The teardown then
 * throws a `TypeError` that vitest reports *instead of* the connection error, and the run says
 * "cannot read properties of undefined" when what actually happened was ECONNREFUSED.
 */
afterAll(async () => {
  await local?.close().catch(() => undefined);
  await api?.close().catch(() => undefined);
  await client?.end().catch(() => undefined);
});

describeServer("PgServerStore (I-2, I-7)", () => {
  it("stores and reads back a memory item", async () => {
    await store.saveMemory({
      id: "e5e5e5e5-5555-4555-8555-555555555555",
      tenantId: TENANT, agentId: AGENT, scope: "user", subjectType: "user", subjectId: "jt",
      key: "preferred_language", value: "en", confidence: 0.95,
    });

    const found = await store.queryMemory({ tenantId: TENANT, agentId: AGENT });
    expect(found.find((m) => m.key === "preferred_language")?.value).toBe("en");
  });

  it("updates a fact in place rather than duplicating it (I-8)", async () => {
    for (const value of ["en", "fr"]) {
      await store.saveMemory({
        id: "", tenantId: TENANT, agentId: AGENT, scope: "user", subjectType: "user",
        subjectId: "jt", key: "preferred_language", value, confidence: 0.95,
      });
    }
    const rows = await client.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM agent_memory
        WHERE tenant_id = $1 AND key = 'preferred_language'`, [TENANT]);
    expect(Number(rows.rows[0]?.n)).toBe(1);

    const found = await store.queryMemory({ tenantId: TENANT, agentId: AGENT, keys: ["preferred_language"] });
    expect(found[0]?.value).toBe("fr");
  });

  it("never returns another tenant's memory (I-7)", async () => {
    await store.saveMemory({
      id: "", tenantId: OTHER_TENANT, agentId: AGENT, scope: "user", subjectType: "user",
      subjectId: "jt", key: "preferred_language", value: "de", confidence: 0.9,
    });
    const found = await store.queryMemory({ tenantId: TENANT, agentId: AGENT, keys: ["preferred_language"] });
    expect(found.every((m) => m.tenantId === TENANT)).toBe(true);
    expect(found.map((m) => m.value)).not.toContain("de");
  });

  it("refuses an untenanted write (I-7)", async () => {
    await expect(store.saveMemory({
      id: "", tenantId: "", agentId: AGENT, scope: "user", key: "x", value: "y",
    })).rejects.toMatchObject({ kind: "unauthorized", invariant: "I-7" });
  });

  it("refuses a device write to an entity the server does not accept (I-2)", async () => {
    await expect(store.applyDeviceWrite({
      tenantId: TENANT, entity: "conversation_turn", entityId: "x", operation: "insert",
      payload: {},
    })).rejects.toMatchObject({ kind: "validation", invariant: "I-2" });
  });
});

describeServer("outbox push, device to Postgres (Part II §125)", () => {
  it("carries a queued device write into the server's system of record", async () => {
    const queue = new PGliteSyncQueue(local);
    const sync = new ElectricSyncStore(
      loadConfig({
        DATABASE_URL,
        ELECTRIC_URL: "http://127.0.0.1:1",
        AGENT_API_URL: `http://127.0.0.1:${port}`,
      }),
      nullLogger,
      {
        transport: new StaticShapeTransport([]),
        local,
        queue,
        network: new DefaultNetworkMonitor("online"),
        pusher: new HttpSyncPusher(`http://127.0.0.1:${port}`, 5000),
      },
    );

    await queue.enqueue({
      tenantId: TENANT,
      entity: "agent_memory",
      entityId: "f6f6f6f6-6666-4666-8666-666666666666",
      operation: "update",
      payload: {
        // I-8: a user-scoped fact is the verified subject's. The pusher is not given a subject header,
        // so the dev authenticator identifies it as "dev"; naming anyone else would be refused.
        agent_id: AGENT, scope: "user", subject_type: "user", subject_id: "dev",
        key: "organization", value: "ABC Logistics", confidence: 0.9,
        source_type: "caller_statement",
      },
    });

    expect(await queue.size()).toBe(1);
    await sync.flushPendingChanges();

    // The outbox is cleared only because the server accepted the write.
    expect(await queue.size()).toBe(0);

    const rows = await client.query<{ value: string; source_type: string | null }>(
      `SELECT value #>> '{}' AS value, source_type FROM agent_memory
        WHERE tenant_id = $1 AND key = 'organization'`, [TENANT]);
    expect(rows.rows[0]?.value).toBe("ABC Logistics");
    expect(rows.rows[0]?.source_type).toBe("caller_statement");
  });

  it("audits what the device pushed (Part II §104)", async () => {
    const audit = await client.query<{ action: string; outcome: string }>(
      `SELECT action, outcome FROM audit_event WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 1`,
      [TENANT]);
    expect(audit.rows[0]?.action).toBe("sync.push");
    expect(audit.rows[0]?.outcome).toBe("accepted");
  });

  it("keeps the write queued when the server rejects it", async () => {
    const queue = new PGliteSyncQueue(local);
    const sync = new ElectricSyncStore(
      loadConfig({
        DATABASE_URL,
        ELECTRIC_URL: "http://127.0.0.1:1",
        AGENT_API_URL: `http://127.0.0.1:${port}`,
      }),
      nullLogger,
      {
        transport: new StaticShapeTransport([]),
        local,
        queue,
        network: new DefaultNetworkMonitor("online"),
        pusher: new HttpSyncPusher(`http://127.0.0.1:${port}`, 5000),
      },
    );

    await queue.enqueue({
      tenantId: TENANT,
      entity: "conversation_turn",          // the server does not accept device writes here
      entityId: "17171717-7777-4777-8777-777777777777",
      operation: "insert",
      payload: {},
    });

    await sync.flushPendingChanges();
    expect(await queue.size()).toBe(1);     // still pending, not silently dropped
    expect((await queue.pending(1))[0]?.attempts).toBeGreaterThan(0);
  });
});
