import { describe, expect, it } from "vitest";
import { AppError, type ToolContext } from "@lap/agent-domain";
import { TestBusinessCache, TestRemoteAgentStore, fakeSession } from "@lap/agent-domain/testing";
import { FixedClock, nullLogger } from "@lap/shared-kernel";
import { DefaultToolRegistry } from "../ToolRegistry.js";
import { GUIDE_SOURCE, guidePages } from "./guide.js";
import { APPWITHAI_TOOL_IDS, createAppWithAITools } from "./index.js";

const clock = new FixedClock(new Date("2026-12-03T08:00:00Z"));

function context(overrides: Partial<ToolContext> = {}): ToolContext {
  return {
    session: fakeSession({ subjectId: "sub-ada" }),
    tenantId: "11111111-1111-7111-8111-111111111111",
    agentId: "22222222-2222-7222-8222-222222222222",
    grants: ["appwithai:read", "reporting:read"],
    offline: false,
    ...overrides,
  };
}

function build() {
  const remote = new TestRemoteAgentStore();
  remote.live = {
    source: "appwithai-service", retrievedAt: "2026-12-03T08:00:00.000Z", authority: "live_service",
    data: { entity: "Fee Invoice", total: 1, records: [{ id: "inv-1", "Invoice No": "INV-001" }] },
  };
  const cache = new TestBusinessCache();
  const registry = new DefaultToolRegistry(nullLogger, clock);
  for (const tool of createAppWithAITools({ remote, cache, clock })) registry.register(tool);
  return { registry, remote, cache };
}

const SEARCH = { name: "appwithai.record.search", args: { entity: "Fee Invoice", search: "INV" } };

describe("the guide's pages (ADR-0019)", () => {
  const session = fakeSession({ subjectId: "sub-ada" });
  const live = (names: string[]) => ({
    source: "appwithai-service", retrievedAt: "2026-12-03T08:00:00.000Z", authority: "live_service" as const,
    data: { entities: names.map((name) => ({ name, description: "" })) },
  });

  it("offers a page for each record type on the phone, and none when nothing is", async () => {
    const on = build();
    on.remote.live = live(["Patient", "Admission"]);
    expect(await guidePages(on.registry, session, ["appwithai:read"], false))
      .toEqual({ pages: { source: GUIDE_SOURCE, titles: ["Patient", "Admission"] } });

    const off = build();
    off.remote.live = live([]);
    expect(await guidePages(off.registry, session, ["appwithai:read"], false))
      .toEqual({ pages: { source: GUIDE_SOURCE, titles: [] } });
  });

  it("keeps the last list offline, and offers no page when it never had one (I-13)", async () => {
    const seen = build();
    seen.remote.live = live(["Patient"]);
    await guidePages(seen.registry, session, ["appwithai:read"], false);
    expect((await guidePages(seen.registry, session, ["appwithai:read"], true)).pages.titles).toEqual(["Patient"]);

    const never = await guidePages(build().registry, session, ["appwithai:read"], true);
    expect(never.pages.titles).toEqual([]);
    expect(never.disclosure).toMatch(/couldn't check which help pages/);
  });
});

describe("AppWithAI tools (ADR-0014)", () => {
  it("exposes exactly the declared, versioned tool set (I-11)", () => {
    const ids = build().registry.list().map((d) => d.id);
    expect(ids).toEqual([...APPWITHAI_TOOL_IDS]);
  });

  it("is read-only: every tool needs a read permission and nothing else (D1)", () => {
    for (const d of build().registry.list()) {
      expect(d.permissions).toHaveLength(1);
      expect(d.permissions[0]).toMatch(/^(appwithai|reporting):read$/);
      expect(d.timeoutMs).toBe(8_000);
    }
  });

  it.each([
    ["appwithai.record.search", { entity: "Fee Invoice" }, "reporting:read"],
    ["reporting.report.run", { reportId: "rep-1" }, "appwithai:read"],
  ])("cannot run %s without its permission (P-2)", async (name, args, only) => {
    const { registry, remote } = build();
    const record = await registry.execute({ name, args }, context({ grants: [only] }));
    expect(record.result.ok).toBe(false);
    expect(record.result.error?.kind).toBe("unauthorized");
    expect(remote.requests).toHaveLength(0);
  });

  it("sends the request with no identity of its own — the server supplies the principal", async () => {
    const { registry, remote } = build();
    await registry.execute(SEARCH, context());
    expect(remote.requests[0]).toMatchObject({ service: "appwithai", operation: "search_records" });
    expect(JSON.stringify(remote.requests[0])).not.toContain("sub-ada");
  });

  it("refuses an id that is not an id before calling the service", async () => {
    const { registry, remote } = build();
    const record = await registry.execute(
      { name: "appwithai.record.get", args: { entity: "Fee Invoice", id: "../sys" } }, context(),
    );
    expect(record.result.ok).toBe(false);
    expect(remote.requests).toHaveLength(0);
  });

  it("keys the cache by subject, so one person's records never answer another (F3)", async () => {
    const { registry, remote, cache } = build();
    await registry.execute(SEARCH, context());
    expect([...cache.entries.keys()].every((k) => k.includes("subject:sub-ada"))).toBe(true);

    // Bea, offline on the same device: nothing of Ada's may answer her.
    const bea = await registry.execute(SEARCH, context({ session: fakeSession({ subjectId: "sub-bea" }), offline: true }));
    expect(bea.result.ok).toBe(false);
    expect(bea.result.degraded).toBe(true);

    // Ada, offline: her own answer, still inside its 60 s freshness, labelled as cached (I-13).
    const ada = await registry.execute(SEARCH, context({ offline: true }));
    expect(ada.result.ok).toBe(true);
    expect(ada.result.provenance?.freshness).toBe("cached");
    expect(remote.requests).toHaveLength(1);
  });

  it.each(["not_found", "policy_denied"] as const)(
    "shows a refusal (%s) instead of the answer it kept, and forgets that answer (ADR-0019)", async (kind) => {
      const { registry, remote, cache } = build();
      await registry.execute(SEARCH, context());
      expect(cache.entries.size).toBe(1);
      remote.failWith = AppError.of(kind, "it does not exist, or you cannot see it on the phone");
      const refused = await registry.execute(SEARCH, context());
      expect(refused.result.ok).toBe(false);
      expect(refused.result.data).toBeUndefined();
      expect(cache.entries.size).toBe(0);
      expect((await registry.execute(SEARCH, context({ offline: true }))).result.ok).toBe(false);
    });

  it.each(["unavailable", "timeout"] as const)(
    "still answers from what it kept when the service cannot be reached (%s)", async (kind) => {
      const { registry, remote } = build();
      await registry.execute(SEARCH, context());
      remote.failWith = AppError.of(kind, "no answer");
      const kept = await registry.execute(SEARCH, context());
      expect(kept.result.ok).toBe(true);
      expect(kept.result.degraded).toBe(true);
    });

  it("does not cache at all for a session with no subject", async () => {
    const { registry, cache } = build();
    const record = await registry.execute(SEARCH, context({ session: fakeSession() }));
    expect(record.result.ok).toBe(true);
    expect(cache.entries.size).toBe(0);
  });

  it("serves a fresh dictionary from the cache without calling the service", async () => {
    const { registry, remote } = build();
    const describe = { name: "appwithai.dictionary.describe", args: { entity: "Fee Invoice" } };
    await registry.execute(describe, context());
    const again = await registry.execute(describe, context());
    expect(again.result.provenance?.freshness).toBe("cached");
    expect(remote.requests).toHaveLength(1);
  });
});
