import type { EvidencePack } from "./context.js";
import type { ConversationStateSnapshot } from "./conversation.js";
import type { ToolAction } from "./tools.js";

export interface GenerationRequest {
  prompt: string;
  system?: string | undefined;
  maxOutputTokens?: number | undefined;
  temperature?: number | undefined;
  stop?: readonly string[] | undefined;
  /** Correlates model calls with a conversation for tracing (Part II §105). */
  traceId?: string | undefined;
}

export interface StructuredGenerationRequest {
  evidence: EvidencePack;
  state: ConversationStateSnapshot;
  input: string;
  /** Tools the model may propose — descriptors only, never executables (I-4). */
  tools: readonly { name: string; description: string; schema: Record<string, unknown> }[];
  system?: string | undefined;
  temperature?: number | undefined;
  traceId?: string | undefined;
}

export interface ModelResponse {
  text: string;
  tokensIn: number;
  tokensOut: number;
  model: string;
  finishReason: "stop" | "length" | "error";
}

export interface ModelDelta {
  text: string;
  done: boolean;
}

/** I-4: the model PROPOSES. It never executes, writes memory, or answers directly. */
export interface ModelProposal {
  /** Classified intent (Part II §130). */
  intent: string;
  entities: Record<string, unknown>;
  /** Requested tool call, if the model believes live data is required. */
  action?: ToolAction | undefined;
  /** Draft answer text; only emitted after policy validation (I-6). */
  answer?: string | undefined;
  /** Ids of evidence items the draft relies on; empty means ungrounded (I-6). */
  citations: readonly string[];
  confidence: number;
  /** Set when the model wants to ask the user something instead of answering. */
  clarification?: string | undefined;
}

export interface PolicyDecision {
  allowed: boolean;
  action?: ToolAction | undefined;
  reason?: string | undefined;
  /** Violated rule id, e.g. "requires_grounding" — surfaced in traces (Part II §104). */
  rule?: string | undefined;
  /** Safe text the runtime should say when a proposal is rejected. */
  saferResponse?: string | undefined;
}
