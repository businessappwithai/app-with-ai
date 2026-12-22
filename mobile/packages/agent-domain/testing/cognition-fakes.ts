import type {
  AgentSession, Asr, ContextManager, ContextPlan, ContextPlanner, ContextRequest,
  ConversationState, ConversationStateMachine, ConversationStateSnapshot, Embedder,
  EnrichmentRequest, EnrichmentResult, EvidencePack, GenerationRequest, KnowledgeQuery,
  LanguageModel, MemoryItem, MemoryManager, MemoryQuery, ModelDelta, ModelProposal,
  ModelResponse, NativeModelBridge, NativeSpeechBridge, NetworkMonitor, NetworkState,
  PolicyDecision, PolicyEngine, RagService, Tool, ToolAction, ToolCallRecord, ToolContext,
  ToolDescriptor, ToolRegistry, Tts, Vad, EvidenceItem,
} from "../src/index.js";
import { EMBEDDING_DIM } from "../src/index.js";
import { fakeEvidence, fakeProposal, fakeStateSnapshot } from "./factories.js";

export class TestLLM implements LanguageModel {
  readonly id = "test-llm";
  readonly calls: unknown[] = [];
  constructor(
    private readonly proposal: Partial<ModelProposal> = {},
    private readonly text = "test answer",
  ) {}
  async generate(req: GenerationRequest): Promise<ModelResponse> {
    this.calls.push(req);
    return { text: this.text, tokensIn: 10, tokensOut: 5, model: this.id, finishReason: "stop" };
  }
  async *generateStream(req: GenerationRequest): AsyncIterable<ModelDelta> {
    this.calls.push(req);
    for (const part of this.text.split(" ")) yield { text: `${part} `, done: false };
    yield { text: "", done: true };
  }
  async generateStructured<T = ModelProposal>(req: unknown): Promise<T> {
    this.calls.push(req);
    return fakeProposal(this.proposal) as T;
  }
}

/** Deterministic embedder: stable vectors without loading a model (I-11). */
export class TestEmbedder implements Embedder {
  readonly dim = EMBEDDING_DIM;
  readonly model = "test-embedder";
  readonly embedded: string[] = [];
  async embed(texts: string[]): Promise<number[][]> {
    this.embedded.push(...texts);
    return texts.map((t) => {
      const v = new Array<number>(this.dim).fill(0);
      for (let i = 0; i < t.length; i++) {
        const idx = t.charCodeAt(i) % this.dim;
        v[idx] = (v[idx] ?? 0) + 1;
      }
      const norm = Math.hypot(...v) || 1;
      return v.map((x) => x / norm);
    });
  }
}

export class TestContextManager implements ContextManager {
  readonly requests: ContextRequest[] = [];
  constructor(private readonly pack: EvidencePack = fakeEvidence()) {}
  async build(req: ContextRequest): Promise<EvidencePack> {
    this.requests.push(req);
    return this.pack;
  }
}

export class TestContextPlanner implements ContextPlanner {
  constructor(private readonly result: Partial<ContextPlan> = {}) {}
  async plan(input: string, _state?: unknown, _scope?: unknown): Promise<ContextPlan> {
    return {
      intent: "unknown",
      entities: {},
      memoryQueries: [],
      serviceCalls: [],
      task: { intent: "unknown", entities: {}, status: "new" },
      ...this.result,
      ...(input.length === 0 ? { clarification: "Could you repeat that?" } : {}),
    };
  }
}

export class TestMemoryManager implements MemoryManager {
  readonly observations: unknown[] = [];
  items: MemoryItem[] = [];
  async recall(req: MemoryQuery): Promise<MemoryItem[]> {
    return this.items.filter((m) => m.tenantId === req.tenantId && m.agentId === req.agentId);
  }
  async observe(...args: unknown[]): Promise<void> { this.observations.push(args); }
  resolveConflict(candidate: MemoryItem, existing: MemoryItem): MemoryItem {
    return (candidate.confidence ?? 0) >= (existing.confidence ?? 0) ? candidate : existing;
  }
  async enrich(_req: EnrichmentRequest): Promise<EnrichmentResult> {
    return { facts: this.items, live: [], errors: [] };
  }
}

export class TestRagService implements RagService {
  items: EvidenceItem[] = [];
  degraded = false;
  readonly queries: KnowledgeQuery[] = [];
  async search(query: KnowledgeQuery): Promise<{ items: EvidenceItem[]; degraded: boolean }> {
    this.queries.push(query);
    return { items: this.items, degraded: this.degraded };
  }
}

export class TestToolRegistry implements ToolRegistry {
  executed = 0;
  readonly actions: ToolAction[] = [];
  private readonly tools = new Map<string, Tool>();
  constructor(private readonly record?: ToolCallRecord) {}

  get(name: string): Tool | undefined { return this.tools.get(name); }
  list(): readonly ToolDescriptor[] { return [...this.tools.values()].map((t) => t.descriptor()); }
  register(tool: Tool): void { this.tools.set(tool.descriptor().id, tool); }
  async execute(action: ToolAction, _ctx: ToolContext): Promise<ToolCallRecord> {
    this.executed += 1;
    this.actions.push(action);
    return this.record ?? {
      tool: action.name,
      args: action.args,
      result: {
        ok: true,
        data: { status: "DISCHARGED" },
        provenance: { sourceType: "test_service", retrievedAt: "2026-08-12T00:00:00.000Z",
          freshness: "live" },
      },
      startedAt: "2026-08-12T00:00:00.000Z",
      durationMs: 1,
    };
  }
}

export class TestPolicyEngine implements PolicyEngine {
  readonly validated: ModelProposal[] = [];
  constructor(private readonly decision: Partial<PolicyDecision> = { allowed: true }) {}
  async validate(p: ModelProposal, _s: AgentSession): Promise<PolicyDecision> {
    this.validated.push(p);
    const base: PolicyDecision = { allowed: true, ...this.decision };
    return base.allowed && base.action === undefined && p.action !== undefined
      ? { ...base, action: p.action }
      : base;
  }
}

export class TestStateMachine implements ConversationStateMachine {
  snapshot: ConversationStateSnapshot = fakeStateSnapshot();
  readonly transitions: ConversationState[] = [];
  ended = false;

  current(): ConversationStateSnapshot { return this.snapshot; }
  load(_s: AgentSession, snapshot: ConversationStateSnapshot): void { this.snapshot = snapshot; }
  transition(_s: AgentSession, to: ConversationState): ConversationStateSnapshot {
    this.transitions.push(to);
    this.snapshot = { ...this.snapshot, state: to };
    return this.snapshot;
  }
  next(_from: ConversationState, event: string): ConversationState {
    return event === "end" ? "ENDED" : "ANSWERING";
  }
  end(): void { this.ended = true; }
}

export class TestNetworkMonitor implements NetworkMonitor {
  private listeners: ((s: NetworkState) => void)[] = [];
  constructor(private current: NetworkState = "online") {}
  state(): NetworkState { return this.current; }
  isOnline(): boolean { return this.current === "online" || this.current === "syncing"; }
  onChange(l: (s: NetworkState) => void): () => void {
    this.listeners.push(l);
    return () => { this.listeners = this.listeners.filter((x) => x !== l); };
  }
  set(state: NetworkState): void {
    this.current = state;
    for (const l of this.listeners) l(state);
  }
}

export class TestAsr implements Asr {
  constructor(private readonly utterances: string[] = ["where is MSCU1234567"]) {}
  async transcribe(): Promise<string> { return this.utterances[0] ?? ""; }
  async *listen(): AsyncIterable<{ text: string; final: boolean }> {
    for (const u of this.utterances) {
      yield { text: u.slice(0, Math.ceil(u.length / 2)), final: false };
      yield { text: u, final: true };
    }
  }
}

export class TestTts implements Tts {
  readonly spoken: string[] = [];
  cancelled = 0;
  async *synthesize(text: string): AsyncIterable<Uint8Array> {
    this.spoken.push(text);
    yield new Uint8Array([1, 2, 3]);
  }
  cancel(): void { this.cancelled += 1; }
}

export class TestVad implements Vad {
  constructor(private readonly speech = false) {}
  isSpeech(): boolean { return this.speech; }
  reset(): void {}
}

export class TestNativeModelBridge implements NativeModelBridge {
  readonly id = "test-native";
  constructor(private readonly response = "{}", private readonly present = true) {}
  async generate(): Promise<string> { return this.response; }
  available(): boolean { return this.present; }
}

export class TestNativeSpeechBridge implements NativeSpeechBridge {
  cancelled = 0;
  constructor(private readonly text = "hello", private readonly present = true) {}
  async asrTranscribe(): Promise<string> { return this.text; }
  async ttsSynthesize(): Promise<Uint8Array> { return new Uint8Array([0]); }
  ttsCancel(): void { this.cancelled += 1; }
  available(): boolean { return this.present; }
}
