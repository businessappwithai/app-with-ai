import { afterEach, describe, expect, it } from "vitest";
import { TEST_AGENT, TEST_TENANT, TestAuthenticator, fakeAuthContext, fakeMemory } from "@lap/agent-domain/testing";
import { nullLogger } from "@lap/shared-kernel";
import { AgentApi } from "./server.js";
import { InMemoryServerStore } from "./store.js";

let api: AgentApi | undefined;
let store: InMemoryServerStore;
afterEach(async () => { await api?.close(); api = undefined; });

async function start(): Promise<string> {
  store = new InMemoryServerStore();
  api = new AgentApi({
    authenticator: new TestAuthenticator(new Map([
      ["alice", fakeAuthContext({ tenantId: TEST_TENANT, subjectId: "alice" })],
      ["bob", fakeAuthContext({ tenantId: TEST_TENANT, subjectId: "bob" })],
    ])),
    logger: nullLogger, store,
  });
  return `http://127.0.0.1:${await api.listen(0)}`;
}
const MEMORY = `/api/v1/agents/${TEST_AGENT}/memory`;
const send = (base: string, token: string, path: string, body?: unknown) => fetch(`${base}${path}`, {
  method: body === undefined ? "GET" : "POST",
  headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});
const mine = (extra = {}) => fakeMemory({ scope: "user", subjectType: undefined, subjectId: undefined, ...extra });

describe("user-scoped memory belongs to the verified subject (I-8)", () => {
  it("fills in the subject from the token when the body omits it", async () => {
    const base = await start();
    expect((await send(base, "alice", MEMORY, mine())).status).toBe(200);
    const [saved] = await store.queryMemory({ tenantId: TEST_TENANT, agentId: TEST_AGENT });
    expect(saved).toMatchObject({ scope: "user", subjectId: "alice", subjectType: "user" });
  });

  it("refuses a write that names another user", async () => {
    const base = await start();
    const res = await send(base, "alice", MEMORY, mine({ subjectId: "bob" }));
    expect(res.status).toBe(403);
    expect(await store.queryMemory({ tenantId: TEST_TENANT, agentId: TEST_AGENT })).toEqual([]);
  });

  it("refuses a device push of another user's row, and stamps the pusher as the actor", async () => {
    const base = await start();
    const row = { agent_id: TEST_AGENT, scope: "user", subject_id: "bob", key: "k", value: "v" };
    const push = (payload: unknown) => send(base, "alice", "/api/v1/sync/push", {
      entity: "agent_memory", entityId: fakeMemory().id, operation: "insert", payload,
    });
    expect((await push(row)).status).toBe(403);
    expect((await push({ ...row, subject_id: undefined })).status).toBe(200);
    expect(store.deviceWrites[0]).toMatchObject({ actor: "alice", payload: { subject_id: "alice" } });
  });

  it("hides one user's facts from another, in both read routes", async () => {
    const base = await start();
    await send(base, "alice", MEMORY, mine({ key: "alice-secret" }));
    await send(base, "bob", MEMORY, mine({ id: "66666666-6666-7666-8666-666666666666", key: "bob-note" }));
    await send(base, "alice", MEMORY, fakeMemory({ id: "77777777-7777-7777-8777-777777777777", key: "shared-caller" }));

    const keys = async (res: Response) =>
      ((await res.json()) as { items: { key: string }[] }).items.map((i) => i.key).sort();
    expect(await keys(await send(base, "bob", MEMORY))).toEqual(["bob-note", "shared-caller"]);
    expect(await keys(await send(base, "bob", `${MEMORY}/query`, {}))).toEqual(["bob-note", "shared-caller"]);
    // Asking for another user's scope is refused; asking for one's own returns only one's own.
    expect((await send(base, "bob", `${MEMORY}/query`, { scope: "user", subjectId: "alice" })).status).toBe(403);
    expect(await keys(await send(base, "bob", `${MEMORY}/query`, { scope: "user" }))).toEqual(["bob-note"]);
  });
});

describe("security headers", () => {
  it("are on success, error, preflight and 404 responses", async () => {
    const base = await start();
    for (const res of [
      await fetch(`${base}/health`),
      await send(base, "nobody", MEMORY),
      await fetch(`${base}/nope`, { headers: { authorization: "Bearer alice" } }),
      await fetch(`${base}${MEMORY}`, { method: "OPTIONS" }),
    ]) {
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
      expect(res.headers.get("strict-transport-security")).toContain("max-age=");
      expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      expect(res.headers.get("cache-control")).toBe("no-store");
    }
  });
});
