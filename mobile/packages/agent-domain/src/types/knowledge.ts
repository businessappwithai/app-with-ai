import type { TenantId, Uuid } from "./ids.js";

export interface KnowledgeQuery {
  tenantId: TenantId;
  agentId: Uuid;
  text: string;
  embedding?: readonly number[] | undefined;
  limit?: number | undefined;
  /** RAG profile code, for tracing which profile produced the query (Part II §35). */
  profile?: string | undefined;
  /**
   * Knowledge source codes the query may read. Distinct from `profile`: a profile *selects*
   * sources, it is not itself one, and conflating them silently returns zero results.
   */
  sources?: readonly string[] | undefined;
  /**
   * ADR-0019: of this one source, only the pages with these titles (compared without case). Every
   * other source is unaffected. An empty list means none of its pages.
   */
  pages?: KnowledgePages | undefined;
  minScore?: number | undefined;
}

export interface KnowledgePages {
  source: string;
  titles: readonly string[];
}

/** Part II §133 — every RAG result is provenance-complete. */
export interface EvidenceItem {
  id: Uuid;
  sourceId: string;
  title: string;
  section?: string | undefined;
  content: string;
  score: number;
  version: string;
  effectiveFrom?: string | undefined;
  effectiveUntil?: string | undefined;
  /** Where the chunk stands in its document, so the parts of one section are read in order. */
  position?: number | undefined;
}

export interface KnowledgeDocument {
  id: Uuid;
  knowledgeSourceId: Uuid;
  title: string;
  documentType?: string | undefined;
  language?: string | undefined;
  externalUri?: string | undefined;
  checksum?: string | undefined;
  content: string;
}

export interface DocumentChunk {
  id: Uuid;
  documentId: Uuid;
  sequenceNo: number;
  content: string;
  section?: string | undefined;
  pageNo?: number | undefined;
  metadata?: Record<string, unknown> | undefined;
}

/** Part II §35 — retrieval configuration owned by an agent package. */
export interface RagProfile {
  code: string;
  version: string;
  retrieveK: number;
  selectK: number;
  minScore: number;
  maxChunkTokens: number;
  sources: readonly string[];
  /** Prefer local PGlite retrieval before asking the server (Part II §34). */
  strategy: "local_only" | "local_first" | "hybrid" | "remote_first";
}
