import type { TenantId, Uuid } from "./ids.js";

export interface SyncShape {
  /** Key in the central shape catalogue (infrastructure/electric/shapes.ts). */
  name: string;
  table: string;
  where: string;
  tenantId: TenantId;
  /** Set for `scope: "agent"` shapes: the agent whose rows this subscription carries. */
  agentId?: Uuid | undefined;
  subjectId?: string | undefined;
}

export interface SyncSubscription {
  id: string;
  shape: string;
  /** Stop streaming and release resources. */
  cancel(): Promise<void>;
}

export interface SyncStatus {
  online: boolean;
  pending: number;
  lastSyncedAt?: string | undefined;
  shapes?: Readonly<Record<string, { rows: number; lastOffset?: string | undefined }>> | undefined;
}

/** Part II §125 — local writes queue until the server accepts them (I-2). */
export interface SyncQueueItem {
  id: Uuid;
  tenantId: TenantId;
  entity: string;
  entityId: Uuid;
  operation: "insert" | "update" | "delete";
  payload: Record<string, unknown>;
  createdAt: string;
  attempts: number;
  lastError?: string | undefined;
}

/** Part II §123 — offline is a first-class state (I-13). */
export type NetworkState = "online" | "degraded" | "offline" | "syncing";
