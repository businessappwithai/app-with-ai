import type {
  BusinessCache, BusinessCacheEntry, BusinessCacheEntryInput, ContextItem, Conversation,
  ConversationRepository, ConversationStateSnapshot, ConversationTurn, DataRequest, EvidenceItem,
  KnowledgeQuery, KnowledgeRepository, LiveData, LocalAgentStore, MemoryItem, MemoryQuery,
  MemoryRepository, MemorySemanticQuery, RemoteAgentStore, Result, SyncQueue, SyncQueueItem,
  SyncShape, SyncStatus, SyncStore, SyncSubscription, TenantId, Uuid, VectorSearchRequest,
} from "../src/index.js";
import { AppError, err, ok } from "../src/index.js";

/** Records every statement so tests can assert tenancy filters (I-7). */
export class TestLocalAgentStore implements LocalAgentStore {
  readonly statements: { sql: string; params: unknown[] }[] = [];
  readonly vectorSearches: VectorSearchRequest[] = [];
  closed = false;
  private queued: unknown[][] = [];
  private vectorResults: ContextItem[] = [];

  queueRows(rows: unknown[]): void { this.queued.push(rows); }
  setVectorResults(items: ContextItem[]): void { this.vectorResults = items; }

  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    this.statements.push({ sql, params });
    return (this.queued.shift() ?? []) as T[];
  }
  async execute(sql: string, params: unknown[] = []): Promise<void> {
    this.statements.push({ sql, params });
  }
  async transaction<T>(fn: () => Promise<T>): Promise<T> { return fn(); }
  async vectorSearch(req: VectorSearchRequest): Promise<ContextItem[]> {
    this.vectorSearches.push(req);
    return this.vectorResults;
  }
  async close(): Promise<void> { this.closed = true; }
}

export class TestMemoryRepository implements MemoryRepository {
  readonly items: MemoryItem[] = [];
  async find(q: MemoryQuery): Promise<MemoryItem[]> {
    return this.items.filter((m) =>
      m.tenantId === q.tenantId && m.agentId === q.agentId &&
      (q.scope === undefined || m.scope === q.scope) &&
      (q.subjectId === undefined || m.subjectId === q.subjectId) &&
      (q.keys === undefined || q.keys.includes(m.key)));
  }
  async semanticSearch(q: MemorySemanticQuery): Promise<MemoryItem[]> { return this.find(q); }
  async save(item: MemoryItem): Promise<void> {
    const i = this.items.findIndex((m) => m.id === item.id);
    if (i >= 0) this.items[i] = item; else this.items.push(item);
  }
  async delete(tenantId: TenantId, id: Uuid): Promise<void> {
    const i = this.items.findIndex((m) => m.id === id && m.tenantId === tenantId);
    if (i >= 0) this.items.splice(i, 1);
  }
}

export class TestConversationRepository implements ConversationRepository {
  readonly conversations = new Map<Uuid, Conversation>();
  readonly turns: ConversationTurn[] = [];
  readonly states = new Map<Uuid, ConversationStateSnapshot>();

  async create(c: Conversation): Promise<void> { this.conversations.set(c.id, c); }
  async get(tenantId: TenantId, id: Uuid): Promise<Conversation | undefined> {
    const c = this.conversations.get(id);
    return c?.tenantId === tenantId ? c : undefined;   // I-7
  }
  async appendTurn(turn: ConversationTurn): Promise<void> { this.turns.push(turn); }
  async recentTurns(conversationId: Uuid, limit: number): Promise<ConversationTurn[]> {
    return this.turns.filter((t) => t.conversationId === conversationId).slice(-limit);
  }
  async turnCount(conversationId: Uuid): Promise<number> {
    return this.turns.filter((t) => t.conversationId === conversationId).length;
  }
  async getState(_t: TenantId, id: Uuid): Promise<ConversationStateSnapshot | undefined> {
    return this.states.get(id);
  }
  async saveState(_t: TenantId, id: Uuid, s: ConversationStateSnapshot): Promise<void> {
    this.states.set(id, s);
  }
  async close(tenantId: TenantId, id: Uuid, endedAt: string): Promise<void> {
    const c = await this.get(tenantId, id);
    if (c) this.conversations.set(id, { ...c, status: "closed", endedAt });
  }
  async list(tenantId: TenantId, agentId: Uuid, limit: number): Promise<Conversation[]> {
    return [...this.conversations.values()]
      .filter((c) => c.tenantId === tenantId && c.agentId === agentId).slice(0, limit);
  }
}

export class TestKnowledgeRepository implements KnowledgeRepository {
  items: EvidenceItem[] = [];
  async search(query: KnowledgeQuery): Promise<EvidenceItem[]> {
    return this.items.slice(0, query.limit ?? 6);
  }
  async upsertChunk(): Promise<void> {}
  async count(): Promise<number> { return this.items.length; }
}

export class TestBusinessCache implements BusinessCache {
  readonly entries = new Map<string, BusinessCacheEntry>();
  async get(tenantId: TenantId, key: string): Promise<BusinessCacheEntry | undefined> {
    return this.entries.get(`${tenantId}:${key}`);
  }
  async put(e: BusinessCacheEntryInput): Promise<void> {
    this.entries.set(`${e.tenantId}:${e.key}`, { ...e, stale: false });
  }
  async remove(tenantId: TenantId, key: string): Promise<void> {
    this.entries.delete(`${tenantId}:${key}`);
  }
  async purgeExpired(): Promise<number> { return 0; }
}

export class TestSyncQueue implements SyncQueue {
  readonly items: SyncQueueItem[] = [];
  async enqueue(item: Omit<SyncQueueItem, "id" | "createdAt" | "attempts">): Promise<void> {
    this.items.push({
      ...item, id: `q-${this.items.length + 1}`, createdAt: new Date().toISOString(), attempts: 0,
    });
  }
  async pending(limit: number): Promise<SyncQueueItem[]> { return this.items.slice(0, limit); }
  async markSent(id: Uuid): Promise<void> {
    const i = this.items.findIndex((x) => x.id === id);
    if (i >= 0) this.items.splice(i, 1);
  }
  async markFailed(id: Uuid, error: string): Promise<void> {
    const it = this.items.find((x) => x.id === id);
    if (it) { it.attempts += 1; it.lastError = error; }
  }
  async size(): Promise<number> { return this.items.length; }
}

export class TestRemoteAgentStore implements RemoteAgentStore {
  memories: MemoryItem[] = [];
  knowledge: ContextItem[] = [];
  live: LiveData | undefined;
  failWith: AppError | undefined;
  readonly saved: MemoryItem[] = [];
  readonly requests: DataRequest[] = [];

  async queryMemory(req: MemoryQuery): Promise<MemoryItem[]> {
    return this.memories.filter((m) => m.tenantId === req.tenantId);   // I-7
  }
  async saveMemory(m: MemoryItem): Promise<void> { this.saved.push(m); }
  async retrieveKnowledge(): Promise<ContextItem[]> { return this.knowledge; }
  readonly updates: DataRequest[] = [];
  async updateBusinessData(req: DataRequest): Promise<Result<LiveData>> {
    this.updates.push(req);
    if (this.failWith) return err(this.failWith);
    return this.live
      ? ok(this.live)
      : err(AppError.of("not_found", `no fixture for ${req.operation}`));
  }
  async fetchBusinessData(req: DataRequest): Promise<Result<LiveData>> {
    this.requests.push(req);
    if (this.failWith) return err(this.failWith);
    return this.live
      ? ok(this.live)
      : err(AppError.of("not_found", `no fixture for ${req.operation}`));
  }
}

export class TestSyncStore implements SyncStore {
  readonly subscriptions: SyncShape[] = [];
  status: SyncStatus = { online: true, pending: 0 };
  flushed = 0;

  async subscribe(shape: SyncShape): Promise<SyncSubscription> {
    this.subscriptions.push(shape);
    return { id: `sub-${this.subscriptions.length}`, shape: shape.name, cancel: async () => {} };
  }
  async unsubscribe(): Promise<void> {}
  async getStatus(): Promise<SyncStatus> { return this.status; }
  async flushPendingChanges(): Promise<void> { this.flushed += 1; }
}
