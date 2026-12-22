import { describe, expect, it } from "vitest";
import type { SyncShape } from "@lap/agent-domain";
import { TestLocalAgentStore, TestNetworkMonitor, TestSyncQueue } from "@lap/agent-domain/testing";
import { nullLogger, loadConfig } from "@lap/shared-kernel";
import { ElectricSyncStore } from "./ElectricSyncStore.js";
import { StaticShapeTransport, HttpShapeTransport, type ShapeResponse } from "./transport.js";
import { DefaultNetworkMonitor } from "./network.js";

const TENANT = "11111111-1111-7111-8111-111111111111";
const AGENT = "22222222-2222-7222-8222-222222222222";

const cfg = loadConfig({
  DATABASE_URL: "postgres://u:p@localhost:5432/agent",
  ELECTRIC_URL: "http://localhost:5133",
  AGENT_API_URL: "http://localhost:8787",
  SYNC_POLL_MS: "100000",     // the loop must not fire during a unit test
});

const shape: SyncShape = {
  name: "agent_memory", table: "agent_memory",
  where: `tenant_id = '${TENANT}'`, tenantId: TENANT, agentId: AGENT,
};

function batch(messages: ShapeResponse["messages"]): ShapeResponse {
  return { messages, offset: "1_0", handle: "h1", upToDate: true, mustRefetch: false };
}

function build(batches: ShapeResponse[]) {
  const local = new TestLocalAgentStore();
  const queue = new TestSyncQueue();
  const network = new TestNetworkMonitor("online");
  const transport = new StaticShapeTransport(batches);
  const store = new ElectricSyncStore(cfg, nullLogger, {
    transport, local, queue, network, pollMs: 100_000,
  });
  return { store, local, queue, network, transport };
}

describe("shape application (I-2, Playbook P-3)", () => {
  it("upserts an incoming row through the local store, not a raw handle (I-1)", async () => {
    const { store, local } = build([batch([{
      key: "1", operation: "insert",
      value: { id: "m1", tenant_id: TENANT, agent_id: AGENT, scope: "caller", key: "organization",
        value: "ABC" },
    }])]);

    const subscription = await store.subscribe(shape);
    const insert = local.statements.find((s) => s.sql.includes("INSERT INTO \"agent_memory\""));
    expect(insert).toBeDefined();
    expect(insert?.sql).toContain("ON CONFLICT");
    await subscription.cancel();
  });

  it("drops a row belonging to another tenant even though the server sent it (I-7)", async () => {
    const { store, local } = build([batch([{
      key: "1", operation: "insert",
      value: { id: "m1", tenant_id: "99999999-9999-7999-8999-999999999999", key: "leak" },
    }])]);

    const subscription = await store.subscribe(shape);
    expect(local.statements.some((s) => s.sql.includes("INSERT INTO \"agent_memory\""))).toBe(false);
    await subscription.cancel();
  });

  it("applies a delete by primary key", async () => {
    const { store, local } = build([batch([{
      key: "1", operation: "delete", value: { id: "m1", tenant_id: TENANT },
    }])]);

    const subscription = await store.subscribe(shape);
    expect(local.statements.some((s) => s.sql.startsWith("DELETE FROM \"agent_memory\""))).toBe(true);
    await subscription.cancel();
  });

  it("discards the local copy when the server demands a refetch (Part II §124)", async () => {
    const { store, local } = build([{
      messages: [], offset: "-1", handle: "h2", upToDate: false, mustRefetch: true,
    }]);

    const subscription = await store.subscribe(shape);
    const wipe = local.statements.find((s) => s.sql.startsWith("DELETE FROM \"agent_memory\" WHERE tenant_id"));
    // An agent-scoped refetch clears only that agent's rows (I-8).
    expect(wipe?.sql).toContain("AND agent_id = $2");
    expect(wipe?.params).toEqual([TENANT, AGENT]);
    await subscription.cancel();
  });

  it("clears the whole tenant's rows when a tenant-scoped shape is refetched", async () => {
    const { store, local } = build([{
      messages: [], offset: "-1", handle: "h2", upToDate: false, mustRefetch: true,
    }]);
    const { agentId: _unused, ...tenantShape } = shape;
    const subscription = await store.subscribe({
      ...tenantShape, name: "conversation_turn", table: "conversation_turn",
    });
    const wipe = local.statements.find((s) => s.sql.startsWith("DELETE FROM \"conversation_turn\""));
    expect(wipe?.sql).not.toContain("agent_id");
    expect(wipe?.params).toEqual([TENANT]);
    await subscription.cancel();
  });

  it("persists the shape offset so a restart resumes instead of refetching", async () => {
    const { store, local } = build([batch([])]);
    const subscription = await store.subscribe(shape);
    const state = local.statements.find((s) => s.sql.includes("INSERT INTO sync_state"));
    expect(state).toBeDefined();
    expect(state?.params?.[0]).toBe(`agent_memory:${AGENT}`);
    await subscription.cancel();
  });

  it("keeps a tenant-scoped shape's plain name as its key, so earlier state still resumes", async () => {
    const { store, local } = build([batch([])]);
    const { agentId: _unused, ...tenantShape } = shape;
    const subscription = await store.subscribe({
      ...tenantShape, name: "conversation_turn", table: "conversation_turn",
    });
    const state = local.statements.find((s) => s.sql.includes("INSERT INTO sync_state"));
    expect(state?.params?.[0]).toBe("conversation_turn");
    await subscription.cancel();
  });

  describe("one shape, several agents (I-8)", () => {
    const OTHER_AGENT = "33333333-3333-7333-8333-333333333333";
    const second: SyncShape = { ...shape, agentId: OTHER_AGENT };

    it("opens an independent subscription per agent instead of returning the first", async () => {
      const { store, transport } = build([batch([]), batch([])]);
      const a = await store.subscribe(shape);
      const b = await store.subscribe(second);
      expect(a.id).not.toBe(b.id);
      // (each subscription also starts its background loop, so compare sets, not counts)
      expect(new Set(transport.requests.map((r) => r.agentId))).toEqual(new Set([AGENT, OTHER_AGENT]));
      expect(Object.keys((await store.getStatus()).shapes ?? {}).sort()).toEqual(
        [`agent_memory:${AGENT}`, `agent_memory:${OTHER_AGENT}`].sort());
      await a.cancel();
      await b.cancel();
    });

    it("still de-duplicates a repeated subscription for the same agent", async () => {
      const { store } = build([batch([])]);
      const a = await store.subscribe(shape);
      const again = await store.subscribe(shape);
      expect(again.id).toBe(a.id);
      expect(Object.keys((await store.getStatus()).shapes ?? {})).toEqual([`agent_memory:${AGENT}`]);
      await a.cancel();
    });

    it("keeps each agent's resume state apart", async () => {
      const { store, local } = build([batch([]), batch([])]);
      const a = await store.subscribe(shape);
      const b = await store.subscribe(second);
      const keys = new Set(local.statements
        .filter((s) => s.sql.includes("INSERT INTO sync_state"))
        .map((s) => s.params?.[0]));
      expect(keys).toEqual(new Set([`agent_memory:${AGENT}`, `agent_memory:${OTHER_AGENT}`]));
      await a.cancel();
      await b.cancel();
    });

    it("sends the agent id with the request so the server can scope it", async () => {
      const { store, transport } = build([batch([])]);
      const a = await store.subscribe(second);
      expect(transport.requests[0]).toMatchObject({
        name: "agent_memory", tenantId: TENANT, agentId: OTHER_AGENT,
      });
      await a.cancel();
    });

    it("sends no agent id for a tenant-scoped shape", async () => {
      const { store, transport } = build([batch([])]);
      const { agentId: _unused, ...tenantShape } = shape;
      const a = await store.subscribe({ ...tenantShape, name: "conversation_turn", table: "conversation_turn" });
      expect("agentId" in (transport.requests[0] ?? {})).toBe(false);
      await a.cancel();
    });
  });

  it("refuses a shape that is not tenant-scoped (I-7)", async () => {
    const { store } = build([]);
    await expect(store.subscribe({ ...shape, tenantId: "not-a-uuid" }))
      .rejects.toMatchObject({ kind: "unauthorized", invariant: "I-7" });
  });

  it("rejects a table with no registered primary key rather than duplicating rows", async () => {
    const { store, local } = build([batch([{
      key: "1", operation: "insert", value: { id: "x", tenant_id: TENANT },
    }])]);
    await expect(store.subscribe({ ...shape, name: "unknown", table: "unknown_table" }))
      .rejects.toThrow();
    expect(local.statements.some((s) => s.sql.includes("unknown_table"))).toBe(false);
  });
});

describe("outbox (I-2, Part II §125)", () => {
  it("pushes queued device writes and clears them", async () => {
    const { store, queue } = build([]);
    await queue.enqueue({
      tenantId: TENANT, entity: "agent_memory", entityId: "m1", operation: "update",
      payload: { key: "organization" },
    });

    const pushed: unknown[] = [];
    const withPusher = new ElectricSyncStore(cfg, nullLogger, {
      transport: new StaticShapeTransport([]),
      local: new TestLocalAgentStore(),
      queue,
      network: new TestNetworkMonitor("online"),
      pusher: { push: async (item) => { pushed.push(item); } },
    });

    await withPusher.flushPendingChanges();
    expect(pushed).toHaveLength(1);
    expect(await queue.size()).toBe(0);
    void store;
  });

  it("keeps a failed write queued and stops, preserving order", async () => {
    const queue = new TestSyncQueue();
    for (const id of ["m1", "m2"]) {
      await queue.enqueue({
        tenantId: TENANT, entity: "agent_memory", entityId: id, operation: "update", payload: {},
      });
    }
    const store = new ElectricSyncStore(cfg, nullLogger, {
      transport: new StaticShapeTransport([]),
      local: new TestLocalAgentStore(),
      queue,
      network: new TestNetworkMonitor("online"),
      pusher: { push: async () => { throw new Error("server down"); } },
    });

    await store.flushPendingChanges();
    expect(await queue.size()).toBe(2);
    expect((await queue.pending(2))[0]?.attempts).toBeGreaterThan(0);
  });

  it("does nothing while offline (I-13)", async () => {
    const queue = new TestSyncQueue();
    await queue.enqueue({
      tenantId: TENANT, entity: "agent_memory", entityId: "m1", operation: "update", payload: {},
    });
    let pushed = 0;
    const store = new ElectricSyncStore(cfg, nullLogger, {
      transport: new StaticShapeTransport([]),
      local: new TestLocalAgentStore(),
      queue,
      network: new TestNetworkMonitor("offline"),
      pusher: { push: async () => { pushed += 1; } },
    });

    await store.flushPendingChanges();
    expect(pushed).toBe(0);
    expect(await queue.size()).toBe(1);
  });
});

describe("status", () => {
  it("reports connectivity and the pending backlog", async () => {
    const { store, queue, network } = build([batch([])]);
    await queue.enqueue({
      tenantId: TENANT, entity: "agent_memory", entityId: "m1", operation: "update", payload: {},
    });
    const subscription = await store.subscribe(shape);
    const status = await store.getStatus();
    expect(status.online).toBe(true);
    expect(status.pending).toBe(1);
    // Keyed by subscription (shape and agent), so two agents' shapes are two entries.
    expect(status.shapes?.[`agent_memory:${AGENT}`]).toBeDefined();

    network.set("offline");
    expect((await store.getStatus()).online).toBe(false);
    await subscription.cancel();
  });
});

describe("HttpShapeTransport", () => {
  it("parses control messages and headers from the shape endpoint", async () => {
    const transport = new HttpShapeTransport("http://electric.test", 1000, async () =>
      new Response(JSON.stringify([
        { key: "1", value: { id: "a" }, headers: { operation: "insert" } },
        { headers: { control: "up-to-date" } },
      ]), { headers: { "electric-offset": "5_1", "electric-handle": "h9" } }));

    const res = await transport.fetchShape({
      name: "agent_memory", tenantId: TENANT, agentId: TENANT,
      table: "agent_memory", where: "", offset: "-1", live: false,
    });
    expect(res.messages).toHaveLength(1);
    expect(res.upToDate).toBe(true);
    expect(res.offset).toBe("5_1");
    expect(res.handle).toBe("h9");
  });

  it("treats a 409 as a refetch instruction", async () => {
    const transport = new HttpShapeTransport("http://electric.test", 1000, async () =>
      new Response("", { status: 409, headers: { "electric-handle": "h10" } }));
    const res = await transport.fetchShape({
      name: "agent_memory", tenantId: TENANT, agentId: TENANT,
      table: "agent_memory", where: "", offset: "-1", live: false,
    });
    expect(res.mustRefetch).toBe(true);
  });

  it("raises a typed error for a server failure (I-9)", async () => {
    const transport = new HttpShapeTransport("http://electric.test", 1000, async () =>
      new Response("", { status: 500 }));
    await expect(transport.fetchShape({
      name: "agent_memory", tenantId: TENANT, agentId: TENANT,
      table: "agent_memory", where: "", offset: "-1", live: false,
    })).rejects.toMatchObject({ kind: "unavailable" });
  });
});

describe("network monitor (Part II §123)", () => {
  it("notifies listeners on change and treats degraded as not usable for live data", () => {
    const monitor = new DefaultNetworkMonitor("online");
    const seen: string[] = [];
    const off = monitor.onChange((s) => seen.push(s));

    monitor.set("offline");
    monitor.set("offline");        // no duplicate notification
    monitor.set("syncing");
    off();
    monitor.set("online");

    expect(seen).toEqual(["offline", "syncing"]);
    monitor.set("degraded");
    expect(monitor.isOnline()).toBe(false);
  });
});
