import {
  AppError, DEFAULT_EMBEDDING_MODEL, EMBEDDING_DIM, isUuid,
  type BusinessCache, type BusinessCacheEntry, type BusinessCacheEntryInput,
  type Conversation, type ConversationRepository, type ConversationStateSnapshot,
  type ConversationTurn, type EvidenceItem, type KnowledgeQuery, type KnowledgeRepository,
  type LocalAgentStore, type MemoryItem, type MemoryQuery, type MemoryRepository,
  type MemorySemanticQuery, type SyncQueue, type SyncQueueItem, type TenantId, type Uuid,
  type Channel, type ConversationState, type MemoryScope, type FieldCipher,
  protectedColumnAad,
} from "@lap/agent-domain";
import { type Clock, type IdGen, systemClock, Uuid7Gen } from "@lap/shared-kernel";
import { toVectorLiteral } from "./PGliteAgentStore.js";
import { openJson, openText, sealJson, sealText } from "./fieldCipher.js";

/** I-7: no repository method may run without a validated tenant id. */
function assertTenant(tenantId: string): void {
  if (!isUuid(tenantId)) {
    throw AppError.of("unauthorized", "tenant_id must be a uuid", { invariant: "I-7" });
  }
}

function assertEmbedding(embedding: readonly number[] | undefined): void {
  if (embedding !== undefined && embedding.length !== EMBEDDING_DIM) {
    throw AppError.of("validation", "embedding dim mismatch", { invariant: "I-10" });
  }
}

const iso = (v: string | Date | null): string | undefined =>
  v === null ? undefined : typeof v === "string" ? v : v.toISOString();

interface MemoryRow {
  id: string;
  tenant_id: string;
  agent_id: string;
  scope: string;
  subject_type: string | null;
  subject_id: string | null;
  key: string;
  value: unknown;
  confidence: string | number | null;
  source_type: string | null;
  source_id: string | null;
  valid_from: string | Date | null;
  valid_until: string | Date | null;
  updated_at: string | Date | null;
}

/** ADR-0012: `value` is stored sealed when the device has a key, and opened on the way out. */
async function toMemoryItemOpen(r: MemoryRow, cipher: FieldCipher | undefined): Promise<MemoryItem> {
  const aad = protectedColumnAad("agent_memory", "value", { tenant_id: r.tenant_id });
  const value = await openJson(cipher, r.value, aad ?? "");
  return toMemoryItem({ ...r, value });
}

function toMemoryItem(r: MemoryRow): MemoryItem {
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
    source: r.source_type === null ? undefined : {
      sourceType: r.source_type,
      sourceId: r.source_id ?? undefined,
      retrievedAt: iso(r.updated_at) ?? new Date(0).toISOString(),
    },
    validFrom: iso(r.valid_from),
    validUntil: iso(r.valid_until),
    updatedAt: iso(r.updated_at),
  };
}

export class PGliteMemoryRepository implements MemoryRepository {
  constructor(
    private readonly store: LocalAgentStore,
    private readonly ids: IdGen = new Uuid7Gen(),
    private readonly clock: Clock = systemClock,
    private readonly embeddingModel: string = DEFAULT_EMBEDDING_MODEL,
    private readonly cipher?: FieldCipher,
  ) {}

  async find(query: MemoryQuery): Promise<MemoryItem[]> {
    assertTenant(query.tenantId);
    const params: unknown[] = [query.tenantId, query.agentId];
    const where: string[] = ["tenant_id = $1", "agent_id = $2"];   // I-7 + I-8

    if (query.scope !== undefined) {
      params.push(query.scope);
      where.push(`scope = $${params.length}`);
    }
    if (query.subjectType !== undefined) {
      params.push(query.subjectType);
      where.push(`subject_type = $${params.length}`);
    }
    if (query.subjectId !== undefined) {
      params.push(query.subjectId);
      where.push(`subject_id = $${params.length}`);
    }
    if (query.keys !== undefined && query.keys.length > 0) {
      params.push(query.keys);
      where.push(`key = ANY($${params.length}::text[])`);
    }
    params.push(query.asOf ?? this.clock.now().toISOString());
    const asOf = `$${params.length}`;
    where.push(`(valid_from IS NULL OR valid_from <= ${asOf}::timestamptz)`);
    where.push(`(valid_until IS NULL OR valid_until > ${asOf}::timestamptz)`);

    params.push(query.limit ?? 50);
    const rows = await this.store.query<MemoryRow>(
      `SELECT * FROM agent_memory WHERE ${where.join(" AND ")}
        ORDER BY confidence DESC NULLS LAST, updated_at DESC
        LIMIT $${params.length}`,
      params,
    );
    return Promise.all(rows.map((r) => toMemoryItemOpen(r, this.cipher)));
  }

  async semanticSearch(query: MemorySemanticQuery, embedding: number[]): Promise<MemoryItem[]> {
    assertTenant(query.tenantId);
    assertEmbedding(embedding);
    const rows = await this.store.query<MemoryRow>(
      `SELECT m.* FROM memory_embedding e
         JOIN agent_memory m ON m.id = e.memory_id
        WHERE m.tenant_id = $2 AND m.agent_id = $3 AND e.model_name = $5
          AND (m.valid_until IS NULL OR m.valid_until > now())
        ORDER BY e.embedding <=> $1 ASC
        LIMIT $4`,
      [toVectorLiteral(embedding), query.tenantId, query.agentId, query.limit ?? 8,
        this.embeddingModel],
    );
    return Promise.all(rows.map((r) => toMemoryItemOpen(r, this.cipher)));
  }

  async save(item: MemoryItem, embedding?: number[]): Promise<void> {
    assertTenant(item.tenantId);
    assertEmbedding(embedding);
    const now = this.clock.now().toISOString();

    // The fact's identity is its scope+subject+key, not its row id (I-8): re-observing a fact
    // updates it in place instead of accumulating duplicates. Resolve the existing row's id
    // first so an update reuses it — minting a new id and relying solely on the identity
    // conflict clause would let an unrelated primary-key collision fail the write.
    const id = item.id !== "" ? item.id : await this.existingId(item) ?? this.ids.next();
    const aad = protectedColumnAad("agent_memory", "value", { tenant_id: item.tenantId });
    const sealedValue = await sealJson(this.cipher, item.value ?? null, aad ?? "");
    const rows = await this.store.query<{ id: string }>(
      `INSERT INTO agent_memory
         (id, tenant_id, agent_id, scope, subject_type, subject_id, memory_type, key, value,
          confidence, source_type, source_id, valid_from, valid_until, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,'fact',$7,$8::jsonb,$9,$10,$11,$12,$13,$14,$14)
       ON CONFLICT (tenant_id, agent_id, scope, coalesce(subject_type, ''),
                    coalesce(subject_id, ''), key)
       DO UPDATE SET value = EXCLUDED.value,
                     confidence = EXCLUDED.confidence,
                     source_type = EXCLUDED.source_type,
                     source_id = EXCLUDED.source_id,
                     valid_from = EXCLUDED.valid_from,
                     valid_until = EXCLUDED.valid_until,
                     updated_at = EXCLUDED.updated_at
       RETURNING id`,
      [
        id, item.tenantId, item.agentId, item.scope, item.subjectType ?? null,
        item.subjectId ?? null, item.key, JSON.stringify(sealedValue),
        item.confidence ?? null, item.source?.sourceType ?? null, item.source?.sourceId ?? null,
        item.validFrom ?? null, item.validUntil ?? null, item.updatedAt ?? now,
      ],
    );

    const storedId = rows[0]?.id ?? id;
    if (embedding !== undefined) {
      await this.store.execute(
        `INSERT INTO memory_embedding (memory_id, embedding, model_name)
         VALUES ($1, $2, $3)
         ON CONFLICT (memory_id) DO UPDATE SET embedding = EXCLUDED.embedding,
                                               model_name = EXCLUDED.model_name`,
        [storedId, toVectorLiteral(embedding), this.embeddingModel],
      );
    }
  }

  async delete(tenantId: TenantId, id: Uuid): Promise<void> {
    assertTenant(tenantId);
    await this.store.execute("DELETE FROM agent_memory WHERE tenant_id = $1 AND id = $2", [
      tenantId, id,
    ]);
  }

  /** Row id of the fact with this identity tuple, if the device already holds it. */
  private async existingId(item: MemoryItem): Promise<string | undefined> {
    const rows = await this.store.query<{ id: string }>(
      `SELECT id FROM agent_memory
        WHERE tenant_id = $1 AND agent_id = $2 AND scope = $3
          AND coalesce(subject_type, '') = $4 AND coalesce(subject_id, '') = $5 AND key = $6`,
      [
        item.tenantId, item.agentId, item.scope, item.subjectType ?? "",
        item.subjectId ?? "", item.key,
      ],
    );
    return rows[0]?.id;
  }
}

interface ConversationRow {
  id: string;
  tenant_id: string;
  agent_id: string;
  channel: string;
  status: string;
  state: string;
  summary: string | null;
  started_at: string | Date;
  ended_at: string | Date | null;
}

interface TurnRow {
  id: string;
  conversation_id: string;
  sequence_no: number;
  speaker: string;
  content: string;
  intent: string | null;
  channel: string | null;
  metadata: Record<string, unknown> | null;
  created_at: string | Date;
}

export class PGliteConversationRepository implements ConversationRepository {
  constructor(
    private readonly store: LocalAgentStore,
    private readonly ids: IdGen = new Uuid7Gen(),
    private readonly cipher?: FieldCipher,
  ) {}

  async create(c: Conversation): Promise<void> {
    assertTenant(c.tenantId);
    await this.store.execute(
      `INSERT INTO conversation (id, tenant_id, agent_id, channel, status, state, started_at)
       VALUES ($1,$2,$3,$4,$5,'START',$6)
       ON CONFLICT (id) DO NOTHING`,
      [c.id, c.tenantId, c.agentId, c.channel, c.status, c.startedAt],
    );
  }

  async get(tenantId: TenantId, id: Uuid): Promise<Conversation | undefined> {
    assertTenant(tenantId);
    const rows = await this.store.query<ConversationRow>(
      "SELECT * FROM conversation WHERE tenant_id = $1 AND id = $2",
      [tenantId, id],
    );
    const r = rows[0];
    return r === undefined ? undefined : {
      id: r.id,
      tenantId: r.tenant_id,
      agentId: r.agent_id,
      channel: r.channel as Channel,
      status: r.status === "closed" ? "closed" : "open",
      startedAt: iso(r.started_at) ?? "",
      endedAt: iso(r.ended_at),
    };
  }

  async appendTurn(turn: ConversationTurn): Promise<void> {
    const content = await sealText(
      this.cipher, turn.content, `conversation_turn.content:${turn.conversationId}`);
    // Sequence numbers are assigned by the database, not the caller: two channels can append
    // to one conversation concurrently (Part II §120) and must not collide.
    await this.store.execute(
      `INSERT INTO conversation_turn
         (id, tenant_id, conversation_id, sequence_no, speaker, content, intent, channel,
          metadata, created_at)
       SELECT $1, c.tenant_id, $2,
              coalesce((SELECT max(sequence_no) + 1 FROM conversation_turn WHERE conversation_id = $2), 1),
              $3, $4, $5, $6, $7::jsonb, $8
         FROM conversation c WHERE c.id = $2`,
      [
        turn.id === "" ? this.ids.next() : turn.id, turn.conversationId, turn.speaker,
        content, turn.intent ?? null, turn.channel ?? null,
        JSON.stringify(turn.metadata ?? {}), turn.createdAt,
      ],
    );
  }

  async recentTurns(conversationId: Uuid, limit: number): Promise<ConversationTurn[]> {
    const rows = await this.store.query<TurnRow>(
      `SELECT * FROM (
         SELECT * FROM conversation_turn WHERE conversation_id = $1
          ORDER BY sequence_no DESC LIMIT $2
       ) t ORDER BY sequence_no ASC`,
      [conversationId, limit],
    );
    return Promise.all(rows.map(async (r) => ({
      id: r.id,
      conversationId: r.conversation_id,
      sequenceNo: r.sequence_no,
      speaker: r.speaker as ConversationTurn["speaker"],
      content: await openText(
        this.cipher, r.content, `conversation_turn.content:${r.conversation_id}`),
      intent: r.intent ?? undefined,
      channel: (r.channel ?? undefined) as Channel | undefined,
      metadata: r.metadata ?? undefined,
      createdAt: iso(r.created_at) ?? "",
    })));
  }

  async turnCount(conversationId: Uuid): Promise<number> {
    const rows = await this.store.query<{ n: string | number }>(
      "SELECT count(*) AS n FROM conversation_turn WHERE conversation_id = $1",
      [conversationId],
    );
    return Number(rows[0]?.n ?? 0);
  }

  async getState(
    tenantId: TenantId,
    conversationId: Uuid,
  ): Promise<ConversationStateSnapshot | undefined> {
    assertTenant(tenantId);
    const rows = await this.store.query<{
      state: string; summary: string | null; task: Record<string, unknown> | null;
    }>(
      "SELECT state, summary, task FROM conversation WHERE tenant_id = $1 AND id = $2",
      [tenantId, conversationId],
    );
    const r = rows[0];
    if (r === undefined) return undefined;
    const task = r.task as ConversationStateSnapshot["task"] | null;
    return {
      state: r.state as ConversationState,
      systemPrompt: "",
      turnCount: await this.turnCount(conversationId),
      summary: r.summary ?? undefined,
      // An empty jsonb default reads back as `{}`; only a real task has an intent.
      task: task?.intent === undefined ? undefined : task,
    };
  }

  async saveState(
    tenantId: TenantId,
    conversationId: Uuid,
    state: ConversationStateSnapshot,
  ): Promise<void> {
    assertTenant(tenantId);
    await this.store.execute(
      `UPDATE conversation SET state = $3, summary = $4, task = $5::jsonb
        WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId, state.state, state.summary ?? null,
        JSON.stringify(state.task ?? {})],
    );
  }

  async close(tenantId: TenantId, conversationId: Uuid, endedAt: string): Promise<void> {
    assertTenant(tenantId);
    await this.store.execute(
      `UPDATE conversation SET status = 'closed', ended_at = $3, state = 'ENDED'
        WHERE tenant_id = $1 AND id = $2`,
      [tenantId, conversationId, endedAt],
    );
  }

  async list(tenantId: TenantId, agentId: Uuid, limit: number): Promise<Conversation[]> {
    assertTenant(tenantId);
    const rows = await this.store.query<ConversationRow>(
      `SELECT * FROM conversation WHERE tenant_id = $1 AND agent_id = $2
        ORDER BY started_at DESC LIMIT $3`,
      [tenantId, agentId, limit],
    );
    return rows.map((r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      agentId: r.agent_id,
      channel: r.channel as Channel,
      status: r.status === "closed" ? "closed" : "open",
      startedAt: iso(r.started_at) ?? "",
      endedAt: iso(r.ended_at),
    }));
  }
}

export class PGliteKnowledgeRepository implements KnowledgeRepository {
  constructor(
    private readonly store: LocalAgentStore,
    private readonly embeddingModel: string = DEFAULT_EMBEDDING_MODEL,
  ) {}

  async search(query: KnowledgeQuery, embedding: number[]): Promise<EvidenceItem[]> {
    assertTenant(query.tenantId);
    assertEmbedding(embedding);
    const params: unknown[] = [toVectorLiteral(embedding), query.tenantId, this.embeddingModel];
    let sourceFilter = "";
    if (query.sources !== undefined && query.sources.length > 0) {
      params.push([...query.sources]);
      sourceFilter = `AND (c.source_code = ANY($${params.length}::text[]) OR c.source_code = '')`;
    }
    let pageFilter = "";
    if (query.pages !== undefined) {
      // ADR-0019: narrowed here, before the limit, so pages that are not on offer never take the
      // place of ones that are.
      params.push(query.pages.source, query.pages.titles.map((t) => t.trim().toLowerCase()));
      pageFilter = `AND (c.source_code <> $${params.length - 1} OR lower(c.title) = ANY($${params.length}::text[]))`;
    }
    params.push(query.limit ?? 6);

    const rows = await this.store.query<{
      id: string; document_id: string; content: string; title: string; section: string | null;
      version: string; source_code: string; distance: number; sequence_no: number;
    }>(
      `SELECT c.id, c.document_id, c.content, c.title, c.section, c.version, c.source_code, c.sequence_no,
              e.embedding <=> $1 AS distance
         FROM document_embedding e
         JOIN document_chunk c ON c.id = e.chunk_id
        WHERE c.tenant_id = $2 AND e.model_name = $3 ${sourceFilter} ${pageFilter}
        ORDER BY distance ASC
        LIMIT $${params.length}`,
      params,
    );

    const minScore = query.minScore ?? 0;
    return rows
      .map((r) => ({
        id: r.id,
        sourceId: r.source_code === "" ? r.document_id : r.source_code,
        title: r.title,
        section: r.section ?? undefined,
        content: r.content,
        score: 1 - r.distance,
        version: r.version,
        position: r.sequence_no,
      }))
      .filter((e) => e.score >= minScore);
  }

  async upsertChunk(
    chunk: {
      id: Uuid; tenantId: TenantId; documentId: Uuid; sequenceNo: number; content: string;
      section?: string | undefined; title: string; sourceCode: string; version: string;
    },
    embedding: number[],
  ): Promise<void> {
    assertTenant(chunk.tenantId);
    assertEmbedding(embedding);
    await this.store.execute(
      `INSERT INTO document_chunk
         (id, tenant_id, document_id, sequence_no, content, section, title, source_code, version)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (id) DO UPDATE SET content = EXCLUDED.content,
                                      section = EXCLUDED.section,
                                      title = EXCLUDED.title,
                                      version = EXCLUDED.version`,
      [
        chunk.id, chunk.tenantId, chunk.documentId, chunk.sequenceNo, chunk.content,
        chunk.section ?? null, chunk.title, chunk.sourceCode, chunk.version,
      ],
    );
    await this.store.execute(
      `INSERT INTO document_embedding (chunk_id, embedding, model_name)
       VALUES ($1,$2,$3)
       ON CONFLICT (chunk_id) DO UPDATE SET embedding = EXCLUDED.embedding`,
      [chunk.id, toVectorLiteral(embedding), this.embeddingModel],
    );
  }

  async count(tenantId: TenantId): Promise<number> {
    assertTenant(tenantId);
    const rows = await this.store.query<{ n: string | number }>(
      "SELECT count(*) AS n FROM document_chunk WHERE tenant_id = $1",
      [tenantId],
    );
    return Number(rows[0]?.n ?? 0);
  }
}

export class PGliteBusinessCache implements BusinessCache {
  constructor(
    private readonly store: LocalAgentStore,
    private readonly clock: Clock = systemClock,
    private readonly cipher?: FieldCipher,
  ) {}

  async get(tenantId: TenantId, key: string): Promise<BusinessCacheEntry | undefined> {
    assertTenant(tenantId);
    const rows = await this.store.query<{
      tenant_id: string; key: string; entity_type: string; payload: Record<string, unknown>;
      source: string; retrieved_at: string | Date; expires_at: string | Date | null;
    }>("SELECT * FROM local_business_cache WHERE tenant_id = $1 AND key = $2", [tenantId, key]);
    const r = rows[0];
    if (r === undefined) return undefined;
    const expiresAt = iso(r.expires_at);
    return {
      tenantId: r.tenant_id,
      key: r.key,
      entityType: r.entity_type,
      payload: await openJson(
        this.cipher, r.payload,
        protectedColumnAad("local_business_cache", "payload", { tenant_id: r.tenant_id, key: r.key }) ?? "",
      ) as Record<string, unknown>,
      source: r.source,
      retrievedAt: iso(r.retrieved_at) ?? "",
      expiresAt,
      // Part II §128: staleness is computed on read so the answer can disclose it.
      stale: expiresAt !== undefined && new Date(expiresAt) <= this.clock.now(),
    };
  }

  async put(entry: BusinessCacheEntryInput): Promise<void> {
    assertTenant(entry.tenantId);
    const payload = await sealJson(
      this.cipher, entry.payload,
      protectedColumnAad("local_business_cache", "payload", {
        tenant_id: entry.tenantId, key: entry.key,
      }) ?? "",
    );
    await this.store.execute(
      `INSERT INTO local_business_cache
         (tenant_id, key, entity_type, payload, source, retrieved_at, expires_at)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7)
       ON CONFLICT (tenant_id, key) DO UPDATE SET payload = EXCLUDED.payload,
                                                  entity_type = EXCLUDED.entity_type,
                                                  source = EXCLUDED.source,
                                                  retrieved_at = EXCLUDED.retrieved_at,
                                                  expires_at = EXCLUDED.expires_at`,
      [
        entry.tenantId, entry.key, entry.entityType, JSON.stringify(payload),
        entry.source, entry.retrievedAt, entry.expiresAt ?? null,
      ],
    );
  }

  async remove(tenantId: TenantId, key: string): Promise<void> {
    assertTenant(tenantId);
    await this.store.execute(
      "DELETE FROM local_business_cache WHERE tenant_id = $1 AND key = $2", [tenantId, key],
    );
  }

  async purgeExpired(now: string): Promise<number> {
    const rows = await this.store.query<{ key: string }>(
      "DELETE FROM local_business_cache WHERE expires_at IS NOT NULL AND expires_at <= $1 RETURNING key",
      [now],
    );
    return rows.length;
  }
}

export class PGliteSyncQueue implements SyncQueue {
  constructor(
    private readonly store: LocalAgentStore,
    private readonly ids: IdGen = new Uuid7Gen(),
    private readonly clock: Clock = systemClock,
    private readonly cipher?: FieldCipher,
  ) {}

  async enqueue(item: Omit<SyncQueueItem, "id" | "createdAt" | "attempts">): Promise<void> {
    assertTenant(item.tenantId);
    const payload = await sealJson(this.cipher, item.payload, `sync_queue.payload:${item.tenantId}`);
    await this.store.execute(
      `INSERT INTO sync_queue (id, tenant_id, entity, entity_id, operation, payload, created_at)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7)`,
      [
        this.ids.next(), item.tenantId, item.entity, item.entityId, item.operation,
        JSON.stringify(payload), this.clock.now().toISOString(),
      ],
    );
  }

  async pending(limit: number): Promise<SyncQueueItem[]> {
    const rows = await this.store.query<{
      id: string; tenant_id: string; entity: string; entity_id: string; operation: string;
      payload: Record<string, unknown>; attempts: number; last_error: string | null;
      created_at: string | Date;
    }>("SELECT * FROM sync_queue ORDER BY created_at ASC LIMIT $1", [limit]);
    return Promise.all(rows.map(async (r) => ({
      id: r.id,
      tenantId: r.tenant_id,
      entity: r.entity,
      entityId: r.entity_id,
      operation: r.operation as SyncQueueItem["operation"],
      payload: await openJson(
        this.cipher, r.payload, `sync_queue.payload:${r.tenant_id}`,
      ) as Record<string, unknown>,
      attempts: r.attempts,
      lastError: r.last_error ?? undefined,
      createdAt: iso(r.created_at) ?? "",
    })));
  }

  async markSent(id: Uuid): Promise<void> {
    await this.store.execute("DELETE FROM sync_queue WHERE id = $1", [id]);
  }

  async markFailed(id: Uuid, error: string): Promise<void> {
    await this.store.execute(
      "UPDATE sync_queue SET attempts = attempts + 1, last_error = $2 WHERE id = $1",
      [id, error],
    );
  }

  async size(): Promise<number> {
    const rows = await this.store.query<{ n: string | number }>(
      "SELECT count(*) AS n FROM sync_queue",
    );
    return Number(rows[0]?.n ?? 0);
  }
}
