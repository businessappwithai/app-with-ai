import type { Provenance } from "./context.js";
import type { TenantId, Uuid } from "./ids.js";

export type MemoryScope =
  | "global" | "agent_type" | "agent_instance" | "tenant"
  | "user" | "organization" | "caller" | "customer"
  | "conversation" | "task" | "domain";

export const MEMORY_SCOPES: readonly MemoryScope[] = [
  "global", "agent_type", "agent_instance", "tenant",
  "user", "organization", "caller", "customer",
  "conversation", "task", "domain",
];

export interface MemoryItem {
  id: Uuid;
  tenantId: TenantId;
  agentId: Uuid;
  scope: MemoryScope;
  subjectType?: string | undefined;
  subjectId?: string | undefined;
  key: string;
  value: unknown;
  confidence?: number | undefined;
  source?: Provenance | undefined;
  validFrom?: string | undefined;
  validUntil?: string | undefined;
  updatedAt?: string | undefined;
}

/** I-8: a query without tenant + agent scoping is not expressible. */
export interface MemoryQuery {
  tenantId: TenantId;
  agentId: Uuid;
  scope?: MemoryScope | undefined;
  subjectType?: string | undefined;
  subjectId?: string | undefined;
  keys?: readonly string[] | undefined;
  limit?: number | undefined;
  /** Only memories valid at this instant (ISO). Defaults to now. */
  asOf?: string | undefined;
}

export interface MemorySemanticQuery extends MemoryQuery {
  text: string;
  embedding?: readonly number[] | undefined;
}

export interface EnrichmentRequest {
  tenantId: TenantId;
  agentId: Uuid;
  subjectType: string;
  subjectId: string;
  /** Service operations permitted to enrich this subject (Part II §16). */
  operations: readonly string[];
}

export interface EnrichmentResult {
  facts: readonly MemoryItem[];
  live: readonly MemoryItem[];
  errors: readonly string[];
}
