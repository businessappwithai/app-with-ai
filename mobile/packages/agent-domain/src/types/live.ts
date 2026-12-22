import type { TenantId, Uuid } from "./ids.js";

export interface DataRequest {
  tenantId: TenantId;
  agentId: Uuid;
  service: string;         // connector id, e.g. "shipping"
  operation: string;       // e.g. "get_container"
  arguments: Record<string, unknown>;
  maxAgeMs?: number | undefined;
}

/** Part II §132 — the service result contract. */
export interface LiveData {
  source: string;
  retrievedAt: string;
  expiresAt?: string | undefined;
  authority: string;
  data: Record<string, unknown>;
}

export interface LiveDataItem extends LiveData {
  operation: string;
}

export interface ServiceOperation {
  id: string;
  permission: string;
  /** Freshness contract for values this operation returns (Part II §41). */
  maxAgeMs: number;
  /**
   * I-9: this operation's bound, when it differs from the registry's default. ADR-0014: a cold
   * AppWithAI call is four sequential requests (delegate, entities, fields, records).
   */
  timeoutMs?: number | undefined;
  /**
   * ADR-0017: the operation changes the upstream (a person's edit of a record). The gateway runs it
   * only for a caller that asked to write (`ServiceContext.writes`), and never on the read path, so
   * a model's tool call — which only ever reads — cannot reach it (I-4).
   */
  writes?: true | undefined;
}

/**
 * The verified caller a connector acts for (ADR-0014). Filled by the server from the
 * `Authenticator`'s result — never from a request body (I-7, I-8).
 */
export interface ServicePrincipal {
  subjectId: string;
  /** Verified e-mail only (see `AuthContext.email`). */
  email?: string | undefined;
}

export interface ServiceCallPlan {
  service: string;
  operation: string;
  arguments: Record<string, unknown>;
  maxAgeMs?: number | undefined;
}

export interface ServiceContext {
  tenantId: TenantId;
  agentId: Uuid;
  /** Who the call is for. Absent for a caller with no verified identity (fixtures, tests). */
  principal?: ServicePrincipal | undefined;
  /** ADR-0017: the caller is saving a person's edit; only `writes` operations accept it. */
  writes?: boolean | undefined;
  /** Bounded HTTP surface handed to connectors — connectors never build their own client. */
  http: {
    get(path: string, query?: Record<string, string>): Promise<unknown>;
    post(path: string, body: unknown): Promise<unknown>;
  };
}

/** Part II §127 — a row of the on-device business cache. */
export interface BusinessCacheEntry {
  tenantId: TenantId;
  key: string;
  entityType: string;
  payload: Record<string, unknown>;
  source: string;
  retrievedAt: string;
  expiresAt?: string | undefined;
  /** Computed on read: true when past `expiresAt` (Part II §128). */
  stale: boolean;
}
