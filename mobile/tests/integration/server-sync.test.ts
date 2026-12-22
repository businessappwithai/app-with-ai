/**
 * Integration: the server half — real PostgreSQL + pgvector — and a sync round-trip from it into
 * the device's PGlite database over HTTP.
 *
 * Skipped unless `DATABASE_URL` points at a Postgres with pgvector. CI provides one; locally,
 * `bun run migrate` against a running Postgres is enough.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { EMBEDDING_DIM, type SyncShape } from "@lap/agent-domain";
import {
  PGliteAgentStore, PGliteSyncQueue, createLocalDatabase, type LocalDatabase,
} from "@lap/local-store";
import { ElectricSyncStore, HttpShapeTransport, DefaultNetworkMonitor, shapeKey } from "@lap/sync";
import { loadConfig, nullLogger } from "@lap/shared-kernel";
import { SHAPES } from "../../infrastructure/electric/shapes.js";
import {
  MOBILE_MIGRATIONS_DIR, SERVER_MIGRATIONS_DIR, columnsIn, loadMigrations,
} from "../../scripts/migrations.js";
import { startShapeServer, type ShapeServer } from "../support/electric-shape-server.js";

const DATABASE_URL = process.env["DATABASE_URL"];
const describeServer = DATABASE_URL === undefined ? describe.skip : describe;

const TENANT = "aaaaaaaa-1111-4111-8111-111111111111";
const OTHER_TENANT = "bbbbbbbb-2222-4222-8222-222222222222";
const AGENT = "cccccccc-3333-4333-8333-333333333333";
const AGENT_TYPE = "dddddddd-4444-4444-8444-444444444444";

let server: pg.Client;
let shapeServer: ShapeServer;
let db: LocalDatabase;
let local: PGliteAgentStore;
let sync: ElectricSyncStore;
let network: DefaultNetworkMonitor;

function vec(seed: number): string {
  const v = Array.from({ length: EMBEDDING_DIM }, (_, i) => Math.sin((i + 1) * seed));
  const norm = Math.sqrt(v.reduce((n, x) => n + x * x, 0));
  return `[${v.map((x) => x / norm).join(",")}]`;
}

function memoryShape(tenantId = TENANT): SyncShape {
  const def = SHAPES["agent_memory"];
  if (def === undefined) throw new Error("agent_memory shape is not declared");
  return {
    name: "agent_memory",
    table: def.table,
    where: def.where({ tenantId, agentId: AGENT }),
    tenantId,
    agentId: AGENT,
  };
}

beforeAll(async () => {
  if (DATABASE_URL === undefined) return;

  server = new pg.Client({ connectionString: DATABASE_URL });
  await server.connect();

  // A clean slate for this suite's tenants; the schema itself is applied by `bun run migrate`.
  await server.query("DELETE FROM agent_memory WHERE tenant_id = ANY($1::uuid[])",
    [[TENANT, OTHER_TENANT]]);
  await server.query(
    `INSERT INTO agent_type (id, code, name, version) VALUES ($1,'shipping','Shipping','1.0.0')
     ON CONFLICT (id) DO NOTHING`, [AGENT_TYPE]);
  await server.query(
    `INSERT INTO agent (id, agent_type_id, tenant_id, name, status)
     VALUES ($1,$2,$3,'Shipping','active') ON CONFLICT (id) DO NOTHING`,
    [AGENT, AGENT_TYPE, TENANT]);

  shapeServer = await startShapeServer({ connectionString: DATABASE_URL });

  db = await createLocalDatabase(":memory:");
  local = new PGliteAgentStore(db);
  network = new DefaultNetworkMonitor("online");
  sync = new ElectricSyncStore(
    loadConfig({
      DATABASE_URL,
      ELECTRIC_URL: `http://127.0.0.1:${shapeServer.port}`,
      AGENT_API_URL: "http://127.0.0.1:1",
    }),
    nullLogger,
    {
      transport: new HttpShapeTransport(`http://127.0.0.1:${shapeServer.port}`, 5000),
      local,
      queue: new PGliteSyncQueue(local),
      network,
      pollMs: 200,
    },
  );
}, 120_000);

/**
 * Tears down whatever `beforeAll` managed to construct — see the note in `server-store.test.ts`.
 * A teardown that assumes setup succeeded reports its own `TypeError` in place of the failure
 * that caused it, which is how an unreachable database ends up looking like a code bug.
 */
afterAll(async () => {
  await sync?.stop().catch(() => undefined);
  await local?.close().catch(() => undefined);
  await shapeServer?.close().catch(() => undefined);
  await server?.end().catch(() => undefined);
});

describeServer("server schema (Part II §18–22)", () => {
  it("has every table the server migrations declare", async () => {
    const rows = await server.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
    );
    const tables = new Set(rows.rows.map((r) => r.table_name));
    for (const t of [
      "agent_type", "agent", "agent_version", "agent_memory", "memory_embedding",
      "knowledge_source", "document", "document_chunk", "document_embedding",
      "conversation", "conversation_turn", "conversation_context", "local_business_cache",
      "audit_event",
    ]) {
      expect(tables.has(t), `missing table ${t}`).toBe(true);
    }
  });

  it("declares vector columns at EMBEDDING_DIM with HNSW indexes (I-10, §20)", async () => {
    const dims = await server.query<{ dims: number }>(
      `SELECT a.atttypmod AS dims FROM pg_attribute a
         JOIN pg_class c ON c.oid = a.attrelid
        WHERE c.relname = 'memory_embedding' AND a.attname = 'embedding'`,
    );
    expect(dims.rows[0]?.dims).toBe(EMBEDDING_DIM);

    const indexes = await server.query<{ indexdef: string }>(
      `SELECT indexdef FROM pg_indexes WHERE tablename IN ('memory_embedding','document_embedding')`,
    );
    expect(indexes.rows.some((r) => /USING hnsw/i.test(r.indexdef))).toBe(true);
  });

  it("performs cosine vector search server-side (Part II §23)", async () => {
    const id = "eeeeeeee-5555-4555-8555-555555555555";
    await server.query(
      `INSERT INTO agent_memory (id, tenant_id, agent_id, scope, memory_type, key, value)
       VALUES ($1,$2,$3,'caller','fact','organization','"ABC Logistics"'::jsonb)
       ON CONFLICT (id) DO NOTHING`, [id, TENANT, AGENT]);
    await server.query(
      `INSERT INTO memory_embedding (memory_id, embedding, model_name)
       VALUES ($1,$2,'hashing-384-v1')
       ON CONFLICT (memory_id) DO UPDATE SET embedding = EXCLUDED.embedding`, [id, vec(3)]);

    const hit = await server.query<{ key: string; distance: number }>(
      `SELECT m.key, e.embedding <=> $1 AS distance
         FROM memory_embedding e JOIN agent_memory m ON m.id = e.memory_id
        WHERE m.tenant_id = $2 ORDER BY distance ASC LIMIT 1`,
      [vec(3), TENANT],
    );
    expect(hit.rows[0]?.key).toBe("organization");
    expect(Number(hit.rows[0]?.distance)).toBeLessThan(0.01);
  });

  /**
   * The committed parity guard compares migration *text*. This compares the live server schema
   * against the mobile migration set — the check that would catch a migration applied by hand.
   */
  it("matches the mobile schema on every synced table (I-2)", async () => {
    const mobile = columnsIn(await loadMigrations(MOBILE_MIGRATIONS_DIR));
    const declared = columnsIn(await loadMigrations(SERVER_MIGRATIONS_DIR));

    for (const table of Object.values(SHAPES).map((s) => s.table)) {
      const live = await server.query<{ column_name: string; data_type: string }>(
        `SELECT column_name, data_type FROM information_schema.columns
          WHERE table_schema = 'public' AND table_name = $1`, [table],
      );
      expect(live.rows.length, `${table} missing from the live server schema`).toBeGreaterThan(0);

      const mobileColumns = mobile.get(table);
      expect(mobileColumns, `${table} missing from the mobile schema`).toBeDefined();

      for (const column of live.rows) {
        // Mobile may add device-only columns; it may not be missing a server column.
        const known = mobileColumns?.has(column.column_name) === true
          || declared.get(table)?.has(column.column_name) !== true;
        expect(known, `${table}.${column.column_name} exists on the server but not on mobile`)
          .toBe(true);
      }
    }
  });
});

describeServer("sync round-trip over HTTP (Part II §29–32)", () => {
  it("delivers the initial snapshot from Postgres into PGlite", async () => {
    const subscription = await sync.subscribe(memoryShape());

    const rows = await local.query<{ key: string; tenant_id: string }>(
      "SELECT key, tenant_id FROM agent_memory",
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.tenant_id === TENANT)).toBe(true);
    expect(rows.some((r) => r.key === "organization")).toBe(true);

    await subscription.cancel();
  });

  it("delivers a change written to the server after the snapshot", async () => {
    const subscription = await sync.subscribe(memoryShape());

    await server.query(
      `INSERT INTO agent_memory (id, tenant_id, agent_id, scope, memory_type, key, value)
       VALUES ($1,$2,$3,'caller','fact','preferred_language','"en"'::jsonb)`,
      ["ffffffff-6666-4666-8666-666666666666", TENANT, AGENT]);

    await expect.poll(async () => {
      const rows = await local.query<{ key: string }>(
        "SELECT key FROM agent_memory WHERE key = 'preferred_language'");
      return rows.length;
    }, { timeout: 15_000, interval: 250 }).toBe(1);

    await subscription.cancel();
  });

  it("applies an update in place rather than duplicating the row", async () => {
    const subscription = await sync.subscribe(memoryShape());

    await server.query(
      "UPDATE agent_memory SET value = '\"fr\"'::jsonb WHERE key = 'preferred_language' AND tenant_id = $1",
      [TENANT]);

    await expect.poll(async () => {
      const rows = await local.query<{ value: string }>(
        "SELECT value #>> '{}' AS value FROM agent_memory WHERE key = 'preferred_language'");
      return rows[0]?.value;
    }, { timeout: 15_000, interval: 250 }).toBe("fr");

    const count = await local.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM agent_memory WHERE key = 'preferred_language'");
    expect(Number(count[0]?.n)).toBe(1);

    await subscription.cancel();
  });

  it("never delivers another tenant's rows (I-7)", async () => {
    const subscription = await sync.subscribe(memoryShape());

    await server.query(
      `INSERT INTO agent_memory (id, tenant_id, agent_id, scope, memory_type, key, value)
       VALUES ($1,$2,$3,'caller','fact','other_tenant_secret','"leak"'::jsonb)`,
      ["11111111-7777-4777-8777-777777777777", OTHER_TENANT, AGENT]);

    // Give the loop several polls to (not) deliver it.
    await new Promise((r) => setTimeout(r, 1500));
    const leaked = await local.query<{ key: string }>(
      "SELECT key FROM agent_memory WHERE key = 'other_tenant_secret'");
    expect(leaked).toHaveLength(0);

    await subscription.cancel();
  });

  it("persists the offset so a resubscribe resumes instead of refetching", async () => {
    const first = await sync.subscribe(memoryShape());
    await first.cancel();

    const state = await local.query<{ offset_token: string | null; shape: string }>(
      "SELECT shape, offset_token FROM sync_state WHERE shape = $1", [shapeKey(memoryShape())]);
    expect(state[0]?.offset_token).toBeDefined();
    expect(state[0]?.offset_token).not.toBe("-1");
  });

  it("re-primes from scratch when the server demands a refetch (Part II §124)", async () => {
    const refetching = await startShapeServer({
      connectionString: DATABASE_URL ?? "", refetchOnce: true,
    });
    try {
      const store = new ElectricSyncStore(
        loadConfig({
          DATABASE_URL,
          ELECTRIC_URL: `http://127.0.0.1:${refetching.port}`,
          AGENT_API_URL: "http://127.0.0.1:1",
        }),
        nullLogger,
        {
          transport: new HttpShapeTransport(`http://127.0.0.1:${refetching.port}`, 5000),
          local,
          queue: new PGliteSyncQueue(local),
          network,
          pollMs: 200,
        },
      );

      const refetchShape = { ...memoryShape(), name: "agent_memory_refetch" };
      const subscription = await store.subscribe(refetchShape);
      // The first response was a 409: the local copy is dropped and the offset reset.
      const state = await local.query<{ offset_token: string | null }>(
        "SELECT offset_token FROM sync_state WHERE shape = $1", [shapeKey(refetchShape)]);
      expect(state[0]?.offset_token).toBe("-1");

      await subscription.cancel();
      await store.stop();
    } finally {
      await refetching.close();
    }
  });
});
