/**
 * Integration: a device syncs through the authenticating shape proxy (ADR-0011).
 *
 * The whole chain is real except Electric itself: a device PGlite database, `ElectricSyncStore`,
 * `ProxiedShapeTransport`, the Agent API with real JWT verification, and `ShapeProxy`. Electric is
 * a small HTTP stand-in that runs the proxy-built predicate against a second PGlite database acting
 * as the authoritative server, so predicate semantics are real SQL. It records every request so the
 * test can say exactly what reached it. Runs without DATABASE_URL.
 */
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SyncShape } from "@lap/agent-domain";
import { AgentApi, InMemoryServerStore, ShapeProxy } from "@lap/agent-api";
import { TestIssuer } from "@lap/auth/testing";
import {
  PGliteAgentStore, PGliteSyncQueue, createLocalDatabase,
} from "@lap/local-store";
import { DefaultNetworkMonitor, ElectricSyncStore, ProxiedShapeTransport } from "@lap/sync";
import { loadConfig, nullLogger } from "@lap/shared-kernel";
import { SHAPES } from "@lap/electric-shapes";

const TENANT_A = "aaaaaaaa-1111-4111-8111-111111111111";
const TENANT_B = "bbbbbbbb-2222-4222-8222-222222222222";
const AGENT = "cccccccc-3333-4333-8333-333333333333";
const AGENT_Y = "dddddddd-4444-4444-8444-444444444444";   // a second agent of tenant A
const AGENT_Z = "eeeeeeee-5555-4555-8555-555555555555";   // tenant B's agent

interface Seen { table: string; where: string; offset: string; handle: string | null }

let idp: TestIssuer;
let upstream: Server;
let api: AgentApi;
let apiBase: string;
let authoritative: PGliteAgentStore;
const seen: Seen[] = [];

async function seedServerRows(): Promise<void> {
  for (const [tenant, keys] of [[TENANT_A, ["a-1", "a-2"]], [TENANT_B, ["b-1"]]] as const) {
    for (const key of keys) {
      await authoritative.execute(
        `INSERT INTO local_business_cache (tenant_id, key, entity_type, payload, source, retrieved_at)
         VALUES ($1, $2, 'container', $3::jsonb, 'shipping-service', now())`,
        [tenant, key, JSON.stringify({ owner: tenant })],
      );
    }
  }
}

async function seedAgentMemory(): Promise<void> {
  const rows: [string, string, string, string][] = [
    ["aaaaaaaa-0000-4000-8000-000000000001", TENANT_A, AGENT, "x-fact"],
    ["aaaaaaaa-0000-4000-8000-000000000002", TENANT_A, AGENT_Y, "y-fact"],
    ["aaaaaaaa-0000-4000-8000-000000000003", TENANT_B, AGENT_Z, "z-fact"],
  ];
  for (const [id, tenant, agent, key] of rows) {
    await authoritative.execute(
      `INSERT INTO agent_memory (id, tenant_id, agent_id, scope, key, value)
       VALUES ($1, $2, $3, 'caller', $4, '"v"'::jsonb)`,
      [id, tenant, agent, key],
    );
  }
}

beforeAll(async () => {
  idp = await TestIssuer.create();
  authoritative = new PGliteAgentStore(await createLocalDatabase(":memory:"));
  await seedServerRows();
  await seedAgentMemory();

  // Electric stand-in: snapshot at offset -1, otherwise "up to date". Runs the predicate it is given.
  upstream = createServer((req, res) => {
    void (async () => {
      const q = new URL(req.url ?? "/", "http://x").searchParams;
      const record: Seen = {
        table: q.get("table") ?? "", where: q.get("where") ?? "",
        offset: q.get("offset") ?? "", handle: q.get("handle"),
      };
      seen.push(record);
      if (record.handle !== null && record.handle !== "snap-1") {
        res.writeHead(409, { "electric-handle": "snap-1" }).end();
        return;
      }
      const body: unknown[] = [];
      if (record.offset === "-1") {
        const rows = await authoritative.query<Record<string, unknown>>(
          `SELECT * FROM ${record.table} WHERE ${record.where}`);
        for (const row of rows) {
          body.push({
            key: `${String(row["tenant_id"])}:${String(row["key"])}`, value: row,
            headers: { operation: "insert" },
          });
        }
      }
      body.push({ headers: { control: "up-to-date" } });
      res.writeHead(200, {
        "content-type": "application/json", "electric-handle": "snap-1", "electric-offset": "1_0",
      }).end(JSON.stringify(body));
    })();
  });
  await new Promise<void>((r) => upstream.listen(0, "127.0.0.1", r));
  const address = upstream.address();
  const upstreamUrl = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;

  api = new AgentApi({
    authenticator: idp.authenticator(),
    logger: nullLogger,
    store: new InMemoryServerStore(),
    shapes: new ShapeProxy({ upstreamUrl, handleKey: "h".repeat(40), logger: nullLogger }),
  });
  apiBase = `http://127.0.0.1:${await api.listen(0)}`;
}, 60_000);

afterAll(async () => {
  await api?.close();
  await new Promise<void>((r) => { upstream?.close(() => r()); upstream?.closeAllConnections(); });
});

function businessCacheShape(claimedTenant: string): SyncShape {
  const def = SHAPES["local_business_cache"];
  if (def === undefined) throw new Error("local_business_cache shape is not declared");
  return {
    name: "local_business_cache",
    table: def.table,
    // What a legacy client would have sent to Electric. The proxy must never use it.
    where: def.where({ tenantId: claimedTenant, agentId: AGENT }),
    tenantId: claimedTenant,
  };
}

async function device(token: string | undefined) {
  const local = new PGliteAgentStore(await createLocalDatabase(":memory:"));
  const sync = new ElectricSyncStore(
    loadConfig({
      DATABASE_URL: "postgres://u:p@localhost:5432/agent",
      ELECTRIC_URL: "http://127.0.0.1:1",
      AGENT_API_URL: apiBase,
    }),
    nullLogger,
    {
      transport: new ProxiedShapeTransport(
        apiBase, 5000, fetch, token === undefined ? undefined : async () => token),
      local,
      queue: new PGliteSyncQueue(local),
      network: new DefaultNetworkMonitor("online"),
      pollMs: 100,
    },
  );
  const keys = async () =>
    (await local.query<{ tenant_id: string; key: string }>(
      "SELECT tenant_id, key FROM local_business_cache ORDER BY key"));
  return { sync, keys, local };
}

describe("device sync through the shape proxy (ADR-0011, I-7)", () => {
  it("delivers a tenant its own rows and nothing of another tenant's", async () => {
    const a = await device(await idp.mint({ tenantId: TENANT_A }));
    const b = await device(await idp.mint({ tenantId: TENANT_B }));
    try {
      await a.sync.subscribe(businessCacheShape(TENANT_A));
      await b.sync.subscribe(businessCacheShape(TENANT_B));

      expect((await a.keys()).map((r) => r.key)).toEqual(["a-1", "a-2"]);
      expect((await b.keys()).map((r) => r.key)).toEqual(["b-1"]);
      expect((await a.keys()).every((r) => r.tenant_id === TENANT_A)).toBe(true);
    } finally {
      await a.sync.stop();
      await b.sync.stop();
    }
  });

  it("ignores the tenant a client claims: Electric only ever sees the verified one", async () => {
    seen.length = 0;
    // Tenant A's token, but the client lies and claims tenant B in its shape.
    const liar = await device(await idp.mint({ tenantId: TENANT_A }));
    try {
      await liar.sync.subscribe(businessCacheShape(TENANT_B));
    } finally {
      await liar.sync.stop();
    }

    expect(seen.length).toBeGreaterThan(0);
    for (const request of seen) {
      expect(request.where).toBe(`tenant_id = '${TENANT_A}'`);
      expect(request.where).not.toContain(TENANT_B);
    }
    // A's rows were sent; the device's own cross-tenant guard drops them for the claimed tenant B.
    expect(await liar.keys()).toEqual([]);
  });

  it("asks Electric for the catalogued table and unwraps the handle it signed", async () => {
    seen.length = 0;
    const a = await device(await idp.mint({ tenantId: TENANT_A }));
    try {
      await a.sync.subscribe(businessCacheShape(TENANT_A));
      // The background loop polls with the signed handle it was given; the proxy unwraps it.
      for (let i = 0; i < 50 && !seen.some((s) => s.handle !== null); i += 1) {
        await new Promise((r) => setTimeout(r, 20));
      }
    } finally {
      await a.sync.stop();
    }

    expect(seen[0]?.table).toBe("local_business_cache");
    expect(seen[0]?.handle).toBeNull();
    expect(seen.some((s) => s.handle === "snap-1")).toBe(true);
    expect(seen.every((s) => s.handle === null || !s.handle.includes("."))).toBe(true);
  });

  it("refuses a device with no token and never reaches Electric", async () => {
    seen.length = 0;
    const anonymous = await device(undefined);
    await expect(anonymous.sync.subscribe(businessCacheShape(TENANT_A)))
      .rejects.toMatchObject({ kind: "unauthorized" });
    expect(seen).toHaveLength(0);
    await anonymous.sync.stop();
  });

  it("refuses a forged token and never reaches Electric", async () => {
    seen.length = 0;
    const forger = await device("aaa.bbb.ccc");
    await expect(forger.sync.subscribe(businessCacheShape(TENANT_A)))
      .rejects.toMatchObject({ kind: "unauthorized" });
    expect(seen).toHaveLength(0);
    await forger.sync.stop();
  });
});

describe("agent-scoped shapes (I-8)", () => {
  const memoryShape = (tenantId: string, agentId: string): SyncShape => {
    const def = SHAPES["agent_memory"];
    if (def === undefined) throw new Error("agent_memory shape is not declared");
    return {
      name: "agent_memory", table: def.table, tenantId, agentId,
      where: def.where({ tenantId, agentId }),
    };
  };
  const memoryRows = async (d: Awaited<ReturnType<typeof device>>["local"]) =>
    d.query<{ agent_id: string; key: string }>("SELECT agent_id, key FROM agent_memory ORDER BY key");

  it("syncs each of a tenant's agents separately, each with only its own memory", async () => {
    seen.length = 0;
    const a = await device(await idp.mint({ tenantId: TENANT_A }));
    try {
      await a.sync.subscribe(memoryShape(TENANT_A, AGENT));
      await a.sync.subscribe(memoryShape(TENANT_A, AGENT_Y));

      expect(await memoryRows(a.local)).toEqual([
        { agent_id: AGENT, key: "x-fact" },
        { agent_id: AGENT_Y, key: "y-fact" },
      ]);
    } finally {
      await a.sync.stop();
    }
    const wheres = new Set(seen.map((s) => s.where));
    expect(wheres).toContain(`tenant_id = '${TENANT_A}' AND agent_id = '${AGENT}'`);
    expect(wheres).toContain(`tenant_id = '${TENANT_A}' AND agent_id = '${AGENT_Y}'`);
  });

  it("gives a tenant nothing when it names another tenant's agent id", async () => {
    seen.length = 0;
    const attacker = await device(await idp.mint({ tenantId: TENANT_B }));
    try {
      await attacker.sync.subscribe(memoryShape(TENANT_B, AGENT));    // tenant A's agent
      expect(await memoryRows(attacker.local)).toEqual([]);
    } finally {
      await attacker.sync.stop();
    }
    // The agent id only narrows within the verified tenant, so Electric was asked for B's rows of it.
    expect(seen[0]?.where).toBe(`tenant_id = '${TENANT_B}' AND agent_id = '${AGENT}'`);
  });

  it("delivers a tenant its own agent's memory and not the other tenant's", async () => {
    const b = await device(await idp.mint({ tenantId: TENANT_B }));
    try {
      await b.sync.subscribe(memoryShape(TENANT_B, AGENT_Z));
      expect(await memoryRows(b.local)).toEqual([{ agent_id: AGENT_Z, key: "z-fact" }]);
    } finally {
      await b.sync.stop();
    }
  });
});

