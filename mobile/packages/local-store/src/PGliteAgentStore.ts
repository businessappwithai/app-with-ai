import {
  AppError, DEFAULT_EMBEDDING_MODEL, EMBEDDING_DIM,
  type ContextItem, type FieldCipher, type LocalAgentStore, type VectorSearchRequest,
  isSealed, protectedColumnAad,
} from "@lap/agent-domain";
import { estimateTokens } from "@lap/shared-kernel";
import type { Transaction } from "@electric-sql/pglite";
import type { LocalDatabase } from "./database.js";
import { openJson } from "./fieldCipher.js";

/** pgvector literal form. Values are numbers, so this cannot carry SQL (still bound as $1). */
export function toVectorLiteral(embedding: readonly number[]): string {
  return `[${embedding.map((n) => (Number.isFinite(n) ? n : 0)).join(",")}]`;
}

/** Filter columns a caller may constrain, per table. Anything else is rejected (§0.7: no
 *  interpolation of caller-controlled identifiers into SQL). */
const ALLOWED_FILTERS: Record<VectorSearchRequest["table"], Record<string, string>> = {
  memory_embedding: { agentId: "m.agent_id", scope: "m.scope", subjectId: "m.subject_id" },
  document_embedding: { documentId: "c.document_id", sourceCode: "c.source_code" },
};

interface MemoryRow {
  key: string;
  value: string;
  source_type: string | null;
  confidence: string | number | null;
  updated_at: string | Date | null;
  distance: number;
}

interface ChunkRow {
  content: string;
  title: string;
  section: string | null;
  source_code: string;
  version: string;
  distance: number;
}

export class PGliteAgentStore implements LocalAgentStore {
  constructor(
    private readonly db: LocalDatabase,
    /** I-10: only vectors produced by this model are comparable, so retrieval filters on it. */
    private readonly embeddingModel: string = DEFAULT_EMBEDDING_MODEL,
    /** ADR-0012: opens sealed memory values on the way into the context pack. */
    private readonly cipher?: FieldCipher,
  ) {}

  /** The open transaction, if any: statements issued while it runs belong to it. */
  private active: Transaction | undefined;

  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    const r = await (this.active ?? this.db).query<T>(sql, params);
    return r.rows;
  }

  async execute(sql: string, params: unknown[] = []): Promise<void> {
    await (this.active ?? this.db).query(sql, params);
  }

  /**
   * PGlite's own transaction, not `BEGIN`/`COMMIT` statements. On an `idb://` store PGlite writes
   * its files back to IndexedDB after every statement made outside its transaction API, so a
   * hand-rolled BEGIN still paid one write-back per statement: installing a generated application's
   * knowledge (~1,100 chunks) took over a minute in a browser and two seconds in memory. A nested
   * call joins the open transaction.
   */
  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active !== undefined) return fn();
    return this.db.transaction(async (tx) => {
      this.active = tx;
      try {
        return await fn();
      } finally {
        this.active = undefined;
      }
    });
  }

  /**
   * `value #>> '{}'` yields the sealed envelope for an encrypted row. Opening it gives the JSON of the
   * original, which is unwrapped to the same text the plain column would have produced.
   */
  private async readableMemoryValue(value: string, tenantId: string): Promise<string> {
    if (!isSealed(value)) return value;
    const aad = protectedColumnAad("agent_memory", "value", { tenant_id: tenantId }) ?? "";
    const original = await openJson(this.cipher, value, aad);
    return typeof original === "string" ? original : JSON.stringify(original);
  }

  async vectorSearch(req: VectorSearchRequest): Promise<ContextItem[]> {
    if (req.queryEmbedding.length !== EMBEDDING_DIM) {
      throw AppError.of("validation", "embedding dim mismatch", { invariant: "I-10" });
    }
    const vecLiteral = toVectorLiteral(req.queryEmbedding);
    const allowed = ALLOWED_FILTERS[req.table];

    // I-7: tenant is always the first predicate and is always bound, never interpolated.
    const params: unknown[] = [vecLiteral, req.tenantId, this.embeddingModel];
    const extra: string[] = [];
    for (const [key, value] of Object.entries(req.filter ?? {})) {
      const column = allowed[key];
      if (column === undefined) {
        throw AppError.of("validation", `unsupported vector filter: ${key}`, { invariant: "I-7" });
      }
      params.push(value);
      extra.push(`AND ${column} = $${params.length}`);
    }
    params.push(req.limit);
    const limitPlaceholder = `$${params.length}`;

    if (req.table === "memory_embedding") {
      const rows = await this.query<MemoryRow>(
        `SELECT m.key, m.value #>> '{}' AS value, m.source_type, m.confidence, m.updated_at,
                e.embedding <=> $1 AS distance
           FROM memory_embedding e
           JOIN agent_memory m ON m.id = e.memory_id
          WHERE m.tenant_id = $2
            AND e.model_name = $3
            AND (m.valid_until IS NULL OR m.valid_until > now())
            ${extra.join("\n            ")}
          ORDER BY distance ASC
          LIMIT ${limitPlaceholder}`,
        params,
      );
      return Promise.all(rows.map(async (r) => {
        const content = `${r.key}: ${await this.readableMemoryValue(r.value, req.tenantId)}`;
        return {
          kind: "memory" as const,
          authority: "memory" as const,
          content,
          provenance: {
            sourceType: r.source_type ?? "memory",
            retrievedAt: new Date().toISOString(),
            freshness: "cached" as const,
            confidence: r.confidence === null ? undefined : Number(r.confidence),
          },
          tokens: estimateTokens(content),
          score: 1 - r.distance,
        };
      }));
    }

    const rows = await this.query<ChunkRow>(
      `SELECT c.content, c.title, c.section, c.source_code, c.version,
              e.embedding <=> $1 AS distance
         FROM document_embedding e
         JOIN document_chunk c ON c.id = e.chunk_id
        WHERE c.tenant_id = $2
          AND e.model_name = $3
          ${extra.join("\n          ")}
        ORDER BY distance ASC
        LIMIT ${limitPlaceholder}`,
      params,
    );
    return rows.map((r) => ({
      kind: "knowledge" as const,
      authority: "knowledge" as const,
      content: r.content,
      provenance: {
        sourceType: r.source_code === "" ? "document" : r.source_code,
        retrievedAt: new Date().toISOString(),
        freshness: "cached" as const,
        version: r.version,
        title: r.title,
        section: r.section ?? undefined,
      },
      tokens: estimateTokens(r.content),
      score: 1 - r.distance,
    }));
  }

  async close(): Promise<void> {
    await this.db.close();
  }
}
