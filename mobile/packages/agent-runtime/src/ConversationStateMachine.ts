import {
  AppError,
  type AgentSession, type ConversationState, type ConversationStateMachine,
  type ConversationStateSnapshot,
} from "@lap/agent-domain";

export type StateEvent =
  | "input" | "context_ready" | "tool_required" | "answered" | "denied" | "end";

/**
 * Part II §50 — deterministic transitions. Encoded as a table so an illegal move is a data
 * question, not a code path, and so the whole machine can be asserted in one test.
 */
const TRANSITIONS: Record<ConversationState, Partial<Record<StateEvent, ConversationState>>> = {
  START: { input: "GREETING", end: "ENDING" },
  GREETING: {
    input: "UNDERSTANDING_PURPOSE", context_ready: "UNDERSTANDING_PURPOSE",
    tool_required: "EXECUTING_TOOL", answered: "ANSWERING", denied: "ANSWERING", end: "ENDING",
  },
  IDENTIFYING_CALLER: {
    input: "UNDERSTANDING_PURPOSE", context_ready: "UNDERSTANDING_PURPOSE",
    answered: "ANSWERING", denied: "ANSWERING", end: "ENDING",
  },
  // A turn can be answered straight out of UNDERSTANDING_PURPOSE: a greeting or a clarification
  // needs no retrieval, and the machine must describe what the runtime actually does.
  UNDERSTANDING_PURPOSE: {
    input: "RETRIEVING_CONTEXT", context_ready: "RETRIEVING_CONTEXT",
    tool_required: "EXECUTING_TOOL", answered: "ANSWERING", denied: "ANSWERING", end: "ENDING",
  },
  RETRIEVING_CONTEXT: {
    tool_required: "EXECUTING_TOOL", context_ready: "ANSWERING", answered: "ANSWERING",
    denied: "ANSWERING", end: "ENDING",
  },
  EXECUTING_TOOL: { answered: "ANSWERING", denied: "ANSWERING", end: "ENDING" },
  ANSWERING: {
    input: "UNDERSTANDING_PURPOSE", answered: "ANSWERING", tool_required: "EXECUTING_TOOL",
    denied: "ANSWERING", end: "ENDING",
  },
  CONFIRMING: { answered: "ANSWERING", input: "UNDERSTANDING_PURPOSE", end: "ENDING" },
  ESCALATING: { end: "ENDING" },
  ENDING: { end: "ENDED" },
  ENDED: {},
};

export class DefaultConversationStateMachine implements ConversationStateMachine {
  private readonly snapshots = new Map<string, ConversationStateSnapshot>();

  constructor(private readonly systemPrompt = "") {}

  current(session: AgentSession): ConversationStateSnapshot {
    const existing = this.snapshots.get(session.conversationId);
    if (existing !== undefined) return existing;
    const fresh: ConversationStateSnapshot = {
      state: "START",
      systemPrompt: this.systemPrompt,
      turnCount: 0,
      task: { intent: "unknown", entities: {}, status: "new" },
    };
    this.snapshots.set(session.conversationId, fresh);
    return fresh;
  }

  load(session: AgentSession, snapshot: ConversationStateSnapshot): void {
    this.snapshots.set(session.conversationId, snapshot);
  }

  transition(session: AgentSession, to: ConversationState): ConversationStateSnapshot {
    const snapshot = { ...this.current(session), state: to };
    this.snapshots.set(session.conversationId, snapshot);
    return snapshot;
  }

  next(from: ConversationState, event: StateEvent): ConversationState {
    const to = TRANSITIONS[from]?.[event];
    if (to === undefined) {
      // A missing transition is a programming error, not a runtime condition (§0.7).
      throw AppError.of("internal", `illegal conversation transition: ${from} --${event}-->`);
    }
    return to;
  }

  /** Records what the turn produced so the next turn starts from real state. */
  update(session: AgentSession, patch: Partial<ConversationStateSnapshot>): ConversationStateSnapshot {
    const snapshot = { ...this.current(session), ...patch };
    this.snapshots.set(session.conversationId, snapshot);
    return snapshot;
  }

  end(session: AgentSession): void {
    const snapshot = this.current(session);
    this.snapshots.set(session.conversationId, { ...snapshot, state: "ENDED" });
  }
}
