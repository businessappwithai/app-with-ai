import { describe, expect, it } from "vitest";
import { TEST_AGENT, TEST_TENANT } from "@lap/agent-domain/testing";
import { HttpRemoteAgentStore } from "./HttpRemoteAgentStore.js";

interface Seen { headers?: Record<string, string> }

function fetchReturning(status: number, body: unknown, seen: Seen = {}): typeof fetch {
  return (async (_url: string, init?: RequestInit) => {
    seen.headers = init?.headers as Record<string, string>;
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
}

const QUERY = { tenantId: TEST_TENANT, agentId: TEST_AGENT };

describe("HttpRemoteAgentStore authentication", () => {
  it("sends a fresh bearer token with every request", async () => {
    const seen: Seen = {};
    let n = 0;
    const store = new HttpRemoteAgentStore({
      baseUrl: "http://x", fetchImpl: fetchReturning(200, { items: [] }, seen),
      accessToken: async () => `t${(n += 1)}`,
    });
    await store.queryMemory(QUERY);
    expect(seen.headers?.["authorization"]).toBe("Bearer t1");
    await store.queryMemory(QUERY);
    expect(seen.headers?.["authorization"]).toBe("Bearer t2");
  });

  it("sends no Authorization header without a provider", async () => {
    const seen: Seen = {};
    const store = new HttpRemoteAgentStore({
      baseUrl: "http://x", fetchImpl: fetchReturning(200, { items: [] }, seen),
    });
    await store.queryMemory(QUERY);
    expect(seen.headers?.["authorization"]).toBeUndefined();
    expect(seen.headers?.["x-tenant-id"]).toBe(TEST_TENANT);
  });

  it.each([[401], [403]])("raises unauthorized on a %i", async (status) => {
    const store = new HttpRemoteAgentStore({
      baseUrl: "http://x", fetchImpl: fetchReturning(status, {}),
    });
    await expect(store.queryMemory(QUERY)).rejects.toMatchObject({ kind: "unauthorized" });
  });

  it("returns business-data failures as a typed error, including a missing token (I-9)", async () => {
    const store = new HttpRemoteAgentStore({
      baseUrl: "http://x", fetchImpl: fetchReturning(200, {}),
      accessToken: async () => { throw new Error("signed out"); },
    });
    const result = await store.fetchBusinessData({
      ...QUERY, service: "shipping", operation: "get_container", arguments: {},
    });
    expect(!result.ok && result.error.kind).toBe("unauthorized");
  });
});

describe("HttpRemoteAgentStore typed refusals (ADR-0014)", () => {
  const REQUEST = {
    tenantId: TEST_TENANT, agentId: TEST_AGENT, service: "appwithai", operation: "search_records", arguments: {},
  };

  it.each([
    [404, "not_found", "no record type called \"Payroll\" that you can see; known: Fee Invoice"],
    [403, "policy_denied", "AppWithAI has no active account for this sign-in"],
    [401, "unauthorized", "your sign-in has no verified e-mail AppWithAI can match"],
  ])("keeps a %i's kind and message, so the person hears the real reason", async (status, kind, message) => {
    const store = new HttpRemoteAgentStore({
      baseUrl: "http://x", fetchImpl: fetchReturning(status, { error: { kind, message } }),
    });
    const result = await store.fetchBusinessData(REQUEST);
    expect(!result.ok && result.error.kind).toBe(kind);
    expect(!result.ok && result.error.message).toBe(message);
  });

  it("does not let an upstream claim an internal error kind", async () => {
    const store = new HttpRemoteAgentStore({
      baseUrl: "http://x", fetchImpl: fetchReturning(500, { error: { kind: "internal", message: "stack trace…" } }),
    });
    const result = await store.fetchBusinessData(REQUEST);
    expect(!result.ok && result.error.kind).toBe("unavailable");
  });
});

describe("HttpRemoteAgentStore saves (ADR-0017)", () => {
  it("posts a save to the save route, never the read route", async () => {
    const urls: string[] = [];
    const store = new HttpRemoteAgentStore({
      baseUrl: "http://x",
      fetchImpl: (async (url: string) => {
        urls.push(url);
        return new Response(JSON.stringify({ source: "appwithai-service", data: { version: 4 } }), { status: 200 });
      }) as unknown as typeof fetch,
    });
    const result = await store.updateBusinessData({
      ...QUERY, service: "appwithai", operation: "update_record", arguments: { id: "r1" },
    });
    expect(result.ok).toBe(true);
    expect(urls).toEqual(["http://x/api/v1/data/update"]);
  });

  it("keeps the application's conflict as the answer", async () => {
    const store = new HttpRemoteAgentStore({
      baseUrl: "http://x",
      fetchImpl: fetchReturning(409, { error: { kind: "conflict", message: "Someone else saved this record after you opened it." } }),
    });
    const result = await store.updateBusinessData({
      ...QUERY, service: "appwithai", operation: "update_record", arguments: {},
    });
    expect(!result.ok && result.error).toMatchObject({ kind: "conflict", message: "Someone else saved this record after you opened it." });
  });
});
