import type { AuthorityTier } from "../constants.js";
import type { RagProfile } from "./knowledge.js";
import type { KnowledgeQuery } from "./knowledge.js";
import type { MemoryQuery } from "./memory.js";
import type { ServiceCallPlan } from "./live.js";
import type { TaskContext } from "./conversation.js";
import type { AgentSession } from "./session.js";
import type { TenantId, Uuid } from "./ids.js";
import type { ToolCallRecord } from "./tools.js";

export type Channel = "voice" | "chat" | "api";

export type Freshness = "live" | "cached" | "stale";

export interface Provenance {
  sourceType: string;            // e.g. "shipping_service", "document", "memory"
  sourceId?: string | undefined;
  retrievedAt: string;           // ISO
  freshness?: Freshness | undefined;
  confidence?: number | undefined;
  /** Knowledge version / service revision, for reproducibility (I-11). */
  version?: string | undefined;
  title?: string | undefined;
  section?: string | undefined;
}

export interface ContextItem {
  kind: "memory" | "knowledge" | "live" | "turn";
  authority: AuthorityTier;      // I-5 ordering
  content: string;
  provenance: Provenance;        // Part II §133
  tokens: number;                // for budgeting (Part II §69)
  score?: number | undefined;    // retrieval similarity
}

export interface EvidencePack {
  items: readonly ContextItem[];
  usedTokens: number;
  budget: number;
  /** Items dropped by the budget packer, for observability (Part II §104). */
  droppedItems?: number | undefined;
  /** Freshness/uncertainty statements the composer must surface (Part II §128). */
  disclosures?: readonly string[] | undefined;
  /**
   * Tool calls the plan executed while assembling this pack. The runtime merges them into the
   * response so the UI can show action indicators (Part II §119) and traces stay complete.
   */
  toolCalls?: readonly ToolCallRecord[] | undefined;
  /**
   * The plan that produced this pack (Part II §43). Carried on the pack so the runtime and the
   * model see the same classified intent/entities instead of each re-deriving them.
   */
  plan?: {
    readonly intent: string;
    readonly entities: Record<string, unknown>;
    readonly clarification?: string | undefined;
  } | undefined;
}

/** Part II §41 — how old local data may be before the planner must go live. */
export interface FreshnessPolicy {
  readonly maxAgeMs: number;
  readonly allowStaleOffline: boolean;
}

export interface DataRequirement {
  key: string;
  maxAgeMs: number;
  allowRemote: boolean;
}

/** Part II §44 / §III.8 — what the runtime hands the ContextManager each turn. */
export interface ContextRequest {
  session: AgentSession;
  input: string;
  channel: Channel;
  /** I-13: planners must degrade instead of failing when the device is offline. */
  offline?: boolean | undefined;
  /** Retrieval profile from the active agent package (Part II §35). */
  ragProfile?: RagProfile | undefined;
  budgetTokens?: number | undefined;
}

/**
 * Who the plan is for. Part II §43's `plan(input, state)` carried no tenancy, which I-7 requires
 * of every data-touching call; the scope is passed explicitly rather than captured at
 * construction, because one agent instance serves many sessions. See ADR-0007.
 */
export interface PlanScope {
  tenantId: TenantId;
  agentId: Uuid;
  conversationId: Uuid;
  subjectType?: string | undefined;
  subjectId?: string | undefined;
  channel: Channel;
  offline: boolean;
}

/** Part II §43 — the plan that decides which sources are consulted this turn. */
export interface ContextPlan {
  intent: string;
  entities: Record<string, unknown>;
  memoryQueries: readonly MemoryQuery[];
  knowledgeQuery?: KnowledgeQuery | undefined;
  serviceCalls: readonly ServiceCallPlan[];
  task: TaskContext;
  /** Set when the planner needs the user to disambiguate (Part II §130). */
  clarification?: string | undefined;
}
