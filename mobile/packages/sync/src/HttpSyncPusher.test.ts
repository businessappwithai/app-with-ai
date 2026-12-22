import { describe, expect, it } from "vitest";
import { HttpSyncPusher } from "./HttpSyncPusher.js";

const ITEM = {
  entity: "agent_memory", entityId: "e1", operation: "update", payload: {},
  tenantId: "11111111-1111-7111-8111-111111111111",
};

function fetchReturning(status: number, seen: { headers?: Record<string, string> } = {}): typeof fetch {
  return (async (_url: string, init?: RequestInit) => {
    seen.headers = init?.headers as Record<string, string>;
    return new Response("{}", { status });
  }) as unknown as typeof fetch;
}

describe("HttpSyncPusher", () => {
  it("sends the provider's bearer token", async () => {
    const seen: { headers?: Record<string, string> } = {};
    const pusher = new HttpSyncPusher("http://x", 1000, fetchReturning(200, seen), async () => "tok");
    await pusher.push(ITEM);
    expect(seen.headers?.["authorization"]).toBe("Bearer tok");
  });

  it("sends no Authorization header without a provider", async () => {
    const seen: { headers?: Record<string, string> } = {};
    await new HttpSyncPusher("http://x", 1000, fetchReturning(200, seen)).push(ITEM);
    expect(seen.headers?.["authorization"]).toBeUndefined();
    expect(seen.headers?.["x-tenant-id"]).toBe(ITEM.tenantId);
  });

  it.each([[401], [403]])("reports a %i as unauthorized, not as a data conflict", async (status) => {
    const pusher = new HttpSyncPusher("http://x", 1000, fetchReturning(status));
    await expect(pusher.push(ITEM)).rejects.toMatchObject({ kind: "unauthorized", invariant: "I-7" });
  });

  it("still maps other 4xx to conflict and 5xx to unavailable", async () => {
    await expect(new HttpSyncPusher("http://x", 1000, fetchReturning(409)).push(ITEM))
      .rejects.toMatchObject({ kind: "conflict" });
    await expect(new HttpSyncPusher("http://x", 1000, fetchReturning(503)).push(ITEM))
      .rejects.toMatchObject({ kind: "unavailable" });
  });

  it("fails as unauthorized, without sending, when the token provider fails", async () => {
    let sent = false;
    const fetchImpl = (async () => { sent = true; return new Response("{}"); }) as unknown as typeof fetch;
    const pusher = new HttpSyncPusher("http://x", 1000, fetchImpl, async () => { throw new Error("x"); });
    await expect(pusher.push(ITEM)).rejects.toMatchObject({ kind: "unauthorized" });
    expect(sent).toBe(false);
  });
});
