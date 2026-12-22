import {
  AppError,
  type ContextItem, type KnowledgeQuery, type MemoryItem, type MemoryQuery,
} from "@lap/agent-domain";
import { HashingEmbedder } from "@lap/rag";

export interface DeviceWrite {
  tenantId: string;
  entity: string;
  entityId: string;
  operation: string;
  payload: Record<string, unknown>;
  /** The verified subject that pushed it (ADR-0010), recorded as the audit actor. */
  actor?: string;
}

/**
 * The server's system of record (I-2). Two implementations exist: Postgres for production, and
 * an in-memory store so the API — and therefore the whole device stack — can be exercised in CI
 * without a database.
 */
export interface ServerStore {
  readonly kind: "postgres" | "memory";
  queryMemory(query: MemoryQuery): Promise<MemoryItem[]>;
  saveMemory(item: MemoryItem): Promise<void>;
  searchKnowledge(query: KnowledgeQuery): Promise<ContextItem[]>;
  applyDeviceWrite(write: DeviceWrite): Promise<void>;
  embed(texts: string[]): Promise<number[][]>;
  close(): Promise<void>;
}

interface KnowledgeRow {
  tenantId: string;
  title: string;
  section?: string;
  content: string;
  sourceCode: string;
  version: string;
}

export class InMemoryServerStore implements ServerStore {
  readonly kind = "memory" as const;
  private readonly memories: MemoryItem[] = [];
  private readonly knowledge: KnowledgeRow[] = [];
  readonly deviceWrites: DeviceWrite[] = [];
  private readonly embedder = new HashingEmbedder();

  seedKnowledge(rows: readonly KnowledgeRow[]): void {
    this.knowledge.push(...rows);
  }

  async queryMemory(query: MemoryQuery): Promise<MemoryItem[]> {
    // I-7: tenant is a filter, not a hint.
    return this.memories.filter((m) =>
      m.tenantId === query.tenantId
      && (query.agentId === "" || m.agentId === query.agentId)
      && (query.scope === undefined || m.scope === query.scope)
      && (query.subjectId === undefined || m.subjectId === query.subjectId)
      && (query.keys === undefined || query.keys.includes(m.key)))
      .slice(0, query.limit ?? 50);
  }

  async saveMemory(item: MemoryItem): Promise<void> {
    if (item.tenantId === "") {
      throw AppError.of("unauthorized", "memory write without a tenant", { invariant: "I-7" });
    }
    const index = this.memories.findIndex((m) =>
      m.tenantId === item.tenantId && m.agentId === item.agentId && m.scope === item.scope
      && (m.subjectId ?? "") === (item.subjectId ?? "") && m.key === item.key);
    if (index >= 0) this.memories[index] = item; else this.memories.push(item);
  }

  async searchKnowledge(query: KnowledgeQuery): Promise<ContextItem[]> {
    const [queryVector] = await this.embedder.embed([query.text]);
    if (queryVector === undefined) return [];

    const scored = await Promise.all(
      this.knowledge
        .filter((k) => k.tenantId === query.tenantId)
        .map(async (k) => {
          const [vector] = await this.embedder.embed([k.content]);
          return { row: k, score: vector === undefined ? 0 : cosine(queryVector, vector) };
        }),
    );

    return scored
      .filter((s) => s.score >= (query.minScore ?? 0))
      .sort((a, b) => b.score - a.score)
      .slice(0, query.limit ?? 6)
      .map(({ row, score }) => ({
        kind: "knowledge" as const,
        authority: "knowledge" as const,
        content: row.content,
        provenance: {
          sourceType: row.sourceCode,
          retrievedAt: new Date().toISOString(),
          freshness: "live" as const,
          version: row.version,
          title: row.title,
          section: row.section,
        },
        tokens: Math.ceil(row.content.length / 4),
        score,
      }));
  }

  async applyDeviceWrite(write: DeviceWrite): Promise<void> {
    this.deviceWrites.push(write);
    if (write.entity !== "agent_memory") return;

    // Part II §124: the server accepts the device's proposal and becomes the authority for it.
    const p = write.payload;
    await this.saveMemory({
      id: write.entityId,
      tenantId: write.tenantId,
      agentId: String(p["agent_id"] ?? ""),
      scope: String(p["scope"] ?? "conversation") as MemoryItem["scope"],
      subjectType: p["subject_type"] === null ? undefined : String(p["subject_type"] ?? ""),
      subjectId: p["subject_id"] === null ? undefined : String(p["subject_id"] ?? ""),
      key: String(p["key"] ?? ""),
      value: p["value"],
      confidence: p["confidence"] === null ? undefined : Number(p["confidence"]),
      updatedAt: new Date().toISOString(),
    });
  }

  async embed(texts: string[]): Promise<number[][]> {
    return this.embedder.embed(texts);
  }

  async close(): Promise<void> {}
}

function cosine(a: readonly number[], b: readonly number[]): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += (a[i] ?? 0) * (b[i] ?? 0);
  return dot;   // both vectors are L2-normalized
}
