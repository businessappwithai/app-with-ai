import {
  AppError, MEMORY_CONFIDENCE_FLOOR,
  type AgentSession, type Embedder, type EnrichmentRequest, type EnrichmentResult,
  type MemoryItem, type MemoryManager, type MemoryQuery, type MemoryRepository,
  type MemoryScope, type ModelProposal, type RemoteAgentStore, type SyncQueue,
  type ToolCallRecord, type UserInput, type NetworkMonitor,
} from "@lap/agent-domain";
import {
  type Clock, type IdGen, type Logger, nullLogger, systemClock, Uuid7Gen, withTimeout,
} from "@lap/shared-kernel";

export interface MemoryManagerOptions {
  /** Scopes this agent is permitted to read and write (I-8). */
  allowedScopes?: readonly MemoryScope[];
  memoryMaxFacts?: number;
  confidenceFloor?: number;
  embedder?: Embedder | undefined;
  remote?: RemoteAgentStore | undefined;
  queue?: SyncQueue | undefined;
  network?: NetworkMonitor | undefined;
  logger?: Logger;
  ids?: IdGen;
  clock?: Clock;
  remoteTimeoutMs?: number;
}

/** Keys the agent is allowed to derive from conversation, with how each is extracted.
 *  Part II §15: not every sentence becomes a memory. */
interface ObservationRule {
  key: string;
  scope: MemoryScope;
  confidence: number;
  extract: (text: string) => string | undefined;
}

const OBSERVATION_RULES: readonly ObservationRule[] = [
  {
    key: "preferred_language",
    scope: "caller",
    confidence: 0.95,
    extract: (t) => (/\b(speak|reply|respond|answer)\s+(?:in\s+)?(english|spanish|hindi|tamil|french|german)\b/i
      .exec(t)?.[2] ?? undefined)?.toLowerCase(),
  },
  {
    key: "organization",
    scope: "caller",
    confidence: 0.9,
    extract: (t) => /\bI(?:'m| am)\s+(?:from|with|at)\s+([A-Z][\w&.\- ]{2,40}?)(?:[.,]|$)/.exec(t)?.[1]?.trim(),
  },
  {
    key: "role",
    scope: "caller",
    confidence: 0.85,
    extract: (t) => /\bI(?:'m| am)\s+(?:the\s+|an?\s+)([a-z][\w\- ]{2,40}?)(?:\s+(?:at|for|with)\b|[.,]|$)/i
      .exec(t)?.[1]?.trim(),
  },
];

/**
 * Part II §64–66 — recall, observe, resolve, enrich.
 *
 * The manager never writes what the model asserts. It writes what the *conversation* and
 * *validated tool results* support, gated on confidence, scoped explicitly (I-8), and queued for
 * the server rather than treated as authoritative locally (I-2).
 */
export class DefaultMemoryManager implements MemoryManager {
  private readonly log: Logger;
  private readonly ids: IdGen;
  private readonly clock: Clock;
  private readonly floor: number;

  constructor(
    private readonly repo: MemoryRepository,
    private readonly options: MemoryManagerOptions = {},
  ) {
    this.log = options.logger ?? nullLogger;
    this.ids = options.ids ?? new Uuid7Gen();
    this.clock = options.clock ?? systemClock;
    this.floor = options.confidenceFloor ?? MEMORY_CONFIDENCE_FLOOR;
  }

  async recall(req: MemoryQuery): Promise<MemoryItem[]> {
    this.assertScopeAllowed(req.scope);
    const limit = req.limit ?? this.options.memoryMaxFacts ?? 12;
    return this.repo.find({ ...req, limit });
  }

  /**
   * Called AFTER the policy engine has approved the turn (Part II §15). `toolResult` is the
   * authoritative half: facts confirmed by a live service outrank anything inferred from text
   * (I-5), and are the only source allowed to update a business-fact memory.
   */
  async observe(
    session: AgentSession,
    input: UserInput,
    proposal: ModelProposal,
    toolResult: unknown,
  ): Promise<void> {
    const candidates = [
      ...this.candidatesFromInput(session, input),
      ...this.candidatesFromTool(session, toolResult),
      ...this.candidatesFromEntities(session, proposal),
    ];

    for (const candidate of candidates) {
      if ((candidate.confidence ?? 0) < this.floor) {
        this.log.debug("discarded low-confidence memory candidate", { key: candidate.key });
        continue;   // Part II §15: low confidence is discarded, not stored "just in case".
      }

      const existing = (await this.repo.find({
        tenantId: candidate.tenantId,
        agentId: candidate.agentId,
        scope: candidate.scope,
        ...(candidate.subjectType === undefined ? {} : { subjectType: candidate.subjectType }),
        ...(candidate.subjectId === undefined ? {} : { subjectId: candidate.subjectId }),
        keys: [candidate.key],
        limit: 1,
      }))[0];

      const winner = existing === undefined
        ? candidate
        : this.resolveConflict(candidate, existing);

      if (existing !== undefined && winner === existing) continue;   // nothing changed

      const embedding = await this.embed(`${winner.key}: ${String(winner.value)}`);
      await this.repo.save(winner, embedding);
      await this.enqueueForServer(winner);
    }
  }

  /**
   * Part II §65. Deterministic precedence, highest first:
   *   1. a fact confirmed by a live service beats anything inferred;
   *   2. an explicit user statement beats an inference;
   *   3. higher confidence wins;
   *   4. on a tie, the newer observation wins.
   */
  resolveConflict(candidate: MemoryItem, existing: MemoryItem): MemoryItem {
    const rank = (m: MemoryItem): number => {
      const source = m.source?.sourceType ?? "";
      if (source === "live_service" || m.source?.freshness === "live") return 3;
      if (source === "caller_statement" || source === "user_explicit") return 2;
      return 1;
    };

    const candidateRank = rank(candidate);
    const existingRank = rank(existing);
    if (candidateRank !== existingRank) return candidateRank > existingRank ? candidate : existing;

    const candidateConfidence = candidate.confidence ?? 0;
    const existingConfidence = existing.confidence ?? 0;
    if (Math.abs(candidateConfidence - existingConfidence) > 1e-6) {
      return candidateConfidence > existingConfidence ? candidate : existing;
    }

    const candidateAt = Date.parse(candidate.updatedAt ?? "") || 0;
    const existingAt = Date.parse(existing.updatedAt ?? "") || 0;
    // Preserve the stored row's id so the update lands in place (I-8).
    return candidateAt >= existingAt ? { ...candidate, id: existing.id } : existing;
  }

  /** Part II §16 — memory is enriched with live service truth, which outranks it (I-5). */
  async enrich(req: EnrichmentRequest): Promise<EnrichmentResult> {
    const facts = await this.repo.find({
      tenantId: req.tenantId,
      agentId: req.agentId,
      subjectType: req.subjectType,
      subjectId: req.subjectId,
      limit: this.options.memoryMaxFacts ?? 12,
    });

    const remote = this.options.remote;
    if (remote === undefined || this.options.network?.isOnline() === false) {
      return { facts, live: [], errors: ["enrichment unavailable offline"] };
    }

    const live: MemoryItem[] = [];
    const errors: string[] = [];
    for (const operation of req.operations) {
      try {
        const result = await withTimeout(
          () => remote.fetchBusinessData({
            tenantId: req.tenantId,
            agentId: req.agentId,
            service: operation.split(".")[0] ?? operation,
            operation,
            arguments: { subjectType: req.subjectType, subjectId: req.subjectId },
          }),
          this.options.remoteTimeoutMs ?? 3000,
          `memory.enrich:${operation}`,
        );
        if (!result.ok) {
          errors.push(`${operation}: ${result.error.message}`);
          continue;
        }
        for (const [key, value] of Object.entries(result.value.data)) {
          live.push({
            id: "",
            tenantId: req.tenantId,
            agentId: req.agentId,
            scope: "customer",
            subjectType: req.subjectType,
            subjectId: req.subjectId,
            key,
            value,
            confidence: 1,
            source: {
              sourceType: "live_service",
              sourceId: result.value.source,
              retrievedAt: result.value.retrievedAt,
              freshness: "live",
            },
          });
        }
      } catch (e) {
        errors.push(`${operation}: ${AppError.from(e, "unavailable").message}`);
      }
    }
    return { facts, live, errors };
  }

  private assertScopeAllowed(scope: MemoryScope | undefined): void {
    const allowed = this.options.allowedScopes;
    if (scope === undefined || allowed === undefined) return;
    if (!allowed.includes(scope)) {
      throw AppError.of("unauthorized", `memory scope ${scope} is not granted to this agent`, {
        invariant: "I-8",
      });
    }
  }

  private candidatesFromInput(session: AgentSession, input: UserInput): MemoryItem[] {
    if (input.partial === true) return [];   // Part II §56: partials never become memory
    const out: MemoryItem[] = [];
    for (const rule of OBSERVATION_RULES) {
      if (!this.scopeGranted(rule.scope)) continue;
      const value = rule.extract(input.text);
      if (value === undefined || value.length === 0) continue;
      out.push(this.base(session, rule.scope, rule.key, value, rule.confidence, {
        sourceType: "caller_statement",
        sourceId: session.conversationId,
        retrievedAt: this.clock.now().toISOString(),
        confidence: rule.confidence,
      }));
    }
    return out;
  }

  private candidatesFromTool(session: AgentSession, toolResult: unknown): MemoryItem[] {
    const record = toolResult as ToolCallRecord | undefined;
    if (record?.result?.ok !== true) return [];
    if (!this.scopeGranted("task")) return [];

    // Only the *subject* of the lookup is remembered, never the volatile status: the status is
    // live data and must be re-fetched, not recalled (I-5, Part II §66).
    const subject = Object.entries(record.args)
      .find(([k]) => /No$|Number$|Id$/i.test(k));
    if (subject === undefined) return [];
    const [key, value] = subject;
    if (typeof value !== "string") return [];

    return [this.base(session, "task", `recent_${key}`, value, 0.9, {
      sourceType: "tool_result",
      sourceId: record.tool,
      retrievedAt: record.startedAt,
      freshness: record.result.provenance.freshness,
    })];
  }

  private candidatesFromEntities(session: AgentSession, proposal: ModelProposal): MemoryItem[] {
    if (!this.scopeGranted("conversation")) return [];
    const out: MemoryItem[] = [];
    for (const [key, value] of Object.entries(proposal.entities)) {
      if (typeof value !== "string" || value.length === 0) continue;
      out.push({
        ...this.base(session, "conversation", `entity_${key}`, value, 0.7, {
          sourceType: "conversation_inference",
          sourceId: session.conversationId,
          retrievedAt: this.clock.now().toISOString(),
        }),
        subjectType: "conversation",
        subjectId: session.conversationId,
        // Conversation-scoped inference is short-lived by construction (Part II §14).
        validUntil: new Date(this.clock.now().getTime() + 24 * 60 * 60 * 1000).toISOString(),
      });
    }
    return out;
  }

  private base(
    session: AgentSession,
    scope: MemoryScope,
    key: string,
    value: unknown,
    confidence: number,
    source: MemoryItem["source"],
  ): MemoryItem {
    return {
      id: "",
      tenantId: session.tenantId,
      agentId: session.agentId,
      scope,
      subjectType: session.subjectType ?? "caller",
      subjectId: session.subjectId ?? session.conversationId,
      key,
      value,
      confidence,
      source,
      updatedAt: this.clock.now().toISOString(),
    };
  }

  private scopeGranted(scope: MemoryScope): boolean {
    const allowed = this.options.allowedScopes;
    return allowed === undefined || allowed.includes(scope);
  }

  private async embed(text: string): Promise<number[] | undefined> {
    const embedder = this.options.embedder;
    if (embedder === undefined) return undefined;
    try {
      return (await embedder.embed([text]))[0];
    } catch (e) {
      this.log.warn("memory embedding failed; stored without a vector", {
        error: AppError.from(e).message,
      });
      return undefined;
    }
  }

  /** Part II §125 — the device proposes, the server records (I-2). */
  private async enqueueForServer(item: MemoryItem): Promise<void> {
    const queue = this.options.queue;
    if (queue === undefined) return;
    await queue.enqueue({
      tenantId: item.tenantId,
      entity: "agent_memory",
      entityId: item.id === "" ? this.ids.next() : item.id,
      operation: "update",
      payload: {
        agent_id: item.agentId, scope: item.scope, subject_type: item.subjectType ?? null,
        subject_id: item.subjectId ?? null, key: item.key, value: item.value,
        confidence: item.confidence ?? null, source_type: item.source?.sourceType ?? null,
      },
    });
  }
}
