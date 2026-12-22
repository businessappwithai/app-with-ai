import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AppError, type ServiceContext } from "@lap/agent-domain";
import { TEST_TENANT, TestAuthenticator, fakeAuthContext } from "@lap/agent-domain/testing";
import { DevHeaderAuthenticator } from "@lap/auth";
import { FixedClock, nullLogger } from "@lap/shared-kernel";
import { GatewayServer, type GatewayServerOptions } from "./server.js";
import { fixtureShippingHttp } from "./fixtures.js";

const TENANT = "11111111-1111-4111-8111-111111111111";
const AGENT = "22222222-2222-4222-8222-222222222222";

/** Wraps an upstream so a test can assert whether it was reached at all. */
function counting(inner: ServiceContext["http"]): { http: ServiceContext["http"]; calls: () => number } {
  let n = 0;
  return {
    calls: () => n,
    http: {
      get: (path, query) => { n += 1; return inner.get(path, query); },
      post: (path, body) => { n += 1; return inner.post(path, body); },
    },
  };
}

let gateway: GatewayServer | undefined;

async function start(options: Partial<GatewayServerOptions> = {}): Promise<string> {
  gateway = new GatewayServer({
    authenticator: new DevHeaderAuthenticator(), logger: nullLogger, ...options,
  });
  const port = await gateway.listen(0);
  return `http://127.0.0.1:${port}`;
}

function call(
  base: string,
  body: unknown,
  headers: Record<string, string> = { "x-tenant-id": TENANT },
): Promise<Response> {
  return fetch(`${base}/api/v1/services/call`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

const getContainer = (containerNo: string) => ({
  agentId: AGENT, service: "shipping", operation: "get_container", arguments: { containerNo },
});

describe("GatewayServer", () => {
  let base: string;
  beforeEach(async () => {
    base = await start();
  });
  afterEach(async () => {
    await gateway?.close();
    gateway = undefined;
  });

  it("answers /health without a tenant", async () => {
    const res = await fetch(`${base}/health`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok", connectors: ["shipping"] });
  });

  it("serves a live-data result with provenance (I-6)", async () => {
    const res = await call(base, getContainer("MSCU1234567"));
    expect(res.status).toBe(200);
    const body = await res.json() as {
      source: string; authority: string; retrievedAt: string; data: { containerNo: string };
    };
    expect(body.source).toBe("shipping-service");
    expect(body.authority).toBe("live_service");
    expect(Number.isNaN(Date.parse(body.retrievedAt))).toBe(false);
    expect(body.data.containerNo).toBe("MSCU1234567");
  });

  it("refuses a call with no tenant, or a tenant that is not a uuid (I-7)", async () => {
    const missing = await call(base, getContainer("MSCU1234567"), {});
    const malformed = await call(base, getContainer("MSCU1234567"), { "x-tenant-id": "acme" });
    expect(missing.status).toBe(401);
    expect(malformed.status).toBe(401);
    const body = await missing.json() as { error: { kind: string; invariant?: string } };
    expect(body.error.kind).toBe("unauthorized");
    expect(body.error.invariant).toBe("I-7");
  });

  it("returns 404 for an unknown connector or operation", async () => {
    const service = await call(base, { ...getContainer("MSCU1234567"), service: "payroll" });
    const operation = await call(base, { ...getContainer("MSCU1234567"), operation: "delete_all" });
    expect(service.status).toBe(404);
    expect(operation.status).toBe(404);
  });

  it("returns 404 for a container the upstream does not know", async () => {
    const res = await call(base, getContainer("ZZZZ9999999"));
    expect(res.status).toBe(404);
  });

  it("rejects malformed bodies before any connector runs", async () => {
    const noAgent = await call(base, { service: "shipping", operation: "get_container" });
    const extraKey = await call(base, { ...getContainer("MSCU1234567"), tenantId: "spoofed" });
    const notJson = await fetch(`${base}/api/v1/services/call`, {
      method: "POST", headers: { "x-tenant-id": TENANT }, body: "{nope",
    });
    expect(noAgent.status).toBe(400);
    expect(extraKey.status).toBe(400);
    expect(notJson.status).toBe(400);
  });

  it("does not let a body override the header tenant", async () => {
    // `.strict()` makes a body tenantId a validation error rather than silently ignoring it.
    const res = await call(base, { ...getContainer("MSCU1234567"), tenantId: TENANT });
    expect(res.status).toBe(400);
  });

  it("returns 404 on unknown routes and sends no CORS headers", async () => {
    const res = await fetch(`${base}/api/v1/anything`);
    expect(res.status).toBe(404);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("GatewayServer upstream behaviour", () => {
  afterEach(async () => {
    await gateway?.close();
    gateway = undefined;
  });

  it("rejects an invalid container number before the upstream is reached", async () => {
    const upstream = counting(fixtureShippingHttp());
    const base = await start({ http: upstream.http });
    const res = await call(base, getContainer("not-a-container"));
    expect(res.status).toBe(400);
    expect(upstream.calls()).toBe(0);
  });

  it("keeps serving valid calls after a burst of invalid ones (circuit stays closed)", async () => {
    const base = await start();   // default breaker threshold is 3
    for (const bad of ["x", "y", "z", "w"]) {
      expect((await call(base, getContainer(bad))).status).toBe(400);
    }
    const ok = await call(base, getContainer("MSCU1234567"));
    expect(ok.status).toBe(200);
  });

  it("maps an unreachable upstream to 503, then skips it while the circuit is open (I-9)", async () => {
    const down = counting({
      get: () => Promise.reject(AppError.of("unavailable", "shipping upstream unreachable")),
      post: () => Promise.reject(AppError.of("unavailable", "shipping upstream unreachable")),
    });
    const base = await start({ http: down.http, registry: { breakerThreshold: 1, breakerCooldownMs: 60_000 } });

    const first = await call(base, getContainer("MSCU1234567"));
    expect(first.status).toBe(503);
    expect(down.calls()).toBe(1);

    const second = await call(base, getContainer("MSCU1234567"));
    expect(second.status).toBe(503);
    const body = await second.json() as { error: { message: string } };
    expect(body.error.message).toMatch(/circuit is open/);
    expect(down.calls()).toBe(1);
  });
});

describe("GatewayServer authentication (ADR-0010)", () => {
  afterEach(async () => {
    await gateway?.close();
    gateway = undefined;
  });

  const tokens = () => new Map([["good", fakeAuthContext({ tenantId: TEST_TENANT })]]);
  const bearerAuth = (token: string) => ({ authorization: `Bearer ${token}` });

  it("serves a call that carries a verified token, with no tenant header at all", async () => {
    const base = await start({ authenticator: new TestAuthenticator(tokens()) });
    const res = await call(base, getContainer("MSCU1234567"), bearerAuth("good"));
    expect(res.status).toBe(200);
  });

  it("answers 401 with a Bearer challenge for a bad or missing token", async () => {
    const base = await start({ authenticator: new TestAuthenticator(tokens()) });
    for (const headers of [{}, bearerAuth("forged")]) {
      const res = await call(base, getContainer("MSCU1234567"), headers);
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toBe("Bearer");
    }
  });

  it("does not accept a self-asserted tenant header once real authentication is on", async () => {
    const base = await start({ authenticator: new TestAuthenticator(tokens()) });
    const res = await call(base, getContainer("MSCU1234567"), { "x-tenant-id": TENANT });
    expect(res.status).toBe(401);
  });

  it("authenticates before it reads or validates the body", async () => {
    const authenticator = new TestAuthenticator(tokens());
    const base = await start({ authenticator });
    const res = await fetch(`${base}/api/v1/services/call`, { method: "POST", body: "{nope" });
    expect(res.status).toBe(401);
  });
});

describe("rate limiting", () => {
  const limits = {
    perMinute: 60, burst: 2, authFailuresPerMinute: 60, authFailuresBurst: 2,
    clock: new FixedClock(new Date("2026-01-01T00:00:00Z")),
  };
  const body = { agentId: AGENT, service: "shipping", operation: "get_container", arguments: { containerNo: "MSCU1234567" } };

  it("answers 429 with Retry-After once an identity spends its burst, leaving others alone", async () => {
    const base = await start({ rateLimit: limits });
    const other = { "x-tenant-id": "33333333-3333-4333-8333-333333333333" };
    expect((await call(base, body)).status).toBe(200);
    expect((await call(base, body)).status).toBe(200);
    const res = await call(base, body);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect((await call(base, body, other)).status).toBe(200);
  });

  it("blocks an address after repeated failed authentication", async () => {
    const base = await start({ rateLimit: limits });
    expect((await call(base, body, {})).status).toBe(401);
    expect((await call(base, body, {})).status).toBe(401);
    expect((await call(base, body, {})).status).toBe(429);
  });

  it("never limits /health", async () => {
    const base = await start({ rateLimit: limits });
    for (let i = 0; i < 10; i += 1) expect((await fetch(`${base}/health`)).status).toBe(200);
  });
});
