import { describe, expect, it } from "vitest";
import type { KnowledgeRepository } from "@lap/agent-domain";
import { TestEmbedder, TEST_TENANT } from "@lap/agent-domain/testing";
import { IngestionService, type IngestionDocument } from "./index.js";

type Chunk = Parameters<KnowledgeRepository["upsertChunk"]>[0];

/** TestKnowledgeRepository.upsertChunk is a no-op; ingestion is about what it stores, so record it. */
class RecordingKnowledge implements KnowledgeRepository {
  readonly chunks: { chunk: Chunk; embedding: number[] }[] = [];
  async search(): Promise<[]> { return []; }
  async upsertChunk(chunk: Chunk, embedding: number[]): Promise<void> {
    this.chunks.push({ chunk, embedding });
  }
  async count(): Promise<number> { return this.chunks.length; }
}

const DOC: IngestionDocument = {
  id: "doc-detention",
  title: "Detention policy",
  sourceCode: "sop",
  version: "v3",
  content: [
    "# Free time",
    "Detention charges start after the free time expires.",
    "",
    "# Disputes",
    "Raise a dispute with the terminal within five days of invoice.",
  ].join("\n"),
};

function setup(known?: Map<string, string>) {
  const knowledge = new RecordingKnowledge();
  const embedder = new TestEmbedder();
  const service = new IngestionService({
    knowledge,
    embedder,
    previousChecksum: async (id) => known?.get(id),
  });
  return { knowledge, embedder, service };
}

describe("IngestionService", () => {
  it("chunks, embeds and stores a new document under the caller's tenant", async () => {
    const { knowledge, embedder, service } = setup();

    const result = await service.ingest(TEST_TENANT, DOC);

    expect(result.skipped).toBe(false);
    expect(result.chunks).toBeGreaterThan(0);
    expect(knowledge.chunks).toHaveLength(result.chunks);
    for (const { chunk, embedding } of knowledge.chunks) {
      expect(chunk).toMatchObject({
        tenantId: TEST_TENANT, documentId: DOC.id, title: DOC.title,
        sourceCode: "sop", version: "v3",
      });
      expect(chunk.id.startsWith(`${DOC.id}:`)).toBe(true);
      expect(embedding.length).toBe(embedder.dim);
    }
  });

  it("indexes title and section with the body so server and device vectors agree (I-10)", async () => {
    const { embedder, service } = setup();
    await service.ingest(TEST_TENANT, DOC);
    expect(embedder.embedded.some((t) => t.includes("Detention policy") && t.includes("Free time")))
      .toBe(true);
  });

  it("skips an unchanged document without embedding or storing anything", async () => {
    const first = setup();
    const { checksum } = await first.service.ingest(TEST_TENANT, DOC);

    const again = setup(new Map([[DOC.id, checksum]]));
    const result = await again.service.ingest(TEST_TENANT, DOC);

    expect(result).toEqual({ documentId: DOC.id, chunks: 0, skipped: true, checksum });
    expect(again.embedder.embedded).toEqual([]);
    expect(again.knowledge.chunks).toEqual([]);
  });

  it("re-ingests when the content changed", async () => {
    const first = setup();
    const { checksum } = await first.service.ingest(TEST_TENANT, DOC);

    const again = setup(new Map([[DOC.id, checksum]]));
    const result = await again.service.ingest(TEST_TENANT, {
      ...DOC, version: "v4", content: `${DOC.content}\nAppeals take ten days.`,
    });

    expect(result.skipped).toBe(false);
    expect(result.checksum).not.toBe(checksum);
    expect(again.knowledge.chunks.every(({ chunk }) => chunk.version === "v4")).toBe(true);
  });

  it("rejects a document with no content", async () => {
    const { service } = setup();
    await expect(service.ingest(TEST_TENANT, { ...DOC, content: "  \n " }))
      .rejects.toMatchObject({ kind: "validation" });
  });

  it("lets the caller choose chunk ids", async () => {
    const knowledge = new RecordingKnowledge();
    const service = new IngestionService({
      knowledge, embedder: new TestEmbedder(),
      chunkIdFor: (docId, n) => `custom-${docId}-${n}`,
    });
    await service.ingest(TEST_TENANT, DOC);
    expect(knowledge.chunks.every(({ chunk }) => chunk.id.startsWith("custom-doc-detention-")))
      .toBe(true);
  });
});
