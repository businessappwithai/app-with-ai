import type {
  AgentResponse, AgentSession, ContextPlan, ContextRequest, ConversationState,
  ConversationStateSnapshot, EnrichmentRequest, EnrichmentResult, EvidencePack,
  GenerationRequest, KnowledgeQuery, MemoryItem, MemoryQuery, ModelDelta, ModelProposal,
  ModelResponse, PolicyDecision, SessionInput, StructuredGenerationRequest, Tool,
  ToolAction, ToolCallRecord, ToolContext, ToolDescriptor, UserInput, EvidenceItem, PlanScope,
} from "../types/index.js";

export interface LanguageModel {
  readonly id: string;
  generate(req: GenerationRequest): Promise<ModelResponse>;
  generateStream(req: GenerationRequest): AsyncIterable<ModelDelta>;
  generateStructured<T = ModelProposal>(req: StructuredGenerationRequest): Promise<T>;
}

export interface Embedder {
  /** returns vectors of length EMBEDDING_DIM (I-10). */
  embed(texts: string[]): Promise<number[][]>;
  readonly dim: number;
  readonly model: string;
}

export interface ContextManager {
  build(req: ContextRequest): Promise<EvidencePack>;
}

export interface ContextPlanner {
  plan(input: string, state: ConversationStateSnapshot, scope: PlanScope): Promise<ContextPlan>;
}

export interface MemoryManager {
  recall(req: MemoryQuery): Promise<MemoryItem[]>;
  observe(
    session: AgentSession,
    input: UserInput,
    proposal: ModelProposal,
    toolResult: unknown,
  ): Promise<void>;
  /** Part II §65 — deterministic, policy-driven, never "last write wins" by accident. */
  resolveConflict(candidate: MemoryItem, existing: MemoryItem): MemoryItem;
  enrich(req: EnrichmentRequest): Promise<EnrichmentResult>;
}

export interface RagService {
  search(query: KnowledgeQuery): Promise<{ items: EvidenceItem[]; degraded: boolean }>;
}

export interface ToolRegistry {
  get(name: string): Tool | undefined;
  list(): readonly ToolDescriptor[];
  register(tool: Tool): void;
  execute(action: ToolAction, ctx: ToolContext): Promise<ToolCallRecord>;
}

export interface PolicyEngine {
  validate(proposal: ModelProposal, session: AgentSession): Promise<PolicyDecision>;
}

export interface ConversationStateMachine {
  current(session: AgentSession): ConversationStateSnapshot;
  load(session: AgentSession, snapshot: ConversationStateSnapshot): void;
  transition(session: AgentSession, to: ConversationState): ConversationStateSnapshot;
  /** Deterministic next state given what happened this turn (Part II §50). */
  next(
    from: ConversationState,
    event: "input" | "context_ready" | "tool_required" | "answered" | "denied" | "end",
  ): ConversationState;
  end(session: AgentSession): void;
}

export interface AgentRuntime {
  startSession(input: SessionInput): Promise<AgentSession>;
  process(session: AgentSession, input: UserInput): Promise<AgentResponse>;
  endSession(session: AgentSession): Promise<void>;
}
