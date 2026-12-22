import { afterEach, describe, expect, it } from "vitest";
import { TEST_AGENT, TEST_TENANT, TestAuthenticator, fakeAuthContext } from "@lap/agent-domain/testing";
import { nullLogger } from "@lap/shared-kernel";
import { AgentApi } from "./server.js";

/**
 * ADR-0014 through the Agent API: the principal a connector acts for is the verified identity,
 * never the request body (I-7, I-8), and each service reaches only its own upstream (F2).
 */
let api: AgentApi | undefined;
let seen: { url: string; body: string; headers: Headers }[] = [];

const fakeFetch = async (url: string, init: RequestInit): Promise<Response> => {
  seen.push({ url, body: String(init.body ?? ""), headers: new Headers(init.headers) });
  if (url.endsWith("/api/chat/delegate")) {
    return Response.json({ setCookie: ["crm_app.session_token=abc; Path=/"], expiresAt: 4_102_444_800_000 });
  }
  return Response.json({ data: [{ table_name: "bus_account", name: "Account", description: "" }] });
};

async function start(): Promise<string> {
  seen = [];
  api = new AgentApi({
    authenticator: new TestAuthenticator(new Map([
      ["ada", fakeAuthContext({ tenantId: TEST_TENANT, subjectId: "sub-ada", email: "ada@example.com" })],
      ["anon", fakeAuthContext({ tenantId: TEST_TENANT, subjectId: "sub-anon" })],
    ])),
    logger: nullLogger,
    shippingApiKey: "SHIPPING-KEY",
    appwithai: {
      appUrl: "http://app.test", tenantId: TEST_TENANT,
      mobileBridgeSecret: "mobile-secret-0123456789abcdef0123456789",
    },
    fetchImpl: fakeFetch,
  });
  return `http://127.0.0.1:${await api.listen(0)}`;
}

afterEach(async () => {
  await api?.close();
  api = undefined;
});

const fetchData = (base: string, token: string, body: Record<string, unknown>) =>
  fetch(`${base}/api/v1/data/fetch`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ agentId: TEST_AGENT, arguments: {}, ...body }),
  });

function delegatedSubject(): string | undefined {
  const delegate = seen.find((s) => s.url.endsWith("/api/chat/delegate"));
  if (delegate === undefined) return undefined;
  const assertion = (JSON.parse(delegate.body) as { assertion: string }).assertion;
  const claims = JSON.parse(Buffer.from(assertion.split(".")[0] ?? "", "base64url").toString()) as { sub: string };
  return claims.sub;
}

describe("Agent API → AppWithAI", () => {
  it("acts as the verified e-mail, whatever the body claims", async () => {
    const base = await start();
    const res = await fetchData(base, "ada", {
      service: "appwithai", operation: "list_entities",
      arguments: { email: "boss@example.com", principal: { email: "boss@example.com" } },
    });
    expect(res.status).toBe(200);
    expect(delegatedSubject()).toBe("ada@example.com");
  });

  it("refuses a caller with no verified e-mail, without calling the product", async () => {
    const base = await start();
    const res = await fetchData(base, "anon", { service: "appwithai", operation: "list_entities" });
    expect(res.status).toBe(401);
    expect(seen).toEqual([]);
  });

  it("serves shipping only from an upstream it was given, and never sends its key to AppWithAI", async () => {
    const base = await start();
    const shipping = await fetchData(base, "ada", {
      service: "shipping", operation: "get_container", arguments: { containerNo: "MSCU1234567" },
    });
    // This deployment names no shipping service: a real application is never answered with the
    // fixture's example containers (ADR-0018), and AppWithAI is not asked in its place.
    expect(shipping.status).toBe(404);
    expect(seen).toEqual([]);
    await fetchData(base, "ada", { service: "appwithai", operation: "list_entities" });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((s) => s.headers.get("authorization") === null)).toBe(true);
  });
});

describe("Agent API → saving an edit (ADR-0017)", () => {
  const update = (base: string, token: string, body: Record<string, unknown>) =>
    fetch(`${base}/api/v1/data/update`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ agentId: TEST_AGENT, arguments: {}, ...body }),
    });

  it("refuses a save sent down the read path, before the product is asked", async () => {
    const base = await start();
    const res = await fetchData(base, "ada", {
      service: "appwithai", operation: "update_record",
      arguments: { entity: "Account", id: "acc-1", version: 1, changes: { Name: "x" } },
    });
    expect(res.status).toBe(403);
    expect(seen.some((s) => !s.url.endsWith("/api/chat/delegate") && !s.url.includes("/sys/"))).toBe(false);
  });

  it("refuses a read sent down the save path", async () => {
    const base = await start();
    const res = await update(base, "ada", { service: "appwithai", operation: "list_entities" });
    expect(res.status).toBe(403);
  });

  it("reaches the connector on the save path, which refuses an empty save without asking the product", async () => {
    const base = await start();
    const res = await update(base, "ada", {
      service: "appwithai", operation: "update_record",
      arguments: { entity: "Account", id: "acc-1", version: 1, changes: {} },
    });
    // Nothing to save is the connector's refusal — the route reached it, as Ada.
    expect(res.status).toBe(400);
    expect(delegatedSubject()).toBeUndefined();
  });
});
