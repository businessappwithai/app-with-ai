import { describe, expect, it } from "vitest";
import { HttpShapeTransport, ProxiedShapeTransport, type ShapeRequest } from "./transport.js";

const TENANT = "11111111-1111-7111-8111-111111111111";
const AGENT = "22222222-2222-7222-8222-222222222222";

const REQUEST: ShapeRequest = {
  name: "agent_memory", tenantId: TENANT, agentId: AGENT,
  table: "agent_memory", where: `tenant_id = '${TENANT}'`, offset: "-1", live: false,
};

interface Sent { url: URL; headers: Record<string, string> }

function fakeFetch(respond: () => Response, sent: Sent[] = []): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    sent.push({ url: new URL(url), headers: (init?.headers ?? {}) as Record<string, string> });
    return respond();
  }) as unknown as typeof fetch;
}

const upToDate = () => new Response(JSON.stringify([{ headers: { control: "up-to-date" } }]), {
  headers: { "electric-offset": "7_0", "electric-handle": "h.sig" },
});

describe("ProxiedShapeTransport (ADR-0011)", () => {
  it("names the shape and the agent, and sends no table or predicate", async () => {
    const sent: Sent[] = [];
    const transport = new ProxiedShapeTransport("http://api.test", 1000, fakeFetch(upToDate, sent));
    await transport.fetchShape({ ...REQUEST, offset: "5_0", handle: "h.sig", live: true });

    const { url } = sent[0] as Sent;
    expect(url.pathname).toBe("/api/v1/shapes/agent_memory");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      agentId: AGENT, offset: "5_0", handle: "h.sig", live: "true",
    });
    expect(url.search).not.toContain("where");
    expect(url.search).not.toContain("table");
  });

  it("sends a fresh bearer token every request, and the dev tenant header", async () => {
    const sent: Sent[] = [];
    let n = 0;
    const transport = new ProxiedShapeTransport(
      "http://api.test", 1000, fakeFetch(upToDate, sent), async () => `tok-${(n += 1)}`);
    await transport.fetchShape(REQUEST);
    await transport.fetchShape(REQUEST);
    expect(sent.map((s) => s.headers["authorization"])).toEqual(["Bearer tok-1", "Bearer tok-2"]);
    expect(sent[0]?.headers["x-tenant-id"]).toBe(TENANT);
  });

  it("sends no Authorization header without a token provider", async () => {
    const sent: Sent[] = [];
    await new ProxiedShapeTransport("http://api.test", 1000, fakeFetch(upToDate, sent))
      .fetchShape(REQUEST);
    expect(sent[0]?.headers["authorization"]).toBeUndefined();
  });

  it("returns the signed handle and offset for the next request", async () => {
    const res = await new ProxiedShapeTransport("http://api.test", 1000, fakeFetch(upToDate))
      .fetchShape(REQUEST);
    expect(res).toMatchObject({ offset: "7_0", handle: "h.sig", upToDate: true, mustRefetch: false });
  });

  it.each([[401], [403]])("reports a %i as unauthorized, not as an outage", async (status) => {
    const transport = new ProxiedShapeTransport(
      "http://api.test", 1000, fakeFetch(() => new Response("{}", { status })));
    await expect(transport.fetchShape(REQUEST))
      .rejects.toMatchObject({ kind: "unauthorized", invariant: "I-7" });
  });

  it("treats a 409 as an instruction to refetch", async () => {
    const transport = new ProxiedShapeTransport(
      "http://api.test", 1000, fakeFetch(() => new Response("[]", { status: 409 })));
    expect(await transport.fetchShape(REQUEST)).toMatchObject({ mustRefetch: true, offset: "-1" });
  });

  it("fails as unauthorized without sending when the token provider fails", async () => {
    const sent: Sent[] = [];
    const transport = new ProxiedShapeTransport(
      "http://api.test", 1000, fakeFetch(upToDate, sent), async () => { throw new Error("signed out"); });
    await expect(transport.fetchShape(REQUEST)).rejects.toMatchObject({ kind: "unauthorized" });
    expect(sent).toHaveLength(0);
  });

  it("maps a 503 from the server (sync unavailable) to unavailable", async () => {
    const transport = new ProxiedShapeTransport(
      "http://api.test", 1000, fakeFetch(() => new Response("{}", { status: 503 })));
    await expect(transport.fetchShape(REQUEST)).rejects.toMatchObject({ kind: "unavailable" });
  });
});

describe("shape response parsing (shared by both transports)", () => {
  for (const [label, make] of [
    ["proxied", (f: typeof fetch) => new ProxiedShapeTransport("http://x", 1000, f)],
    ["direct", (f: typeof fetch) => new HttpShapeTransport("http://x", 1000, f)],
  ] as const) {
    it(`${label}: an empty 204 from a long poll is an up-to-date no-op`, async () => {
      const t = make(fakeFetch(() => new Response(null, {
        status: 204, headers: { "electric-offset": "9_0", "electric-handle": "h" },
      })));
      expect(await t.fetchShape({ ...REQUEST, live: true })).toEqual({
        messages: [], offset: "9_0", handle: "h", upToDate: true, mustRefetch: false,
      });
    });

    it(`${label}: a non-JSON body (a captive portal's HTML) is an outage, not a crash`, async () => {
      const t = make(fakeFetch(() => new Response("<html>sign in</html>")));
      await expect(t.fetchShape(REQUEST)).rejects.toMatchObject({ kind: "unavailable" });
    });

    it(`${label}: parses inserts, updates, deletes and ignores malformed messages`, async () => {
      const t = make(fakeFetch(() => new Response(JSON.stringify([
        { key: "1", value: { id: "a" }, headers: { operation: "insert" } },
        { key: "2", value: { id: "b" }, headers: { operation: "delete" } },
        { key: "3", value: { id: "c" }, headers: { operation: "truncate" } },
        { value: { id: "d" }, headers: { operation: "insert" } },
        { headers: { control: "up-to-date" } },
      ]))));
      const res = await t.fetchShape(REQUEST);
      expect(res.messages.map((m) => m.operation)).toEqual(["insert", "delete"]);
      expect(res.upToDate).toBe(true);
    });
  }
});
