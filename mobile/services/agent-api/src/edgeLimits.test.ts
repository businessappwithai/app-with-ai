import { afterEach, describe, expect, it } from "vitest";
import { TEST_TENANT, TestAuthenticator, fakeAuthContext } from "@lap/agent-domain/testing";
import { FixedClock, nullLogger } from "@lap/shared-kernel";
import { AgentApi, type AgentApiOptions } from "./server.js";
import { InMemoryServerStore } from "./store.js";

const OTHER_TENANT = "bbbbbbbb-2222-4222-8222-222222222222";
const APP = "https://appassets.androidplatform.net";
let api: AgentApi | undefined;

async function start(extra: Partial<AgentApiOptions> = {}): Promise<string> {
  api = new AgentApi({
    authenticator: new TestAuthenticator(new Map([
      ["a", fakeAuthContext({ tenantId: TEST_TENANT, subjectId: "u-a" })],
      ["b", fakeAuthContext({ tenantId: OTHER_TENANT, subjectId: "u-b" })],
    ])),
    logger: nullLogger,
    store: new InMemoryServerStore(),
    ...extra,
  });
  return `http://127.0.0.1:${await api.listen(0)}`;
}
afterEach(async () => { await api?.close(); api = undefined; });

const get = (base: string, token: string, headers: Record<string, string> = {}) =>
  fetch(`${base}/api/v1/agents/${"cccccccc-3333-4333-8333-333333333333"}/memory`, {
    headers: { authorization: `Bearer ${token}`, ...headers },
  });

describe("CORS allowlist", () => {
  it("adds nothing when CORS is not configured", async () => {
    const base = await start();
    const res = await get(base, "a", { origin: APP });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("echoes an allowed origin, varies on Origin and exposes the Electric headers", async () => {
    const base = await start({ cors: { allowedOrigins: [APP] } });
    const res = await get(base, "a", { origin: APP });
    expect(res.headers.get("access-control-allow-origin")).toBe(APP);
    expect(res.headers.get("vary")).toContain("Origin");
    expect(res.headers.get("access-control-expose-headers")).toContain("electric-offset");
    expect(res.headers.get("access-control-allow-credentials")).toBeNull();
  });

  it("gives an origin that is not listed no allow header", async () => {
    const base = await start({ cors: { allowedOrigins: [APP] } });
    const res = await get(base, "a", { origin: "https://evil.example" });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("answers a preflight from an allowed origin with methods, headers and max-age", async () => {
    const base = await start({ cors: { allowedOrigins: [APP] } });
    const res = await fetch(`${base}/api/v1/knowledge/search`, { method: "OPTIONS", headers: { origin: APP } });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(APP);
    expect(res.headers.get("access-control-allow-headers")).toContain("authorization");
    expect(res.headers.get("access-control-allow-methods")).toContain("POST");
    expect(res.headers.get("access-control-max-age")).toBe("600");
  });

  it("refuses a preflight from an origin that is not listed", async () => {
    const base = await start({ cors: { allowedOrigins: [APP] } });
    const res = await fetch(`${base}/api/v1/knowledge/search`, {
      method: "OPTIONS", headers: { origin: "https://evil.example" },
    });
    expect(res.status).toBe(403);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("does not concern a client that sends no Origin", async () => {
    const base = await start({ cors: { allowedOrigins: [APP] } });
    const res = await get(base, "a");
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("answers * for any origin when development allows it", async () => {
    const base = await start({ cors: { allowedOrigins: ["*"] } });
    expect((await get(base, "a", { origin: "http://localhost:5173" })).headers.get("access-control-allow-origin")).toBe("*");
  });

  it("carries the CORS headers on an error, so the app can read a 401", async () => {
    const base = await start({ cors: { allowedOrigins: [APP] } });
    const res = await get(base, "wrong", { origin: APP });
    expect(res.status).toBe(401);
    expect(res.headers.get("access-control-allow-origin")).toBe(APP);
  });
});

describe("rate limiting", () => {
  const limits = { perMinute: 60, burst: 3, authFailuresPerMinute: 60, authFailuresBurst: 2 };

  it("is off unless configured", async () => {
    const base = await start();
    for (let i = 0; i < 20; i += 1) expect((await get(base, "a")).status).toBe(200);
  });

  it("answers 429 with Retry-After once the burst is spent", async () => {
    const base = await start({ rateLimit: { ...limits, clock: new FixedClock(new Date("2026-01-01T00:00:00Z")) } });
    for (let i = 0; i < 3; i += 1) expect((await get(base, "a")).status).toBe(200);
    const res = await get(base, "a");
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    const body = await res.json() as { error: { kind: string; invariant: string } };
    expect(body.error).toMatchObject({ kind: "unavailable", invariant: "I-9" });
  });

  it("limits each identity on its own", async () => {
    const base = await start({ rateLimit: { ...limits, clock: new FixedClock(new Date("2026-01-01T00:00:00Z")) } });
    for (let i = 0; i < 4; i += 1) await get(base, "a");
    expect((await get(base, "a")).status).toBe(429);
    expect((await get(base, "b")).status).toBe(200);
  });

  it("refills as time passes", async () => {
    const clock = new FixedClock(new Date("2026-01-01T00:00:00Z"));
    const base = await start({ rateLimit: { ...limits, clock } });
    for (let i = 0; i < 4; i += 1) await get(base, "a");
    expect((await get(base, "a")).status).toBe(429);
    clock.advance(2_000);   // 60/min = 1 per second
    expect((await get(base, "a")).status).toBe(200);
  });

  it("never limits /health", async () => {
    const base = await start({ rateLimit: { ...limits, clock: new FixedClock(new Date("2026-01-01T00:00:00Z")) } });
    for (let i = 0; i < 20; i += 1) expect((await fetch(`${base}/health`)).status).toBe(200);
  });

  it("blocks an address that keeps failing authentication, before it verifies the token", async () => {
    const base = await start({ rateLimit: { ...limits, clock: new FixedClock(new Date("2026-01-01T00:00:00Z")) } });
    expect((await get(base, "bad")).status).toBe(401);
    expect((await get(base, "bad")).status).toBe(401);
    expect((await get(base, "bad")).status).toBe(429);
    // The block is by address, so even a valid token from it waits.
    expect((await get(base, "a")).status).toBe(429);
  });

  it("does not count successful requests against the failure budget", async () => {
    const base = await start({ rateLimit: { ...limits, perMinute: 6000, burst: 100, clock: new FixedClock(new Date("2026-01-01T00:00:00Z")) } });
    for (let i = 0; i < 30; i += 1) expect((await get(base, "a")).status).toBe(200);
  });
});
