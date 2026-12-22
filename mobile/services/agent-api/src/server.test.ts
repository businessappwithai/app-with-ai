import { afterEach, describe, expect, it } from "vitest";
import type { Authenticator } from "@lap/agent-domain";
import {
  TEST_AGENT, TestAuthenticator, fakeAuthContext, fakeMemory,
} from "@lap/agent-domain/testing";
import { TestIssuer } from "@lap/auth/testing";
import { nullLogger } from "@lap/shared-kernel";
import { AgentApi } from "./server.js";
import { InMemoryServerStore } from "./store.js";

const TENANT_A = "11111111-1111-7111-8111-111111111111";
const TENANT_B = "99999999-9999-7999-8999-999999999999";

const tokens = () => new Map([
  ["token-a", fakeAuthContext({ tenantId: TENANT_A, subjectId: "alice" })],
  ["token-b", fakeAuthContext({ tenantId: TENANT_B, subjectId: "bob" })],
]);

let api: AgentApi | undefined;

async function start(authenticator: Authenticator): Promise<string> {
  api = new AgentApi({ authenticator, logger: nullLogger, store: new InMemoryServerStore() });
  return `http://127.0.0.1:${await api.listen(0)}`;
}

afterEach(async () => {
  await api?.close();
  api = undefined;
});

const memoryUrl = (base: string) => `${base}/api/v1/agents/${TEST_AGENT}/memory`;
const as = (token: string, extra: Record<string, string> = {}) => ({
  authorization: `Bearer ${token}`, "content-type": "application/json", ...extra,
});
const listMemory = async (base: string, headers: Record<string, string>) =>
  (await (await fetch(memoryUrl(base), { headers })).json() as { items: { key: string }[] }).items;

describe("Agent API authentication (ADR-0010, I-7)", () => {
  it("leaves /health open but nothing else", async () => {
    const base = await start(new TestAuthenticator(tokens()));
    expect((await fetch(`${base}/health`)).status).toBe(200);
    expect((await fetch(memoryUrl(base))).status).toBe(401);
  });

  it("answers an unauthenticated request with 401 and a Bearer challenge", async () => {
    const base = await start(new TestAuthenticator(tokens()));
    const res = await fetch(`${base}/api/v1/knowledge/search`, { method: "POST", body: "{}" });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe("Bearer");
    const body = await res.json() as { error: { kind: string; invariant: string } };
    expect(body.error).toMatchObject({ kind: "unauthorized", invariant: "I-7" });
  });

  it("ADR-0015: /api/v1/session says who the caller is, and 401 when nobody", async () => {
    const base = await start(new TestAuthenticator(tokens()));
    expect((await fetch(`${base}/api/v1/session`)).status).toBe(401);
    const res = await fetch(`${base}/api/v1/session`, { headers: as("token-a") });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ tenantId: TENANT_A, subjectId: "alice" });
  });

  it("rejects an unknown token", async () => {
    const base = await start(new TestAuthenticator(tokens()));
    expect((await fetch(memoryUrl(base), { headers: as("forged") })).status).toBe(401);
  });

  it("scopes data to the tenant in the token", async () => {
    const base = await start(new TestAuthenticator(tokens()));
    const save = await fetch(memoryUrl(base), {
      method: "POST", headers: as("token-a"), body: JSON.stringify(fakeMemory({ key: "secret" })),
    });
    expect(save.status).toBe(200);

    expect((await listMemory(base, as("token-a"))).map((m) => m.key)).toEqual(["secret"]);
    expect(await listMemory(base, as("token-b"))).toEqual([]);
  });

  it("does not let a header name a different tenant", async () => {
    const base = await start(new TestAuthenticator(tokens()));
    await fetch(memoryUrl(base), {
      method: "POST", headers: as("token-a"), body: JSON.stringify(fakeMemory({ key: "secret" })),
    });
    // B's token plus A's tenant header: the header is not an authority.
    expect(await listMemory(base, as("token-b", { "x-tenant-id": TENANT_A }))).toEqual([]);
  });

  it("does not let a request body write into another tenant", async () => {
    const base = await start(new TestAuthenticator(tokens()));
    // The body claims tenant B; the token says A, so the row must land in A.
    await fetch(memoryUrl(base), {
      method: "POST", headers: as("token-a"),
      body: JSON.stringify(fakeMemory({ tenantId: TENANT_B, key: "planted" })),
    });
    expect(await listMemory(base, as("token-b"))).toEqual([]);
    expect((await listMemory(base, as("token-a"))).map((m) => m.key)).toEqual(["planted"]);
  });

  it("authenticates before reading the body", async () => {
    const authenticator = new TestAuthenticator(tokens());
    const base = await start(authenticator);
    const huge = JSON.stringify({ text: "x".repeat(1_100_000) });
    const res = await fetch(`${base}/api/v1/knowledge/search`, { method: "POST", body: huge });
    // 401, not the 400 "request body too large" an anonymous caller could otherwise provoke.
    expect(res.status).toBe(401);
    expect(authenticator.seen).toHaveLength(1);
  });
});

describe("Agent API with real JWT verification", () => {
  async function jwtSetup() {
    const idp = await TestIssuer.create();
    return {
      idp,
      authenticator: idp.authenticator(),
      mint: (expiresIn: string | number, tenantId = TENANT_A) =>
        idp.mint({ tenantId, subject: "alice", expiresIn }),
    };
  }

  it("serves a caller whose token verifies, scoped to the token's tenant", async () => {
    const { authenticator, mint } = await jwtSetup();
    const base = await start(authenticator);
    const token = await mint("5m");
    await fetch(memoryUrl(base), {
      method: "POST", headers: as(token), body: JSON.stringify(fakeMemory({ key: "k" })),
    });
    expect((await listMemory(base, as(token))).map((m) => m.key)).toEqual(["k"]);
    expect(await listMemory(base, as(await mint("5m", TENANT_B)))).toEqual([]);
  });

  it("rejects an expired token with 401", async () => {
    const { authenticator, mint } = await jwtSetup();
    const base = await start(authenticator);
    const expired = await mint(Math.floor(Date.now() / 1000) - 3600);
    expect((await fetch(memoryUrl(base), { headers: as(expired) })).status).toBe(401);
  });

  it("answers 503, not 401, when the issuer's keys cannot be fetched (I-9)", async () => {
    const { idp, mint } = await jwtSetup();
    const down = idp.authenticator({
      keys: async () => { throw new Error("connect ECONNREFUSED"); },
    });
    const base = await start(down);
    const res = await fetch(memoryUrl(base), { headers: as(await mint("5m")) });
    expect(res.status).toBe(503);
    expect(res.headers.get("www-authenticate")).toBeNull();
  });
});
