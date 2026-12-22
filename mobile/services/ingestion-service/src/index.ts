import { AppError, type Embedder, type KnowledgeRepository, type TenantId } from "@lap/agent-domain";
import { type Logger, nullLogger } from "@lap/shared-kernel";
import { checksum, chunkDocument } from "@lap/rag";

export interface IngestionDocument {
  id: string;
  title: string;
  sourceCode: string;
  version: string;
  content: string;
}

export interface IngestionResult {
  documentId: string;
  chunks: number;
  skipped: boolean;
  checksum: string;
}

export interface IngestionOptions {
  knowledge: KnowledgeRepository;
  embedder: Embedder;
  logger?: Logger;
  /** Returns the checksum already stored for a document, if any (Part II §73). */
  previousChecksum?: (documentId: string) => Promise<string | undefined>;
  chunkIdFor?: (documentId: string, sequenceNo: number) => string;
}

/**
 * Part II §36, §73 — ingestion: chunk, embed, store, version.
 *
 * Checksums make re-ingestion cheap: an unchanged document costs one comparison instead of a
 * full re-embed, which matters when the same corpus is pushed to every device.
 */
export class IngestionService {
  private readonly log: Logger;

  constructor(private readonly options: IngestionOptions) {
    this.log = options.logger ?? nullLogger;
  }

  async ingest(tenantId: TenantId, doc: IngestionDocument): Promise<IngestionResult> {
    if (doc.content.trim() === "") {
      throw AppError.of("validation", `document ${doc.id} has no content`);
    }
    const sum = checksum(doc.content);
    const previous = await this.options.previousChecksum?.(doc.id);
    if (previous === sum) {
      this.log.debug("skipping unchanged document", { document: doc.id });
      return { documentId: doc.id, chunks: 0, skipped: true, checksum: sum };
    }

    const chunks = chunkDocument(doc.content);
    // Same indexing text as the device seeder (agent-core/seed.ts): server and device vectors
    // must be produced from identical input or retrieval is invalid (I-10).
    const embeddings = await this.options.embedder.embed(
      chunks.map((c) => [doc.title, c.section, c.content].filter((p) => p !== undefined && p !== "")
        .join("\n")),
    );

    let stored = 0;
    for (const [i, chunk] of chunks.entries()) {
      const embedding = embeddings[i];
      if (embedding === undefined) continue;
      await this.options.knowledge.upsertChunk({
        id: this.options.chunkIdFor?.(doc.id, chunk.sequenceNo)
          ?? `${doc.id}:${chunk.sequenceNo}`,
        tenantId,
        documentId: doc.id,
        sequenceNo: chunk.sequenceNo,
        content: chunk.content,
        ...(chunk.section === undefined ? {} : { section: chunk.section }),
        title: doc.title,
        sourceCode: doc.sourceCode,
        version: doc.version,
      }, embedding);
      stored += 1;
    }

    this.log.info("ingested document", { document: doc.id, chunks: stored });
    return { documentId: doc.id, chunks: stored, skipped: false, checksum: sum };
  }
}
