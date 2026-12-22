import { afterEach, describe, expect, it } from "vitest";
import { EMBEDDING_DIM } from "@lap/agent-domain";
import {
  TEST_AGENT, TEST_TENANT, TestAuthenticator, fakeAuthContext, fakeMemory,
} from "@lap/agent-domain/testing";
import { nullLogger } from "@lap/shared-kernel";
import { AgentApi } from "./server.js";
import { InMemoryServerStore } from "./store.js";

let api: AgentApi | undefined;
let store: InMemoryServerStore;

async function start(): Promise<string> {
  store = new InMemoryServerStore();
  api = new AgentApi({
    authenticator: new TestAuthenticator(new Map([["t", fakeAuthContext({ tenantId: TEST_TENANT })]])),
    logger: nullLogger,
    store,
  });
  return `http://127.0.0.1:${await api.listen(0)}`;
}

afterEach(async () => {
  await api?.close();
  api = undefined;
});

const H = { authorization: "Bearer t", "content-type": "application/json" };
const post = (base: string, path: string, body: unknown, raw = false) =>
  fetch(`${base}${path}`, { method: "POST", headers: H, body: raw ? String(body) : JSON.stringify(body) });

const MEMORY = `/api/v1/agents/${TEST_AGENT}/memory`;

async function rejected(res: Response, field: string): Promise<void> {
  expect(res.status).toBe(400);
  const body = await res.json() as { error: { kind: string; message: string } };
  expect(body.error.kind).toBe("validation");
  expect(body.error.message).toContain(field);
}

describe("request validation (Part II §115, I-7)", () => {
  describe("memory", () => {
    it("accepts a well-formed item and ignores a tenant or agent named in the body", async () => {
      const base = await start();
      const res = await post(base, MEMORY, {
        ...fakeMemory({ key: "organization", value: "ABC" }),
        tenantId: "99999999-9999-7999-8999-999999999999", agentId: "33333333-3333-7333-8333-333333333333",
      });
      expect(res.status).toBe(200);
      const [saved] = await store.queryMemory({ tenantId: TEST_TENANT, agentId: TEST_AGENT });
      expect(saved).toMatchObject({ tenantId: TEST_TENANT, agentId: TEST_AGENT, key: "organization" });
    });

    it.each([
      ["a missing key", { key: undefined }, "key"],
      ["an empty key", { key: "" }, "key"],
      ["an over-long key", { key: "k".repeat(201) }, "key"],
      ["a non-uuid id", { id: "m-1" }, "id"],
      ["an unknown scope", { scope: "everything" }, "scope"],
      ["a confidence above 1", { confidence: 7 }, "confidence"],
      ["a malformed timestamp", { validFrom: "yesterday" }, "validFrom"],
      ["an absent value", { value: undefined }, "value"],
    ])("rejects %s and names the field", async (_name, patch, field) => {
      const base = await start();
      await rejected(await post(base, MEMORY, { ...fakeMemory(), ...patch }), field);
      expect(await store.queryMemory({ tenantId: TEST_TENANT, agentId: TEST_AGENT })).toEqual([]);
    });

    it("rejects a value larger than 64 KB", async () => {
      const base = await start();
      await rejected(await post(base, MEMORY, fakeMemory({ value: "x".repeat(70_000) })), "value");
    });

    it("accepts a null value, which is JSON", async () => {
      const base = await start();
      expect((await post(base, MEMORY, fakeMemory({ value: null }))).status).toBe(200);
    });

    it("strips fields it does not know instead of passing them to the store", async () => {
      const base = await start();
      await post(base, MEMORY, { ...fakeMemory(), evil: "payload", extra: { nested: true } });
      const [saved] = await store.queryMemory({ tenantId: TEST_TENANT, agentId: TEST_AGENT });
      expect(saved).not.toHaveProperty("evil");
      expect(saved).not.toHaveProperty("extra");
    });

    it("is not polluted by a __proto__ key in the body", async () => {
      const base = await start();
      await post(base, MEMORY, `{"__proto__":{"polluted":true},"id":"${fakeMemory().id}","scope":"caller","key":"k","value":1}`, true);
      expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
    });

    it.each([
      [`/api/v1/agents/not-a-uuid/memory`, "agent id"],
      [`/api/v1/agents/${TEST_AGENT}x/memory`, "agent id"],
    ])("rejects a non-uuid agent in the URL: %s", async (path, field) => {
      const base = await start();
      await rejected(await post(base, path, fakeMemory()), field);
      await rejected(await fetch(`${base}${path}`, { headers: H }), field);
    });

    it.each([
      ["a zero limit", { limit: 0 }, "limit"],
      ["a huge limit", { limit: 100_000 }, "limit"],
      ["a non-numeric limit", { limit: "all" }, "limit"],
      ["an unknown scope", { scope: "nope" }, "scope"],
      ["more than 100 keys", { keys: Array.from({ length: 101 }, (_, i) => `k${i}`) }, "keys"],
    ])("rejects a memory query with %s", async (_name, body, field) => {
      const base = await start();
      await rejected(await post(base, `${MEMORY}/query`, body), field);
    });

    it("accepts an empty memory query", async () => {
      const base = await start();
      expect((await post(base, `${MEMORY}/query`, {})).status).toBe(200);
    });
  });

  describe("knowledge search", () => {
    const search = { agentId: TEST_AGENT, text: "documentation cutoff" };

    it("accepts a well-formed query", async () => {
      const base = await start();
      expect((await post(base, "/api/v1/knowledge/search", search)).status).toBe(200);
    });

    it.each([
      ["no text", { text: undefined }, "text"],
      ["empty text", { text: "" }, "text"],
      ["over-long text", { text: "x".repeat(4_001) }, "text"],
      ["no agent", { agentId: undefined }, "agentId"],
      ["a non-uuid agent", { agentId: "x" }, "agentId"],
      ["an embedding of the wrong size", { embedding: [0.1, 0.2] }, "embedding"],
      ["a non-numeric embedding", { embedding: Array.from({ length: EMBEDDING_DIM }, () => "a") }, "embedding"],
      ["a limit of 500", { limit: 500 }, "limit"],
      ["a min score above 1", { minScore: 2 }, "minScore"],
    ])("rejects %s", async (_name, patch, field) => {
      const base = await start();
      await rejected(await post(base, "/api/v1/knowledge/search", { ...search, ...patch }), field);
    });

    it("accepts an embedding of exactly the platform dimension (I-10)", async () => {
      const base = await start();
      const embedding = Array.from({ length: EMBEDDING_DIM }, () => 0.01);
      expect((await post(base, "/api/v1/knowledge/search", { ...search, embedding })).status).toBe(200);
    });
  });

  describe("business data fetch", () => {
    const fetchBody = {
      agentId: TEST_AGENT, service: "shipping", operation: "get_container",
      arguments: { containerNo: "MSCU1234567" },
    };

    it("accepts a well-formed request", async () => {
      const base = await start();
      expect((await post(base, "/api/v1/data/fetch", fetchBody)).status).toBe(200);
    });

    it.each([
      ["no service", { service: undefined }, "service"],
      ["no operation", { operation: undefined }, "operation"],
      ["a non-uuid agent", { agentId: "agent-1" }, "agentId"],
      ["array arguments", { arguments: ["a"] }, "arguments"],
      ["a negative maxAgeMs", { maxAgeMs: -1 }, "maxAgeMs"],
    ])("rejects %s", async (_name, patch, field) => {
      const base = await start();
      await rejected(await post(base, "/api/v1/data/fetch", { ...fetchBody, ...patch }), field);
    });
  });

  describe("sync push", () => {
    const row = {
      agent_id: TEST_AGENT, scope: "caller", key: "organization", value: "ABC", confidence: 0.9,
    };
    const push = { entity: "agent_memory", entityId: fakeMemory().id, operation: "update", payload: row };

    it("accepts a device row", async () => {
      const base = await start();
      expect((await post(base, "/api/v1/sync/push", push)).status).toBe(200);
      expect(store.deviceWrites).toHaveLength(1);
    });

    it.each([
      ["an unknown operation", { operation: "upsert" }, "operation"],
      ["no entity", { entity: undefined }, "entity"],
      ["no entity id", { entityId: "" }, "entityId"],
      ["a payload that is not an object", { payload: "x" }, "payload"],
      ["a row with no agent_id", { payload: { ...row, agent_id: undefined } }, "payload.agent_id"],
      ["a row with a non-uuid agent_id", { payload: { ...row, agent_id: "x" } }, "payload.agent_id"],
      ["a row with an unknown scope", { payload: { ...row, scope: "admin" } }, "payload.scope"],
      ["a row with no key", { payload: { ...row, key: undefined } }, "payload.key"],
      ["a row with confidence above 1", { payload: { ...row, confidence: 5 } }, "payload.confidence"],
    ])("rejects %s before the store sees it", async (_name, patch, field) => {
      const base = await start();
      await rejected(await post(base, "/api/v1/sync/push", { ...push, ...patch }), field);
      expect(store.deviceWrites).toHaveLength(0);
    });

    it("does not read the memory row of a delete, which carries only a key", async () => {
      const base = await start();
      const res = await post(base, "/api/v1/sync/push", { ...push, operation: "delete", payload: {} });
      expect(res.status).toBe(200);
    });

    it("leaves the decision to accept a table to the store (I-2)", async () => {
      const base = await start();
      const res = await post(base, "/api/v1/sync/push", {
        entity: "audit_event", entityId: "e1", operation: "insert", payload: { anything: 1 },
      });
      expect(res.status).toBe(200);   // the in-memory store records it; Postgres refuses it (I-2)
    });
  });

  describe("embeddings", () => {
    it("embeds a batch", async () => {
      const base = await start();
      const res = await post(base, "/api/v1/embeddings", { input: ["a", "b"] });
      expect(((await res.json()) as { embeddings: unknown[] }).embeddings).toHaveLength(2);
    });

    it.each([
      ["more than 64 inputs", { input: Array.from({ length: 65 }, () => "x") }, "input"],
      ["a non-string input", { input: [1] }, "input"],
      ["an input that is not a list", { input: "text" }, "input"],
      ["an over-long input", { input: ["x".repeat(8_001)] }, "input"],
    ])("rejects %s", async (_name, body, field) => {
      const base = await start();
      await rejected(await post(base, "/api/v1/embeddings", body), field);
    });
  });

  it("answers malformed JSON with a 400, not a 500", async () => {
    const base = await start();
    expect((await post(base, MEMORY, "{nope", true)).status).toBe(400);
  });

  it("rejects a body over 1 MB without parsing it", async () => {
    const base = await start();
    expect((await post(base, MEMORY, JSON.stringify({ value: "x".repeat(1_100_000) }), true)).status).toBe(400);
  });
});
