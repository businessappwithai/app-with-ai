import type {
  BusinessCacheEntry, ContextItem, Conversation, ConversationStateSnapshot, ConversationTurn,
  DataRequest, EvidenceItem, KnowledgeQuery, LiveData, MemoryItem, MemoryQuery,
  MemorySemanticQuery, SyncQueueItem, SyncShape, SyncStatus, SyncSubscription, TenantId, Uuid,
} from "../types/index.js";
import type { Result } from "../result.js";

export interface VectorSearchRequest {
  table: "memory_embedding" | "document_embedding";
  queryEmbedding: number[];      // length MUST equal EMBEDDING_DIM (I-10)
  limit: number;
  tenantId: TenantId;
  filter?: Record<string, unknown> | undefined;
}

/** I-1: the only door to the on-device database. PGlite types never cross this line. */
export interface LocalAgentStore {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>;
  execute(sql: string, params?: unknown[]): Promise<void>;
  transaction<T>(fn: () => Promise<T>): Promise<T>;
  vectorSearch(req: VectorSearchRequest): Promise<ContextItem[]>;
  close(): Promise<void>;
}

export interface RemoteAgentStore {
  queryMemory(req: MemoryQuery): Promise<MemoryItem[]>;
  saveMemory(m: MemoryItem): Promise<void>;
  retrieveKnowledge(req: KnowledgeQuery): Promise<ContextItem[]>;
  fetchBusinessData(req: DataRequest): Promise<Result<LiveData>>;
  /**
   * ADR-0017: saves a person's edit through an operation marked `writes`. Never called by the
   * runtime or a tool — only by a screen the person filled in and pressed Save on (I-4).
   */
  updateBusinessData(req: DataRequest): Promise<Result<LiveData>>;
}

export interface SyncStore {
  subscribe(shape: SyncShape): Promise<SyncSubscription>;
  unsubscribe(subscriptionId: string): Promise<void>;
  getStatus(): Promise<SyncStatus>;
  flushPendingChanges(): Promise<void>;
}

/** Repositories are thin, tenant-scoped views over LocalAgentStore (I-1, I-7). */
export interface MemoryRepository {
  find(query: MemoryQuery): Promise<MemoryItem[]>;
  semanticSearch(query: MemorySemanticQuery, embedding: number[]): Promise<MemoryItem[]>;
  save(item: MemoryItem, embedding?: number[]): Promise<void>;
  delete(tenantId: TenantId, id: Uuid): Promise<void>;
}

export interface ConversationRepository {
  create(c: Conversation): Promise<void>;
  get(tenantId: TenantId, id: Uuid): Promise<Conversation | undefined>;
  appendTurn(turn: ConversationTurn): Promise<void>;
  recentTurns(conversationId: Uuid, limit: number): Promise<ConversationTurn[]>;
  turnCount(conversationId: Uuid): Promise<number>;
  getState(tenantId: TenantId, conversationId: Uuid): Promise<ConversationStateSnapshot | undefined>;
  saveState(tenantId: TenantId, conversationId: Uuid, state: ConversationStateSnapshot): Promise<void>;
  close(tenantId: TenantId, conversationId: Uuid, endedAt: string): Promise<void>;
  list(tenantId: TenantId, agentId: Uuid, limit: number): Promise<Conversation[]>;
}

export interface KnowledgeRepository {
  search(query: KnowledgeQuery, embedding: number[]): Promise<EvidenceItem[]>;
  upsertChunk(chunk: {
    id: Uuid; tenantId: TenantId; documentId: Uuid; sequenceNo: number; content: string;
    section?: string | undefined; title: string; sourceCode: string; version: string;
  }, embedding: number[]): Promise<void>;
  count(tenantId: TenantId): Promise<number>;
}

export interface BusinessCacheEntryInput {
  tenantId: TenantId;
  key: string;
  entityType: string;
  payload: Record<string, unknown>;
  source: string;
  retrievedAt: string;
  expiresAt?: string | undefined;
}

/** Part II §127 — offline-valuable business data with strict TTLs (I-13). */
export interface BusinessCache {
  get(tenantId: TenantId, key: string): Promise<BusinessCacheEntry | undefined>;
  put(entry: BusinessCacheEntryInput): Promise<void>;
  /** Forgets one answer: the service has since refused it, so it may not be shown again, offline included. */
  remove(tenantId: TenantId, key: string): Promise<void>;
  purgeExpired(now: string): Promise<number>;
}

/** Part II §125 — the outbox for device-originated writes (I-2). */
export interface SyncQueue {
  enqueue(item: Omit<SyncQueueItem, "id" | "createdAt" | "attempts">): Promise<void>;
  pending(limit: number): Promise<SyncQueueItem[]>;
  markSent(id: Uuid): Promise<void>;
  markFailed(id: Uuid, error: string): Promise<void>;
  size(): Promise<number>;
}
