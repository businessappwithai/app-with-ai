import { describe, expect, it } from "vitest";
import { DefaultNetworkMonitor } from "@lap/sync";
import { watchRecovery, withReachability } from "./reachability.js";

const reply = (status: number) => (async () => new Response("", { status })) as unknown as typeof fetch;
const fail = (name = "TypeError") => (async () => {
  throw Object.assign(new Error("Failed to fetch"), { name });
}) as unknown as typeof fetch;

describe("withReachability", () => {
  it("marks the link degraded when the server cannot be reached, and restores it on the next answer", async () => {
    const net = new DefaultNetworkMonitor("online");
    await expect(withReachability(fail(), net)("http://x")).rejects.toThrow();
    expect(net.state()).toBe("degraded");
    await withReachability(reply(200), net)("http://x");
    expect(net.state()).toBe("online");
  });

  it("treats a 5xx or 429 as unreachable and a 4xx as proof the server is up", async () => {
    for (const status of [500, 503, 429]) {
      const net = new DefaultNetworkMonitor("online");
      await withReachability(reply(status), net)("http://x");
      expect(net.state(), String(status)).toBe("degraded");
    }
    const net = new DefaultNetworkMonitor("degraded");
    await withReachability(reply(401), net)("http://x");
    expect(net.state()).toBe("online");
  });

  it("ignores a call the caller cancelled", async () => {
    const net = new DefaultNetworkMonitor("online");
    await expect(withReachability(fail("AbortError"), net)("http://x")).rejects.toThrow();
    expect(net.state()).toBe("online");
  });

  it("never overrides offline, which the browser reports", async () => {
    const net = new DefaultNetworkMonitor("offline");
    await withReachability(reply(200), net)("http://x");
    expect(net.state()).toBe("offline");
    await expect(withReachability(fail(), net)("http://x")).rejects.toThrow();
    expect(net.state()).toBe("offline");
  });

  it("passes the response and the error through untouched", async () => {
    const net = new DefaultNetworkMonitor("online");
    const res = await withReachability(reply(201), net)("http://x");
    expect(res.status).toBe(201);
  });
});

describe("watchRecovery", () => {
  function fakeTimers() {
    const queue: { fn: () => void; ms: number; id: number; live: boolean }[] = [];
    let next = 0;
    return {
      queue,
      set: (fn: () => void, ms: number) => { const t = { fn, ms, id: next += 1, live: true }; queue.push(t); return t.id; },
      clear: (h: unknown) => { const t = queue.find((q) => q.id === h); if (t) t.live = false; },
      async fire() {
        const t = queue.find((q) => q.live);
        if (!t) throw new Error("no timer");
        t.live = false;
        t.fn();
        await new Promise((r) => setTimeout(r, 0));
      },
      live: () => queue.filter((q) => q.live),
    };
  }

  it("probes at once when the link degrades and restores it when the server answers", async () => {
    const net = new DefaultNetworkMonitor("online");
    const t = fakeTimers();
    watchRecovery(net, async () => true, 15_000, t.set, t.clear);
    net.set("degraded");
    expect(t.live().map((x) => x.ms)).toEqual([0]);
    await t.fire();
    expect(net.state()).toBe("online");
    expect(t.live()).toHaveLength(0);
  });

  it("backs off while the server stays down, up to the cap", async () => {
    const net = new DefaultNetworkMonitor("online");
    const t = fakeTimers();
    watchRecovery(net, async () => false, 3_000, t.set, t.clear);
    net.set("degraded");
    const delays: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      await t.fire();
      delays.push(t.live()[0]?.ms ?? -1);
    }
    expect(delays).toEqual([1000, 2000, 3000, 3000, 3000]);
    expect(net.state()).toBe("degraded");
  });

  it("stops when the state changes some other way, and when stopped", async () => {
    const net = new DefaultNetworkMonitor("online");
    const t = fakeTimers();
    const stop = watchRecovery(net, async () => false, 15_000, t.set, t.clear);
    net.set("degraded");
    net.set("offline");
    expect(t.live()).toHaveLength(0);
    net.set("degraded");
    stop();
    expect(t.live()).toHaveLength(0);
  });
});
