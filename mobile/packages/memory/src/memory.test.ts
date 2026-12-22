import { describe, expect, it } from "vitest";
import type { MemoryItem, ToolCallRecord } from "@lap/agent-domain";
import {
  TestEmbedder, TestMemoryRepository, TestSyncQueue, fakeMemory, fakeProposal, fakeSession,
} from "@lap/agent-domain/testing";
import { FixedClock, SeededIdGen, nullLogger } from "@lap/shared-kernel";
import { DefaultMemoryManager } from "./DefaultMemoryManager.js";

function build(options: ConstructorParameters<typeof DefaultMemoryManager>[1] = {}) {
  const repo = new TestMemoryRepository();
  const queue = new TestSyncQueue();
  const manager = new DefaultMemoryManager(repo, {
    logger: nullLogger,
    ids: new SeededIdGen(),
    clock: new FixedClock(new Date("2026-08-12T08:00:00Z")),
    embedder: new TestEmbedder(),
    queue,
    ...options,
  });
  return { manager, repo, queue };
}

const toolResult = (args: Record<string, unknown>): ToolCallRecord => ({
  tool: "shipping.container.lookup",
  args,
  result: {
    ok: true,
    data: { status: "DISCHARGED" },
    provenance: {
      sourceType: "shipping", retrievedAt: "2026-08-12T08:00:00.000Z", freshness: "live",
    },
  },
  startedAt: "2026-08-12T08:00:00.000Z",
  durationMs: 5,
});

describe("conflict resolution (Part II §65)", () => {
  const { manager } = build();
  const base: MemoryItem = fakeMemory({ key: "organization" });

  it("prefers a live service fact over an inference", () => {
    const live = { ...base, value: "ABC Logistics Pvt Ltd", confidence: 0.5,
      source: { sourceType: "live_service", retrievedAt: "", freshness: "live" as const } };
    const inferred = { ...base, value: "ABC", confidence: 0.99,
      source: { sourceType: "conversation_inference", retrievedAt: "" } };
    expect(manager.resolveConflict(live, inferred).value).toBe("ABC Logistics Pvt Ltd");
  });

  it("prefers an explicit statement over an inference at equal authority", () => {
    const stated = { ...base, value: "ABC Logistics", confidence: 0.5,
      source: { sourceType: "caller_statement", retrievedAt: "" } };
    const inferred = { ...base, value: "ABC", confidence: 0.9,
      source: { sourceType: "conversation_inference", retrievedAt: "" } };
    expect(manager.resolveConflict(stated, inferred).value).toBe("ABC Logistics");
  });

  it("prefers higher confidence when the sources rank equally", () => {
    const low = { ...base, value: "low", confidence: 0.6 };
    const high = { ...base, value: "high", confidence: 0.95 };
    expect(manager.resolveConflict(low, high).value).toBe("high");
    expect(manager.resolveConflict(high, low).value).toBe("high");
  });

  it("prefers the newer observation on a tie and keeps the stored row's id (I-8)", () => {
    const older = { ...base, id: "stored-id", value: "old", confidence: 0.8,
      updatedAt: "2026-08-11T00:00:00.000Z" };
    const newer = { ...base, id: "", value: "new", confidence: 0.8,
      updatedAt: "2026-08-12T00:00:00.000Z" };
    const winner = manager.resolveConflict(newer, older);
    expect(winner.value).toBe("new");
    expect(winner.id).toBe("stored-id");
  });
});

describe("observation gating (Part II §15)", () => {
  it("stores an explicitly stated organization", async () => {
    const { manager, repo } = build();
    await manager.observe(
      fakeSession(), { text: "I am from ABC Logistics", channel: "chat" }, fakeProposal(), undefined,
    );
    expect(repo.items.find((m) => m.key === "organization")?.value).toBe("ABC Logistics");
  });

  it("stores a stated language preference", async () => {
    const { manager, repo } = build();
    await manager.observe(
      fakeSession(), { text: "Please reply in Spanish", channel: "chat" }, fakeProposal(), undefined,
    );
    expect(repo.items.find((m) => m.key === "preferred_language")?.value).toBe("spanish");
  });

  it("never learns from a partial voice transcript (Part II §56)", async () => {
    const { manager, repo } = build();
    await manager.observe(
      fakeSession(),
      { text: "I am from ABC Logistics", channel: "voice", partial: true },
      fakeProposal(), undefined,
    );
    expect(repo.items).toHaveLength(0);
  });

  it("discards candidates below the confidence floor", async () => {
    const { manager, repo } = build({ confidenceFloor: 0.99 });
    await manager.observe(
      fakeSession(), { text: "I am from ABC Logistics", channel: "chat" }, fakeProposal(), undefined,
    );
    expect(repo.items).toHaveLength(0);
  });

  it("remembers the subject of a lookup but never its volatile status (I-5, §66)", async () => {
    const { manager, repo } = build();
    await manager.observe(
      fakeSession(), { text: "where is MSCU1234567", channel: "chat" },
      fakeProposal({ entities: {} }), toolResult({ containerNo: "MSCU1234567" }),
    );
    const keys = repo.items.map((m) => m.key);
    expect(keys).toContain("recent_containerNo");
    expect(keys.some((k) => /status/i.test(k))).toBe(false);
  });

  it("expires conversation-scoped inferences (Part II §14)", async () => {
    const { manager, repo } = build();
    await manager.observe(
      fakeSession(), { text: "about MSCU1234567", channel: "chat" },
      fakeProposal({ entities: { containerNo: "MSCU1234567" } }), undefined,
    );
    const entity = repo.items.find((m) => m.key === "entity_containerNo");
    expect(entity?.validUntil).toBeDefined();
  });

  it("queues every stored fact for the server (I-2, Part II §125)", async () => {
    const { manager, queue } = build();
    await manager.observe(
      fakeSession(), { text: "I am from ABC Logistics", channel: "chat" }, fakeProposal(), undefined,
    );
    expect(queue.items.length).toBeGreaterThan(0);
    expect(queue.items[0]?.entity).toBe("agent_memory");
  });
});

describe("scoping (I-8)", () => {
  it("refuses to recall a scope the agent was not granted", async () => {
    const { manager } = build({ allowedScopes: ["conversation"] });
    await expect(manager.recall({ tenantId: "t", agentId: "a", scope: "caller" }))
      .rejects.toMatchObject({ kind: "unauthorized", invariant: "I-8" });
  });

  it("does not write into a scope the agent was not granted", async () => {
    const { manager, repo } = build({ allowedScopes: ["task"] });
    await manager.observe(
      fakeSession(), { text: "I am from ABC Logistics", channel: "chat" }, fakeProposal(), undefined,
    );
    expect(repo.items.every((m) => m.scope === "task")).toBe(true);
  });
});

describe("enrichment (Part II §16)", () => {
  it("reports that enrichment is unavailable offline rather than failing", async () => {
    const { manager } = build({
      network: { state: () => "offline", isOnline: () => false, onChange: () => () => {} },
    });
    const result = await manager.enrich({
      tenantId: "t", agentId: "a", subjectType: "caller", subjectId: "john",
      operations: ["shipping.get_customer"],
    });
    expect(result.live).toHaveLength(0);
    expect(result.errors.join(" ")).toMatch(/offline/i);
  });
});
