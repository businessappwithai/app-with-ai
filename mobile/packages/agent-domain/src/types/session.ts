import type { Channel, EvidencePack } from "./context.js";
import type { RuntimeVersions } from "./conversation.js";
import type { TenantId, Uuid } from "./ids.js";
import type { ToolCallRecord } from "./tools.js";

export interface SessionInput {
  tenantId: TenantId;
  agentId: Uuid;
  channel: Channel;
  subjectId?: string | undefined;
  subjectType?: string | undefined;
  /** Continue an existing conversation across channels (Part II §120). */
  conversationId?: Uuid | undefined;
}

export interface AgentSession {
  id: Uuid;
  tenantId: TenantId;
  agentId: Uuid;
  conversationId: Uuid;
  channel: Channel;
  subjectId?: string | undefined;
  subjectType?: string | undefined;
  versions: RuntimeVersions;
}

export interface UserInput {
  text: string;
  channel: Channel;
  /** Voice partials are processed but never committed as a turn (Part II §56). */
  partial?: boolean | undefined;
}

export interface AgentResponse {
  text: string;
  evidence: EvidencePack;
  toolCalls: readonly ToolCallRecord[];
  disclosures: readonly string[];   // freshness/uncertainty disclosures (Part II §128)
  intent?: string | undefined;
  state?: string | undefined;
  /** Set when the response was produced without network access (I-13). */
  offline?: boolean | undefined;
}
