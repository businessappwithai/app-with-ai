import { createServer, type IncomingHttpHeaders, type Server, type ServerResponse } from "node:http";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  TEST_AGENT, TestAuthenticator, fakeAuthContext,
} from "@lap/agent-domain/testing";
import { nullLogger } from "@lap/shared-kernel";
import { AgentApi } from "./server.js";
import { InMemoryServerStore } from "./store.js";
import { ShapeProxy, type ShapeProxyOptions } from "./ShapeProxy.js";
import { HandleBinder } from "./handleBinding.js";

const TENANT_A = "11111111-1111-7111-8111-111111111111";
const TENANT_B = "99999999-9999-7999-8999-999999999999";
const OTHER_AGENT = "33333333-3333-7333-8333-333333333333";
const KEY = "k".repeat(40);

interface Reply {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
  /** Never answer, to exercise timeouts and client aborts. */
  hang?: boolean;
}

interface Hit { params: URLSearchParams; headers: IncomingHttpHeaders }

/** A stand-in for Electric that records exactly what the proxy sends it. */
class StubElectric {
  hits: Hit[] = [];
  aborted = 0;
  reply: (hit: Hit) => Reply = () => ({
    headers: { "electric-handle": "abc-123", "electric-offset": "10_0", "electric-up-to-date": "" },
    body: JSON.stringify([{ headers: { control: "up-to-date" } }]),
  });
  private server: Server | undefined;
  url = "";

  async start(): Promise<void> {
    this.server = createServer((req, res: ServerResponse) => {
      const hit = { params: new URL(req.url ?? "/", "http://x").searchParams, headers: req.headers };
      this.hits.push(hit);
      res.on("close", () => { if (!res.writableFinished) this.aborted += 1; });
      const out = this.reply(hit);
      if (out.hang === true) return;
      res.writeHead(out.status ?? 200, { "content-type": "application/json", ...out.headers });
      res.end(out.body ?? "[]");
    });
    await new Promise<void>((r) => this.server?.listen(0, "127.0.0.1", r));
    const address = this.server.address();
    this.url = `http://127.0.0.1:${typeof address === "object" && address !== null ? address.port : 0}`;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = undefined;
    if (server === undefined) return;
    await new Promise<void>((r) => { server.close(() => r()); server.closeAllConnections(); });
  }
}

const tokens = () => new Map([
  ["token-a", fakeAuthContext({ tenantId: TENANT_A })],
  ["token-b", fakeAuthContext({ tenantId: TENANT_B })],
]);

let stub: StubElectric;
let api: AgentApi | undefined;

async function start(overrides: Partial<ShapeProxyOptions> | "unconfigured" = {}): Promise<string> {
  api = new AgentApi({
    authenticator: new TestAuthenticator(tokens()),
    logger: nullLogger,
    store: new InMemoryServerStore(),
    cors: { allowedOrigins: ["https://app.example"] },
    ...(overrides === "unconfigured" ? {} : {
      shapes: new ShapeProxy({
        upstreamUrl: stub.url, handleKey: KEY, logger: nullLogger, ...overrides,
      }),
    }),
  });
  return `http://127.0.0.1:${await api.listen(0)}`;
}

const as = (token: string, extra: Record<string, string> = {}) => ({
  authorization: `Bearer ${token}`, ...extra,
});

function get(base: string, path: string, headers: Record<string, string> = as("token-a"), init: RequestInit = {}) {
  return fetch(`${base}${path}`, { headers, ...init });
}

const AGENT_SCOPED = new Set(["agent_memory", "conversation"]);
/** Agent-scoped shapes carry an agentId; tenant-scoped ones must not (ADR-0011, I-8). */
const shape = (name = "agent_memory", query?: string) =>
  `/api/v1/shapes/${name}?${query ?? (AGENT_SCOPED.has(name) ? `agentId=${TEST_AGENT}` : "")}`;

beforeEach(async () => {
  stub = new StubElectric();
  await stub.start();
});
afterEach(async () => {
  await api?.close();
  api = undefined;
  await stub.stop();
});

describe("shape proxy: identity and shape selection (ADR-0011, I-7)", () => {
  it("refuses an unauthenticated request without touching Electric", async () => {
    const base = await start();
    const res = await get(base, shape(), {});
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe("Bearer");
    expect(stub.hits).toHaveLength(0);
  });

  it.each(["table", "where", "columns", "params", "subset__where", "replica", "secret", "source_secret"])(
    "rejects a client-supplied `%s` without forwarding anything",
    async (param) => {
      const base = await start();
      const res = await get(base, shape("agent_memory", `agentId=${TEST_AGENT}&${param}=x`));
      expect(res.status).toBe(400);
      const body = await res.json() as { error: { message: string; invariant: string } };
      expect(body.error.message).toContain(param);
      expect(body.error.invariant).toBe("I-7");
      expect(stub.hits).toHaveLength(0);
    },
  );

  it.each(["no_such_shape", "__proto__", "constructor", "toString"])("returns 404 for the shape name %s", async (name) => {
    const base = await start();
    expect((await get(base, shape(name))).status).toBe(404);
    expect(stub.hits).toHaveLength(0);
  });

  it("returns 400 for a malformed shape name", async () => {
    const base = await start();
    expect((await get(base, shape("%E0%A4%A", `agentId=${TEST_AGENT}`))).status).toBe(400);
    expect(stub.hits).toHaveLength(0);
  });

  it.each([
    ["missing agentId", ""],
    ["non-uuid agentId", "agentId=acme"],
    ["duplicate agentId", `agentId=${TEST_AGENT}&agentId=${OTHER_AGENT}`],
    ["bad offset", `agentId=${TEST_AGENT}&offset=1;DROP`],
    ["bad live", `agentId=${TEST_AGENT}&live=yes`],
    ["bad cursor", `agentId=${TEST_AGENT}&cursor=a%20b`],
    ["empty handle", `agentId=${TEST_AGENT}&handle=`],
  ])("returns 400 for %s", async (_name, query) => {
    const base = await start();
    expect((await get(base, `/api/v1/shapes/agent_memory?${query}`)).status).toBe(400);
    expect(stub.hits).toHaveLength(0);
  });

  it("builds the predicate from the verified tenant and forwards nothing else", async () => {
    const base = await start();
    const res = await get(base, shape("agent_memory", `agentId=${TEST_AGENT}&offset=-1`));
    expect(res.status).toBe(200);

    const [hit] = stub.hits;
    expect(hit?.params.get("table")).toBe("agent_memory");
    expect(hit?.params.get("where")).toBe(`tenant_id = '${TENANT_A}' AND agent_id = '${TEST_AGENT}'`);
    expect(hit?.params.get("offset")).toBe("-1");
    expect([...(hit?.params.keys() ?? [])].sort()).toEqual(["offset", "table", "where"]);
    // The caller's credential never crosses to Electric.
    expect(hit?.headers["authorization"]).toBeUndefined();
  });

  it("gives each tenant only its own predicate, whatever else the request says", async () => {
    const base = await start();
    await get(base, shape("conversation_turn"), as("token-b", { "x-tenant-id": TENANT_A }));
    const where = stub.hits[0]?.params.get("where") ?? "";
    expect(where).toBe(`tenant_id = '${TENANT_B}'`);
    expect(where).not.toContain(TENANT_A);
  });

  it("serves every shape in the catalogue from the verified tenant", async () => {
    const base = await start();
    for (const name of ["agent", "agent_type", "agent_memory", "conversation", "conversation_turn",
      "document_chunk", "local_business_cache"]) {
      expect((await get(base, shape(name))).status).toBe(200);
    }
    for (const hit of stub.hits) {
      const where = hit.params.get("where") ?? "";
      if (hit.params.get("table") !== "agent_type") expect(where).toContain(TENANT_A);
      expect(where).not.toContain(TENANT_B);
    }
  });

  it("forwards live, cursor and the server secret only as proxy-built parameters", async () => {
    const base = await start({ upstreamSecret: "s3cr3t" });
    const res = await get(base, shape("agent", "offset=5_0&live=true&cursor=c1"));
    const hit = stub.hits[0];
    expect(hit?.params.get("live")).toBe("true");
    expect(hit?.params.get("cursor")).toBe("c1");
    expect(hit?.params.get("secret")).toBe("s3cr3t");
    expect(JSON.stringify([...res.headers])).not.toContain("s3cr3t");
    expect(await res.text()).not.toContain("s3cr3t");
  });

  it("takes no agentId on a tenant-scoped shape, and needs one on an agent-scoped shape", async () => {
    const base = await start();
    const withAgent = await get(base, shape("conversation_turn", `agentId=${TEST_AGENT}`));
    expect(withAgent.status).toBe(400);
    expect((await withAgent.json() as { error: { message: string } }).error.message)
      .toContain("tenant-scoped");
    expect((await get(base, shape("agent_memory", ""))).status).toBe(400);
    expect(stub.hits).toHaveLength(0);
  });

  it("serves a tenant-scoped shape with no agent, and binds its handle without one", async () => {
    const base = await start();
    const first = await get(base, shape("conversation_turn"));
    const handle = first.headers.get("electric-handle") ?? "";
    expect(stub.hits[0]?.params.get("where")).toBe(`tenant_id = '${TENANT_A}'`);

    await get(base, shape("conversation_turn", `offset=10_0&handle=${handle}`));
    expect(stub.hits[1]?.params.get("handle")).toBe("abc-123");
    // The same handle is not valid for a different shape, even a tenant-scoped one.
    const other = await get(base, shape("document_chunk", `offset=10_0&handle=${handle}`));
    expect(other.status).toBe(409);
  });

  it("answers 503 when sync is not configured", async () => {
    const base = await start("unconfigured");
    const res = await get(base, shape());
    expect(res.status).toBe(503);
    expect(stub.hits).toHaveLength(0);
  });
});

describe("shape proxy: handle binding", () => {
  async function firstHandle(base: string, token = "token-a", name = "agent_memory", agent = TEST_AGENT) {
    const res = await get(base, shape(name, `agentId=${agent}`), as(token));
    return res.headers.get("electric-handle") ?? "";
  }

  it("signs the handle it hands out and unwraps it on the way back", async () => {
    const base = await start();
    const handle = await firstHandle(base);
    expect(handle).toMatch(/^abc-123\.[A-Za-z0-9_-]{43}$/);

    await get(base, shape("agent_memory", `agentId=${TEST_AGENT}&offset=10_0&handle=${handle}`));
    expect(stub.hits[1]?.params.get("handle")).toBe("abc-123");
  });

  it("answers 409 must-refetch, without touching Electric, for a handle issued to another tenant", async () => {
    const base = await start();
    const handleA = await firstHandle(base, "token-a");
    const hitsBefore = stub.hits.length;

    const res = await get(base, shape("agent_memory", `agentId=${TEST_AGENT}&offset=10_0&handle=${handleA}`), as("token-b"));
    expect(res.status).toBe(409);
    expect(res.headers.get("electric-handle")).toBeNull();
    expect(await res.json()).toEqual([{ headers: { control: "must-refetch" } }]);
    expect(stub.hits).toHaveLength(hitsBefore);
  });

  it.each([
    ["a handle from a different shape", (h: string) => ({ h, name: "conversation" })],
    ["a handle from a different agent", (h: string) => ({ h, agent: OTHER_AGENT })],
    ["an unsigned handle", () => ({ h: "abc-123" })],
    ["a tampered signature", (h: string) => ({ h: `${h.slice(0, -1)}${h.endsWith("A") ? "B" : "A"}` })],
    ["a signature of the wrong length", (h: string) => ({ h: `${h}x` })],
    ["a bare dot", () => ({ h: "." })],
    ["a handle with the signature stripped", (h: string) => ({ h: h.slice(0, h.lastIndexOf(".") + 1) })],
  ])("treats %s as a refetch and never forwards it", async (_name, mutate) => {
    const base = await start();
    const handle = await firstHandle(base);
    const hitsBefore = stub.hits.length;
    const { h, name = "agent_memory", agent = TEST_AGENT } = mutate(handle) as { h: string; name?: string; agent?: string };

    const res = await get(base, shape(name, `agentId=${agent}&offset=10_0&handle=${encodeURIComponent(h)}`));
    expect(res.status).toBe(409);
    expect(stub.hits).toHaveLength(hitsBefore);
  });

  it("wraps the new handle on an upstream 409 so the device can restart cleanly", async () => {
    const base = await start();
    stub.reply = () => ({ status: 409, headers: { "electric-handle": "fresh-9" }, body: "[]" });
    const res = await get(base, shape());
    expect(res.status).toBe(409);
    expect(res.headers.get("electric-handle")).toMatch(/^fresh-9\./);
  });

  it("binds to the key: a handle signed under another key is refused", async () => {
    const base = await start();
    const stranger = new HandleBinder("z".repeat(40)).bind(
      { tenantId: TENANT_A, shape: "agent_memory", agentId: TEST_AGENT }, "abc-123");
    const res = await get(base, shape("agent_memory", `agentId=${TEST_AGENT}&handle=${stranger}`));
    expect(res.status).toBe(409);
    expect(stub.hits).toHaveLength(0);
  });
});

describe("shape proxy: responses", () => {
  it("passes only the shape headers and marks the response private", async () => {
    const base = await start();
    stub.reply = () => ({
      headers: {
        "electric-handle": "abc-123", "electric-offset": "10_0", "electric-schema": "{\"id\":{}}",
        "electric-cursor": "c9", "electric-up-to-date": "",
        "set-cookie": "sid=1", etag: "\"x\"", "x-powered-by": "electric", server: "internal-7",
        "cache-control": "public, max-age=600",
      },
      body: "[]",
    });
    const res = await get(base, shape(), { ...as("token-a"), origin: "https://app.example" });

    expect(res.headers.get("electric-offset")).toBe("10_0");
    expect(res.headers.get("electric-schema")).toBe("{\"id\":{}}");
    expect(res.headers.get("electric-cursor")).toBe("c9");
    expect(res.headers.has("electric-up-to-date")).toBe(true);
    for (const leaked of ["set-cookie", "etag", "x-powered-by", "server"]) {
      expect(res.headers.has(leaked), leaked).toBe(false);
    }
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    // CORS varies on Origin, the proxy on Authorization: both must survive (a cache keys on both).
    expect(res.headers.get("vary")).toBe("Origin, Authorization");
    expect(res.headers.get("access-control-expose-headers")).toContain("electric-handle");
  });

  it("passes the body through unchanged", async () => {
    const base = await start();
    const rows = JSON.stringify([{ key: "k", value: { id: "1" }, headers: { operation: "insert" } }]);
    stub.reply = () => ({ headers: { "electric-handle": "h" }, body: rows });
    expect(await (await get(base, shape())).text()).toBe(rows);
  });

  it.each([[500], [502], [400], [401], [404]])("reports an upstream %i as 503, not as the caller's error", async (status) => {
    const base = await start();
    stub.reply = () => ({ status, body: "{\"error\":\"internal detail\"}" });
    const res = await get(base, shape());
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain("internal detail");
  });

  it("reports an unreachable Electric as 503", async () => {
    const base = await start();
    await stub.stop();
    expect((await get(base, shape())).status).toBe(503);
  });

  it("reports a slow Electric as 504 and honours the long-poll bound", async () => {
    const base = await start({ timeoutMs: 80, liveTimeoutMs: 120 });
    stub.reply = () => ({ hang: true });
    expect((await get(base, shape())).status).toBe(504);
    expect((await get(base, shape("agent_memory", `agentId=${TEST_AGENT}&live=true`))).status).toBe(504);
  });

  it("cancels the upstream request when the device disconnects", async () => {
    const base = await start({ timeoutMs: 5000, liveTimeoutMs: 5000 });
    stub.reply = () => ({ hang: true });
    const abort = new AbortController();
    const pending = get(base, shape("agent_memory", `agentId=${TEST_AGENT}&live=true`), as("token-a"), {
      signal: abort.signal,
    }).catch(() => "aborted");
    while (stub.hits.length === 0) await new Promise((r) => setTimeout(r, 5));
    abort.abort();
    expect(await pending).toBe("aborted");
    for (let i = 0; i < 100 && stub.aborted === 0; i += 1) await new Promise((r) => setTimeout(r, 10));
    expect(stub.aborted).toBe(1);
  });
});

describe("HandleBinder", () => {
  const scope = { tenantId: TENANT_A, shape: "agent", agentId: TEST_AGENT };

  it("requires a key of at least 32 characters", () => {
    expect(() => new HandleBinder("short")).toThrowError(/at least 32/);
  });

  it("round-trips, including handles that contain dots", () => {
    const binder = new HandleBinder(KEY);
    for (const handle of ["1-2", "a.b.c", "x"]) {
      expect(binder.unbind(scope, binder.bind(scope, handle))).toBe(handle);
    }
  });

  it("changes with every field of the scope", () => {
    const binder = new HandleBinder(KEY);
    const token = binder.bind(scope, "h");
    expect(binder.unbind({ ...scope, tenantId: TENANT_B }, token)).toBeUndefined();
    expect(binder.unbind({ ...scope, shape: "conversation" }, token)).toBeUndefined();
    expect(binder.unbind({ ...scope, agentId: OTHER_AGENT }, token)).toBeUndefined();
  });
});
