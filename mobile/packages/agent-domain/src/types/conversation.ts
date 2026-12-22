import type { Channel } from "./context.js";
import type { TenantId, Uuid } from "./ids.js";

/** Part II §50. Union of string literals rather than a TS enum: `isolatedModules`-safe. */
export const CONVERSATION_STATES = [
  "START", "GREETING", "IDENTIFYING_CALLER", "UNDERSTANDING_PURPOSE",
  "RETRIEVING_CONTEXT", "ANSWERING", "EXECUTING_TOOL", "CONFIRMING",
  "ESCALATING", "ENDING", "ENDED",
] as const;
export type ConversationState = (typeof CONVERSATION_STATES)[number];

export interface Conversation {
  id: Uuid;
  tenantId: TenantId;
  agentId: Uuid;
  channel: Channel;
  status: "open" | "closed";
  startedAt: string;
  endedAt?: string | undefined;
}

export interface ConversationTurn {
  id: Uuid;
  conversationId: Uuid;
  sequenceNo: number;
  speaker: "user" | "agent" | "system" | "tool";
  content: string;
  intent?: string | undefined;
  channel?: Channel | undefined;
  metadata?: Record<string, unknown> | undefined;
  createdAt: string;
}

/** Snapshot the state machine and planner read (Part II §45). */
export interface ConversationStateSnapshot {
  state: ConversationState;
  systemPrompt: string;
  caller?: Record<string, unknown> | undefined;
  task?: TaskContext | undefined;
  turnCount: number;
  /** Rolling summary once the window is exceeded (Part II §70). */
  summary?: string | undefined;
}

export interface TaskContext {
  intent: string;
  entities: Record<string, unknown>;
  status: "new" | "in_progress" | "resolved" | "escalated";
}

/** I-11: every conversation records the versions it ran under (Part II §116). */
export interface RuntimeVersions {
  agentTypeVersion: string;
  agentVersion: string;
  modelVersion: string;
  ragVersion: string;
  policyVersion: string;
  toolVersion: string;
  runtimeVersion: string;
}
