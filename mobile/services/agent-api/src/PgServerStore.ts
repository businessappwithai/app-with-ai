import pg from "pg";
import {
  AppError, DEFAULT_EMBEDDING_MODEL, EMBEDDING_DIM, isUuid,
  type ContextItem, type KnowledgeQuery, type MemoryItem, type MemoryQuery, type MemoryScope,
} from "@lap/agent-domain";
import { HashingEmbedder } from "@lap/rag";
import type { DeviceWrite, ServerStore } from "./store.js";

export interface PgServerStoreOptions {
  connectionString: string;
  /** Must match the model the corpus was embedded with (I-10). */
  embeddingModel?: string;
  poolSize?: number;
}

interface MemoryRow {
  id: string;
  tenant_id: string;
  agent_id: string;
  scope: string;
  subject_type: string | null;
  subject_id: string | null;
  key: string;
  value: unknown;
  confidence: string | null;
  source_type: string | null;
  updated_at: Date | string;
}

/**
 * I-2 in practice: PostgreSQL is the system of record.
 *
 * The device proposes writes through the sync outbox; this store is where they become true. Every
 * statement is parameterized and tenant-filtered — the server is the last place that can enforce
 * I-7, because a compromised device cannot be trusted to have done so.
 */
export class PgServerStore implements ServerStore {
  readonly kind = "postgres" as const;
  private readonly pool: pg.Pool;
  private readonly embedder = new HashingEmbedder();
  private readonly embeddingModel: string;

  constructor(options: PgServerStoreOptions) {
    this.pool = new pg.Pool({
      connectionString: options.connectionString,
      max: options.poolSize ?? 8,
    });
    this.embeddingModel = options.embeddingModel ?? DEFAULT_EMBEDDING_MODEL;
  }

  async queryMemory(query: MemoryQuery): Promise<MemoryItem[]> {
    assertTenant(query.tenantId);

    const params: unknown[] = [query.tenantId];
    const where = ["tenant_id = $1"];

    if (query.agentId !== "") {
      params.push(query.agentId);
      where.push(`agent_id = $${params.length}`);
    }
    if (query.scope !== undefined) {
      params.push(query.scope);
      where.push(`scope = $${params.length}`);
    }
    if (query.subjectId !== undefined) {
      params.push(query.subjectId);
      where.push(`subject_id = $${params.length}`);
    }
    if (query.keys !== undefined && query.keys.length > 0) {
      params.push([...query.keys]);
      where.push(`key = ANY($${params.length}::text[])`);
    }
    params.push(query.limit ?? 50);

    const rows = await this.pool.query<MemoryRow>(
      `SELECT * FROM agent_memory WHERE ${where.join(" AND ")}
        AND (valid_until IS NULL OR valid_until > now())
        ORDER BY confidence DESC NULLS LAST, updated_at DESC
        LIMIT $${params.length}`,
      params,
    );
    return rows.rows.map(toMemoryItem);
  }

  async saveMemory(item: MemoryItem): Promise<void> {
    assertTenant(item.tenantId);
    if (!isUuid(item.agentId)) {
      throw AppError.of("validation", "memory requires a uuid agent_id", { invariant: "I-8" });
    }

    const id = isUuid(item.id) ? item.id : randomUuid();
    await this.pool.query(
      `INSERT INTO agent_memory
         (id, tenant_id, agent_id, scope, subject_type, subject_id, memory_type, key, value,
          confidence, source_type, source_id, valid_from, valid_until, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,'fact',$7,$8::jsonb,$9,$10,$11,$12,$13,now())
       ON CONFLICT (tenant_id, agent_id, scope, coalesce(subject_type, ''),
                    coalesce(subject_id, ''), key)
       DO UPDATE SET value = EXCLUDED.value,
                     confidence = EXCLUDED.confidence,
                     source_type = EXCLUDED.source_type,
                     updated_at = now()`,
      [
        id, item.tenantId, item.agentId, item.scope, item.subjectType ?? null,
        item.subjectId ?? null, item.key, JSON.stringify(item.value ?? null),
        item.confidence ?? null, item.source?.sourceType ?? null, item.source?.sourceId ?? null,
        item.validFrom ?? null, item.validUntil ?? null,
      ],
    );
  }

  async searchKnowledge(query: KnowledgeQuery): Promise<ContextItem[]> {
    assertTenant(query.tenantId);
    const [embedding] = await this.embedder.embed([query.text]);
    if (embedding === undefined || embedding.length !== EMBEDDING_DIM) {
      throw AppError.of("internal", "embedder returned an unusable vector", { invariant: "I-10" });
    }

    const rows = await this.pool.query<{
      id: string; content: string; title: string; section: string | null; version: string;
      source_code: string; distance: number;
    }>(
      `SELECT c.id, c.content, c.title, c.section, c.version, c.source_code,
              e.embedding <=> $1 AS distance
         FROM document_embedding e
         JOIN document_chunk c ON c.id = e.chunk_id
        WHERE c.tenant_id = $2 AND e.model_name = $3
        ORDER BY distance ASC
        LIMIT $4`,
      [`[${embedding.join(",")}]`, query.tenantId, this.embeddingModel, query.limit ?? 6],
    );

    return rows.rows.map((r) => ({
      kind: "knowledge" as const,
      authority: "knowledge" as const,
      content: r.content,
      provenance: {
        sourceType: r.source_code === "" ? "document" : r.source_code,
        sourceId: r.id,
        retrievedAt: new Date().toISOString(),
        freshness: "live" as const,
        version: r.version,
        title: r.title,
        section: r.section ?? undefined,
      },
      tokens: Math.ceil(r.content.length / 4),
      score: 1 - r.distance,
    }));
  }

  /**
   * Part II §124–125 — a device write becomes authoritative here, or it does not become
   * authoritative at all. The device's row id is honored so the write converges rather than
   * duplicating what the device already holds.
   */
  async applyDeviceWrite(write: DeviceWrite): Promise<void> {
    assertTenant(write.tenantId);
    if (write.entity !== "agent_memory") {
      throw AppError.of("validation", `device writes to ${write.entity} are not accepted`, {
        invariant: "I-2",
      });
    }

    const p = write.payload;
    await this.saveMemory({
      id: write.entityId,
      tenantId: write.tenantId,
      agentId: String(p["agent_id"] ?? ""),
      scope: String(p["scope"] ?? "conversation") as MemoryScope,
      subjectType: p["subject_type"] === null ? undefined : String(p["subject_type"] ?? ""),
      subjectId: p["subject_id"] === null ? undefined : String(p["subject_id"] ?? ""),
      key: String(p["key"] ?? ""),
      value: p["value"],
      confidence: p["confidence"] === null || p["confidence"] === undefined
        ? undefined
        : Number(p["confidence"]),
      ...(p["source_type"] === null || p["source_type"] === undefined ? {} : {
        source: {
          sourceType: String(p["source_type"]),
          retrievedAt: new Date().toISOString(),
        },
      }),
    });

    await this.pool.query(
      `INSERT INTO audit_event (id, tenant_id, agent_id, actor, action, resource, outcome, detail)
       VALUES ($1,$2,$3,$6,'sync.push',$4,'accepted',$5::jsonb)`,
      [
        randomUuid(), write.tenantId,
        isUuid(String(p["agent_id"] ?? "")) ? String(p["agent_id"]) : null,
        `${write.entity}:${write.entityId}`, JSON.stringify({ operation: write.operation }),
        write.actor ?? "device",
      ],
    );
  }

  async embed(texts: string[]): Promise<number[][]> {
    return this.embedder.embed(texts);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}

function assertTenant(tenantId: string): void {
  if (!isUuid(tenantId)) {
    throw AppError.of("unauthorized", "tenant_id must be a uuid", { invariant: "I-7" });
  }
}

function toMemoryItem(r: MemoryRow): MemoryItem {
  const updatedAt = typeof r.updated_at === "string" ? r.updated_at : r.updated_at.toISOString();
  return {
    id: r.id,
    tenantId: r.tenant_id,
    agentId: r.agent_id,
    scope: r.scope as MemoryScope,
    subjectType: r.subject_type ?? undefined,
    subjectId: r.subject_id ?? undefined,
    key: r.key,
    value: r.value,
    confidence: r.confidence === null ? undefined : Number(r.confidence),
    ...(r.source_type === null ? {} : {
      source: { sourceType: r.source_type, retrievedAt: updatedAt },
    }),
    updatedAt,
  };
}

function randomUuid(): string {
  return crypto.randomUUID();
}
