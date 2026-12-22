import { describe, expect, it } from "vitest";
import { EMBEDDING_DIM } from "@lap/agent-domain";
import { TestKnowledgeRepository, TestNetworkMonitor, TestRemoteAgentStore } from "@lap/agent-domain/testing";
import { nullLogger } from "@lap/shared-kernel";
import { HashingEmbedder, FallbackEmbedder, RemoteEmbedder } from "./embedder.js";
import { checksum, chunkDocument } from "./chunker.js";
import { DEFAULT_RAG_PROFILE, DefaultRagService, dedupe, rerank, wholeSection } from "./RagService.js";

const embedder = new HashingEmbedder();

describe("HashingEmbedder (I-10, ADR-0006)", () => {
  it("produces normalized vectors of exactly EMBEDDING_DIM", async () => {
    const [vector] = await embedder.embed(["documentation cutoff at Chennai"]);
    expect(vector).toHaveLength(EMBEDDING_DIM);
    const norm = Math.sqrt((vector ?? []).reduce((n, x) => n + x * x, 0));
    expect(norm).toBeCloseTo(1, 6);
  });

  it("is deterministic, which is what makes server and device vectors comparable", async () => {
    const [a] = await embedder.embed(["MSCU1234567 discharged"]);
    const [b] = await new HashingEmbedder().embed(["MSCU1234567 discharged"]);
    expect(a).toEqual(b);
  });

  it("scores related text above unrelated text", async () => {
    const [query] = await embedder.embed(["documentation cutoff for MSC exports"]);
    const [related] = await embedder.embed([
      "The documentation cutoff for MSC export bookings is 48 hours before vessel ETD.",
    ]);
    const [unrelated] = await embedder.embed([
      "Reefer containers must be plugged in within 60 minutes of gate-in.",
    ]);
    const dot = (x: number[], y: number[]): number =>
      x.reduce((n, v, i) => n + v * (y[i] ?? 0), 0);
    expect(dot(query ?? [], related ?? [])).toBeGreaterThan(dot(query ?? [], unrelated ?? []));
  });

  it("matches an identifier written with a space", async () => {
    const [a] = await embedder.embed(["MSCU1234567"]);
    const [b] = await embedder.embed(["MSCU 1234567"]);
    const dot = (x: number[], y: number[]): number =>
      x.reduce((n, v, i) => n + v * (y[i] ?? 0), 0);
    expect(dot(a ?? [], b ?? [])).toBeGreaterThan(0.3);
  });

  it("handles empty input without producing NaN", async () => {
    const [vector] = await embedder.embed([""]);
    expect(vector?.every((v) => Number.isFinite(v))).toBe(true);
  });
});

describe("FallbackEmbedder (I-9, I-10)", () => {
  it("falls back to the local model and reports which model produced the vectors", async () => {
    const failing = new RemoteEmbedder({
      baseUrl: "http://localhost:1",
      model: "bge-small-en",
      timeoutMs: 20,
      fetchImpl: async () => { throw new Error("offline"); },
    });
    const fallback = new FallbackEmbedder(failing, embedder);
    const [vector] = await fallback.embed(["cutoff"]);
    expect(vector).toHaveLength(EMBEDDING_DIM);
    expect(fallback.model).toBe(embedder.model);   // storage must be stamped with the real model
  });
});

describe("chunker (Part II §36, §71)", () => {
  const document = `# MSC Export Documentation

## Documentation Cutoff
${"The cutoff is 48 hours before ETD. ".repeat(20)}

${"Late submissions roll to the next sailing. ".repeat(20)}

## Bill of Lading
${"The draft bill is issued within 24 hours. ".repeat(10)}`;

  it("keeps the section heading with the chunk (Part II §133)", () => {
    const chunks = chunkDocument(document);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.some((c) => c.section === "Documentation Cutoff")).toBe(true);
    expect(chunks.some((c) => c.section === "Bill of Lading")).toBe(true);
  });

  it("respects the token target, splitting oversized paragraphs", () => {
    const chunks = chunkDocument(document, { targetTokens: 60, overlapTokens: 0 });
    expect(chunks.length).toBeGreaterThan(2);
    for (const chunk of chunks) {
      // Allow one sentence of slack: a chunk is cut at the boundary that keeps it readable.
      expect(Math.ceil(chunk.content.length / 4)).toBeLessThanOrEqual(90);
    }
  });

  it("never drops content when splitting", () => {
    const source = "First sentence here. Second sentence here. Third sentence here.";
    const joined = chunkDocument(source, { targetTokens: 5, overlapTokens: 0 })
      .map((c) => c.content).join(" ");
    for (const word of ["First", "Second", "Third"]) expect(joined).toContain(word);
  });

  it("splits a long list between its items, never inside one, and repeats none (ISSUE-005)", () => {
    const list = Array.from({ length: 20 }, (_, i) => `- **Step ${i}** (step): moves it on. Pressed by Doctor.`);
    const chunks = chunkDocument(`## Buttons\n${list.join("\n")}`, { targetTokens: 60, overlapTokens: 20 });
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.flatMap((c) => c.content.split("\n"))).toEqual(list);
  });

  it("numbers chunks sequentially", () => {
    const chunks = chunkDocument(document);
    expect(chunks.map((c) => c.sequenceNo)).toEqual(chunks.map((_, i) => i + 1));
  });

  it("checksums content so unchanged documents are not re-embedded (§73)", () => {
    expect(checksum("same")).toBe(checksum("same"));
    expect(checksum("same")).not.toBe(checksum("different"));
  });
});

describe("rerank and dedupe (Part II §71)", () => {
  const items = [
    { id: "1", sourceId: "sop", title: "Gate procedures", content: "Reefer plugs", score: 0.9,
      version: "1" },
    { id: "2", sourceId: "sop", title: "Documentation", content: "Documentation cutoff is 48 hours",
      score: 0.5, version: "1" },
  ];

  it("promotes the chunk that actually mentions the query terms", () => {
    const ranked = rerank(items, "documentation cutoff");
    expect(ranked[0]?.id).toBe("2");
  });

  it("puts the page the question names first, in the singular or the plural (ISSUE-005)", () => {
    const pages = [
      { id: "s", sourceId: "g", title: "Discharge Summary", content: "Reports: discharges", score: 0.5, version: "1" },
      { id: "a", sourceId: "g", title: "Admission", content: "Buttons: discharge", score: 0.45, version: "1" },
    ];
    expect(rerank(pages, "How do I discharge an admission?")[0]?.id).toBe("a");
    expect(rerank(pages, "How do I discharge admissions?")[0]?.id).toBe("a");
  });

  it("reads the best section whole and in order, before other sections (ISSUE-005)", () => {
    const part = (position: number, section: string, score: number) => (
      { id: `${section}${position}`, sourceId: "g", title: "Admission", section, position, content: "x", score, version: "1" });
    const all = [part(5, "Buttons", 0.6), part(9, "Reports", 0.55), part(4, "Buttons", 0.5), part(6, "Buttons", 0.2)];
    expect(wholeSection(all.slice(0, 3), all).map((e) => [e.id, e.score])).toEqual(
      [["Buttons4", 0.6], ["Buttons5", 0.6], ["Buttons6", 0.6], ["Reports9", 0.55]]);
  });

  it("keeps the better-scored copy of a duplicate", () => {
    const duplicated = dedupe([
      { ...items[1]!, score: 0.4 },
      { ...items[1]!, score: 0.8 },
    ]);
    expect(duplicated).toHaveLength(1);
    expect(duplicated[0]?.score).toBe(0.8);
  });
});

describe("DefaultRagService (Part II §34)", () => {
  function build(strategy: typeof DEFAULT_RAG_PROFILE.strategy = "local_first") {
    const knowledge = new TestKnowledgeRepository();
    knowledge.items = [
      { id: "c1", sourceId: "shipping_sop", title: "MSC Export", section: "Cutoff",
        content: "The documentation cutoff is 48 hours before ETD.", score: 0.9, version: "1" },
    ];
    const remote = new TestRemoteAgentStore();
    const network = new TestNetworkMonitor("online");
    const service = new DefaultRagService(knowledge, embedder, {
      profile: { ...DEFAULT_RAG_PROFILE, strategy, sources: ["shipping_sop"] },
      logger: nullLogger,
      remote,
      network,
    });
    return { service, knowledge, remote, network };
  }

  it("returns local evidence with provenance intact", async () => {
    const { service } = build();
    const { items } = await service.search({
      tenantId: "t", agentId: "a", text: "documentation cutoff",
    });
    expect(items[0]?.title).toBe("MSC Export");
    expect(items[0]?.version).toBe("1");
  });

  it("passes the profile's sources to the repository, not the profile name", async () => {
    const { service, knowledge } = build();
    let received: readonly string[] | undefined;
    knowledge.search = async (query) => {
      received = query.sources;
      return [];
    };
    await service.search({ tenantId: "t", agentId: "a", text: "cutoff" });
    expect(received).toEqual(["shipping_sop"]);
  });

  it("holds the server's half to the pages on offer (ADR-0019)", async () => {
    const { service, remote } = build("hybrid");
    const item = (title: string) => ({
      kind: "knowledge" as const, authority: "knowledge" as const, content: `${title} help page`, tokens: 4, score: 0.9,
      provenance: { sourceType: "application_guide", sourceId: title, title, retrievedAt: "2026-12-03T08:00:00.000Z" },
    });
    remote.retrieveKnowledge = async () => [item("Patient"), item("Invoice")];
    const { items } = await service.search({
      tenantId: "t", agentId: "a", text: "help page", limit: 6,
      pages: { source: "application_guide", titles: ["Patient"] },
    });
    expect(items.map((i) => i.title)).toContain("Patient");
    expect(items.map((i) => i.title)).not.toContain("Invoice");
  });

  it("reports degraded when the remote half is unreachable but still answers (I-13)", async () => {
    const { service, remote } = build("hybrid");
    remote.retrieveKnowledge = async () => { throw new Error("offline"); };
    const result = await service.search({ tenantId: "t", agentId: "a", text: "cutoff" });
    expect(result.degraded).toBe(true);
    expect(result.items.length).toBeGreaterThan(0);
  });

  it("does not call the server for a local_only profile", async () => {
    const { service, remote } = build("local_only");
    let called = false;
    remote.retrieveKnowledge = async () => { called = true; return []; };
    await service.search({ tenantId: "t", agentId: "a", text: "cutoff" });
    expect(called).toBe(false);
  });

  it("does not reach for the network while offline", async () => {
    const { service, remote, network } = build("hybrid");
    network.set("offline");
    let called = false;
    remote.retrieveKnowledge = async () => { called = true; return []; };
    await service.search({ tenantId: "t", agentId: "a", text: "cutoff" });
    expect(called).toBe(false);
  });
});
