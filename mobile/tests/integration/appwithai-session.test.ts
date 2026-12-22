import { afterEach, describe, expect, it } from "vitest";
import { AppSessionAuthenticator } from "@lap/auth";
import { FixedClock, nullLogger } from "@lap/shared-kernel";
import { AgentApi } from "../../services/agent-api/src/server.js";
import { InMemoryServerStore } from "../../services/agent-api/src/store.js";
import { appSessionClient, ensureAppSession } from "../../apps/web/src/platform/appSession.js";
import { FakeAppWithAI } from "../support/appwithai-products.js";

/**
 * ADR-0015 end to end, without a browser: a person signs in with the application's own password,
 * the device asks the agent API who it is, and the agent API checks the cookie at the
 * application's /api/me. The application is the protocol-faithful fake (ADR-0014).
 */

const TENANT = "0b0a1d7e-5c1a-4f7e-9a51-2a9f3c6c2d10";
const CHAT = "chat-bridge-secret-0123456789abcdef0123456789";
const MOBILE = "mobile-bridge-secret-0123456789abcdef0123456";

let api: AgentApi | undefined;
afterEach(async () => { await api?.close(); api = undefined; });

async function deployment() {
  const products = new FakeAppWithAI({
    mobileBridgeSecret: MOBILE,
    chatBridgeSecret: CHAT,
    people: {
      "ada@example.com": { name: "Ada", roles: ["Accounts Payable"], id: "u-ada" },
      "bob@example.com": { name: "Bob", roles: [], id: "u-bob" },
    },
  });
  const clock = new FixedClock(new Date());
  api = new AgentApi({
    logger: nullLogger,
    store: new InMemoryServerStore(),
    authenticator: new AppSessionAuthenticator({
      appUrl: "http://app.test", tenantId: TENANT, chatBridgeSecret: CHAT,
      fetchImpl: products.fetch, clock,
    }),
  });
  const base = `http://127.0.0.1:${await api.listen(0)}`;

  // The phone's origin: /api/auth/* goes to the application, everything else to agent-api — what
  // deploy/nginx does. The cookie jar is the browser's.
  let jar = "";
  const phone = async (url: string, init: RequestInit): Promise<Response> => {
    const path = new URL(url, "https://m.test").pathname;
    const headers = new Headers(init.headers);
    if (jar !== "") headers.set("cookie", jar);
    if (path.startsWith("/api/auth/")) {
      const res = await products.fetch(`http://app.test${path}`, { ...init, headers });
      const set = res.headers.get("set-cookie");
      if (set !== null) jar = set.split(";")[0] ?? "";
      return res;
    }
    return fetch(`${base}${path}`, { ...init, headers });
  };
  return { products, clock, phone, client: appSessionClient({ apiBase: "", fetchImpl: phone }) };
}

describe("AUTH_MODE=appwithai (ADR-0015)", () => {
  it("signs in with the application's password; the agent API then knows who it is", async () => {
    const d = await deployment();
    expect(await d.client.check()).toEqual({ kind: "signed_out" });
    expect(await d.client.signIn("ada@example.com", "wrong")).toMatchObject({ ok: false });
    expect(await d.client.signIn("ada@example.com", "pw")).toEqual({ ok: true });
    expect(await d.client.check()).toEqual({ kind: "signed_in", subjectId: "u-ada", email: "ada@example.com" });
    // The check carried the bridge header, so chat-only mode did not refuse it.
    expect(d.products.requests.filter((r) => r.endsWith("/me"))).toHaveLength(1);
  });

  it("D4/D5: a deactivated person is signed out within the cache lifetime", async () => {
    const d = await deployment();
    await d.client.signIn("ada@example.com", "pw");
    expect((await d.client.check()).kind).toBe("signed_in");
    d.products.setActive("ada@example.com", false);
    expect((await d.client.check()).kind).toBe("signed_in");   // still inside 30 s
    d.clock.advance(31_000);
    expect(await d.client.check()).toEqual({ kind: "signed_out" });
  });

  it("F-E: an application outage reads as unreachable, never as signed out", async () => {
    const d = await deployment();
    await d.client.signIn("ada@example.com", "pw");
    d.products.outage = 503;
    expect(await d.client.check()).toEqual({ kind: "unreachable" });
  });

  it("the device flow: deactivated after a sign-in, the device wipes and asks again", async () => {
    const d = await deployment();
    await d.client.signIn("bob@example.com", "pw");
    d.products.setActive("bob@example.com", false);
    let wiped = 0;
    let remembered: string | undefined = "u-bob";
    const shown: (string | undefined)[] = [];
    const outcome = await ensureAppSession(
      d.client,
      { get: () => remembered, set: (s) => { remembered = s; }, clear: () => { remembered = undefined; } },
      ({ error, busy, submit }) => {
        if (busy) return;
        shown.push(error);
        setTimeout(() => submit("ada@example.com", "pw"), 0);
      },
      async () => { wiped++; },
    );
    expect(wiped).toBe(1);
    expect(outcome).toEqual({ subjectId: "u-ada", offline: false });
    expect(remembered).toBe("u-ada");
  });
});
