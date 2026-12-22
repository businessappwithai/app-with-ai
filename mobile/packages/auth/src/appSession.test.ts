import { describe, expect, it } from "vitest";
import { FixedClock } from "@lap/shared-kernel";
import { TEST_TENANT } from "@lap/agent-domain/testing";
import { AppSessionAuthenticator, createAuthenticator, loadAuthConfig } from "./index.js";

/** ADR-0015: the generated application's own session, checked at its GET /api/me. */

const COOKIE = "crm_app.session_token=tok.abc%3D; other=1";
const BRIDGE = "chat-bridge-secret-0123456789abcdef0123456789";

interface Call { url: string; headers: Record<string, string> }

function app(answer: () => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fetchImpl = async (url: string, init: RequestInit): Promise<Response> => {
    calls.push({ url, headers: init.headers as Record<string, string> });
    return answer();
  };
  return { calls, fetchImpl };
}

const me = (data: unknown, status = 200) =>
  new Response(JSON.stringify({ data }), { status, headers: { "content-type": "application/json" } });

function make(fetchImpl: (url: string, init: RequestInit) => Promise<Response>, extra: { timeoutMs?: number } = {}) {
  const clock = new FixedClock(new Date("2026-12-03T10:00:00Z"));
  const auth = new AppSessionAuthenticator({
    appUrl: "http://backend:4001/",
    tenantId: TEST_TENANT,
    chatBridgeSecret: BRIDGE,
    fetchImpl,
    clock,
    ...extra,
  });
  return { auth, clock };
}

describe("AppSessionAuthenticator", () => {
  it("asks the application's /api/me with the person's cookie and the bridge header", async () => {
    const a = app(() => me({ id: "u-ada", email: "Ada@Example.com", name: "Ada" }));
    const { auth } = make(a.fetchImpl);
    const r = await auth.authenticate({ cookie: COOKIE });
    expect(r.ok && r.value).toMatchObject({
      tenantId: TEST_TENANT, subjectId: "u-ada", email: "ada@example.com", scopes: [],
    });
    expect(a.calls).toHaveLength(1);
    expect(a.calls[0]?.url).toBe("http://backend:4001/api/me");
    expect(a.calls[0]?.headers["cookie"]).toBe(COOKIE);
    const bridge = a.calls[0]?.headers["x-chat-bridge"] ?? "";
    const claims = JSON.parse(Buffer.from(bridge.split(".")[0] ?? "", "base64url").toString()) as Record<string, unknown>;
    expect(claims).toMatchObject({ aud: "bridge" });
    expect(typeof claims["jti"]).toBe("string");
  });

  it("refuses with no session cookie, without asking the application", async () => {
    const a = app(() => me({ id: "u" }));
    const { auth } = make(a.fetchImpl);
    for (const headers of [{}, { cookie: "" }, { cookie: "theme=dark" }, { authorization: "Bearer x" }]) {
      const r = await auth.authenticate(headers);
      expect(!r.ok && r.error.kind).toBe("unauthorized");
    }
    expect(a.calls).toEqual([]);
  });

  it.each([401, 403])("a %i (signed out, or deactivated) is unauthorized", async (status) => {
    const { auth } = make(app(() => new Response("{}", { status })).fetchImpl);
    const r = await auth.authenticate({ cookie: COOKIE });
    expect(!r.ok && r.error.kind).toBe("unauthorized");
  });

  it.each([500, 502, 503, 429])("F-E: a %i is unavailable, never signed out", async (status) => {
    const { auth } = make(app(() => new Response("x", { status })).fetchImpl);
    const r = await auth.authenticate({ cookie: COOKIE });
    expect(!r.ok && r.error.kind).toBe("unavailable");
  });

  it("F-E: a refused connection or a timeout is unavailable", async () => {
    const refused = make(async () => { throw new TypeError("fetch failed"); });
    const r1 = await refused.auth.authenticate({ cookie: COOKIE });
    expect(!r1.ok && r1.error.kind).toBe("unavailable");

    const hung = make(() => new Promise<Response>(() => undefined), { timeoutMs: 20 });
    const r2 = await hung.auth.authenticate({ cookie: COOKIE });
    expect(!r2.ok && r2.error.kind).toBe("unavailable");
  });

  it("an answer that names nobody is unauthorized", async () => {
    const { auth } = make(app(() => me(null)).fetchImpl);
    const r = await auth.authenticate({ cookie: COOKIE });
    expect(!r.ok && r.error.kind).toBe("unauthorized");
  });

  it("D5: a good answer is reused for 30 s, then checked again", async () => {
    const a = app(() => me({ id: "u-ada", email: "ada@example.com" }));
    const { auth, clock } = make(a.fetchImpl);
    await auth.authenticate({ cookie: COOKIE });
    clock.advance(29_000);
    await auth.authenticate({ cookie: COOKIE });
    expect(a.calls).toHaveLength(1);
    clock.advance(2_000);
    await auth.authenticate({ cookie: COOKIE });
    expect(a.calls).toHaveLength(2);
  });

  it("D5: a refusal is never cached, and a deactivation lands after the cache lifetime", async () => {
    let status = 200;
    const a = app(() => (status === 200 ? me({ id: "u-ada" }) : new Response("{}", { status })));
    const { auth, clock } = make(a.fetchImpl);
    expect((await auth.authenticate({ cookie: COOKIE })).ok).toBe(true);
    status = 401;
    clock.advance(31_000);
    expect((await auth.authenticate({ cookie: COOKIE })).ok).toBe(false);
    expect((await auth.authenticate({ cookie: COOKIE })).ok).toBe(false);
    expect(a.calls).toHaveLength(3);
  });

  it("keeps two people's sessions apart", async () => {
    let next = "u-1";
    const a = app(() => me({ id: next }));
    const { auth } = make(a.fetchImpl);
    const one = await auth.authenticate({ cookie: "x.session_token=one" });
    next = "u-2";
    const two = await auth.authenticate({ cookie: "x.session_token=two" });
    expect(one.ok && one.value.subjectId).toBe("u-1");
    expect(two.ok && two.value.subjectId).toBe("u-2");
  });

  it("I-7: refuses to be built without a uuid tenant", () => {
    expect(() => new AppSessionAuthenticator({ appUrl: "http://a", tenantId: "acme" }))
      .toThrowError(/uuid/);
  });
});

describe("loadAuthConfig: AUTH_MODE=appwithai", () => {
  const ENV = {
    AUTH_MODE: "appwithai",
    NODE_ENV: "production",
    APPWITHAI_APP_URL: "http://backend:4001",
    APPWITHAI_TENANT_ID: TEST_TENANT,
    CHAT_BRIDGE_SECRET: BRIDGE,
  };

  it("is allowed in production and builds the session authenticator", () => {
    const config = loadAuthConfig(ENV);
    expect(config).toMatchObject({ mode: "appwithai", cacheTtlMs: 30_000, timeoutMs: 3000 });
    expect(createAuthenticator(config)).toBeInstanceOf(AppSessionAuthenticator);
  });

  it("needs the application's URL and a uuid tenant", () => {
    expect(() => loadAuthConfig({ ...ENV, APPWITHAI_APP_URL: "" })).toThrowError(/invalid authentication/);
    expect(() => loadAuthConfig({ ...ENV, APPWITHAI_TENANT_ID: "acme" })).toThrowError(/invalid authentication/);
  });
});
