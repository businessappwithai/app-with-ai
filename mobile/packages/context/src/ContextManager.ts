import {
  AUTHORITY_ORDER, AppError, CONTEXT_SECTION_SHARE, RECENT_TURNS_WINDOW,
  type AuthorityTier, type ContextItem, type ContextManager, type ContextPlanner,
  type ContextRequest, type ConversationRepository, type ConversationStateSnapshot,
  type ConversationTurn, type EvidencePack, type MemoryItem, type MemoryManager,
  type NetworkMonitor, type Provenance, type RagService, type ToolCallRecord,
  type ToolRegistry, type Freshness, type AgentSession, type KnowledgePages,
} from "@lap/agent-domain";
import {
  type Clock, type Logger, estimateTokens, nullLogger, systemClock, truncateToTokens,
} from "@lap/shared-kernel";

export interface ContextManagerOptions {
  contextTokenBudget: number;
  ragMaxChunks?: number;
  memoryMaxFacts?: number;
  grants?: readonly string[];
  network?: NetworkMonitor | undefined;
  logger?: Logger;
  clock?: Clock;
  /** System prompt from the active agent package; counted against the budget. */
  systemPrompt?: string;
  /**
   * ADR-0019: which pages of the application's guide this person may be answered from, asked each
   * time knowledge is consulted. Absent for an agent whose knowledge is not about record types.
   */
  guidePages?: (session: AgentSession, offline: boolean) => Promise<GuidePages>;
}

export interface GuidePages {
  pages: KnowledgePages;
  /** Said with the answer when what is on the phone could not be checked (I-13). */
  disclosure?: string;
}

/**
 * Part II §44–45, §68–71 — assembles the EvidencePack.
 *
 * Three rules drive everything here:
 *  - I-5: items are ordered by authority, and the budget drops the *lowest* authority first.
 *  - I-3: memory, knowledge, live data and dialogue stay distinguishable all the way to the model.
 *  - I-6: every item carries provenance, so the policy engine can verify a citation later.
 */
export class DefaultContextManager implements ContextManager {
  private readonly log: Logger;
  private readonly clock: Clock;

  constructor(
    private readonly planner: ContextPlanner,
    private readonly memory: MemoryManager,
    private readonly rag: RagService,
    private readonly tools: ToolRegistry,
    private readonly conversation: ConversationRepository,
    private readonly options: ContextManagerOptions,
  ) {
    this.log = options.logger ?? nullLogger;
    this.clock = options.clock ?? systemClock;
  }

  async build(req: ContextRequest): Promise<EvidencePack> {
    const session = req.session;
    const offline = req.offline ?? (this.options.network?.isOnline() === false);

    const state = await this.loadState(req);
    const plan = await this.planner.plan(req.input, state, {
      tenantId: session.tenantId,
      agentId: session.agentId,
      conversationId: session.conversationId,
      ...(session.subjectType === undefined ? {} : { subjectType: session.subjectType }),
      ...(session.subjectId === undefined ? {} : { subjectId: session.subjectId }),
      channel: req.channel,
      offline,
    });

    const disclosures: string[] = [];
    const items: ContextItem[] = [];

    // --- LIVE DATA (highest authority, I-5) --------------------------------------------------
    const toolCalls: ToolCallRecord[] = [];
    for (const call of plan.serviceCalls) {
      const record = await this.tools.execute(
        { name: call.service, args: call.arguments },
        {
          session,
          tenantId: session.tenantId,
          agentId: session.agentId,
          grants: this.options.grants ?? [],
          offline,
        },
      );
      toolCalls.push(record);

      if (record.result.ok) {
        const freshness = record.result.provenance.freshness ?? "live";
        items.push(this.liveItem(record, freshness));
        // Part II §128: say where the answer came from, whether it is live or cached.
        disclosures.push(this.freshnessDisclosure(record, freshness));
      } else if (!REFUSED.has(record.result.error?.kind ?? "")) {
        // I-13: an unreachable service is disclosed, not silently dropped. (A refusal is not an
        // outage — the system answered; the runtime says what it said, ADR-0014.)
        disclosures.push(
          offline
            ? `I'm offline, so I couldn't check the live ${liveSystem(record)}.`
            : `I couldn't reach the live ${liveSystem(record)} (${record.result.error?.kind ?? "error"}).`,
        );
      }
    }

    // --- KNOWLEDGE ---------------------------------------------------------------------------
    if (plan.knowledgeQuery !== undefined) {
      const guide = await this.options.guidePages?.(session, offline);
      if (guide?.disclosure !== undefined) disclosures.push(guide.disclosure);
      const { items: evidence, degraded } = await this.rag.search(
        guide === undefined ? plan.knowledgeQuery : { ...plan.knowledgeQuery, pages: guide.pages },
      );
      for (const e of evidence) {
        items.push({
          kind: "knowledge",
          authority: "knowledge",
          content: e.content,
          provenance: {
            sourceType: e.sourceId,
            sourceId: e.id,
            retrievedAt: this.clock.now().toISOString(),
            freshness: "cached",
            version: e.version,
            title: e.title,
            section: e.section,
            confidence: e.score,
          },
          tokens: estimateTokens(e.content),
          score: e.score,
        });
      }
      if (degraded && evidence.length > 0) {
        disclosures.push("Knowledge answers come from the copy stored on this device.");
      }
    }

    // --- MEMORY ------------------------------------------------------------------------------
    for (const query of plan.memoryQueries) {
      const facts = await this.memory.recall(query);
      for (const fact of facts) items.push(this.memoryItem(fact));
    }

    // --- RECENT DIALOGUE ---------------------------------------------------------------------
    const turns = await this.conversation.recentTurns(session.conversationId, RECENT_TURNS_WINDOW);
    if (state.summary !== undefined && state.summary !== "") {
      items.push({
        kind: "turn",
        authority: "conversation_inference",
        content: `Earlier in this conversation: ${state.summary}`,
        provenance: {
          sourceType: "conversation_summary",
          sourceId: session.conversationId,
          retrievedAt: this.clock.now().toISOString(),
        },
        tokens: estimateTokens(state.summary),
      });
    }
    for (const turn of turns) items.push(this.turnItem(turn));

    const budget = req.budgetTokens ?? this.options.contextTokenBudget;
    const packed = this.pack(dedupeItems(items), budget);

    return {
      items: packed.items,
      usedTokens: packed.usedTokens,
      budget,
      droppedItems: packed.dropped,
      disclosures,
      toolCalls,
      plan: {
        intent: plan.intent,
        entities: plan.entities,
        ...(plan.clarification === undefined ? {} : { clarification: plan.clarification }),
      },
    };
  }

  private async loadState(req: ContextRequest): Promise<ConversationStateSnapshot> {
    const stored = await this.conversation.getState(
      req.session.tenantId,
      req.session.conversationId,
    );
    return {
      state: stored?.state ?? "START",
      systemPrompt: this.options.systemPrompt ?? stored?.systemPrompt ?? "",
      turnCount: stored?.turnCount ?? 0,
      ...(stored?.summary === undefined ? {} : { summary: stored.summary }),
      ...(stored?.task === undefined ? {} : { task: stored.task }),
      ...(stored?.caller === undefined ? {} : { caller: stored.caller }),
    };
  }

  private liveItem(record: ToolCallRecord, freshness: Freshness): ContextItem {
    const content = renderLiveData(record.tool, record.result.data);
    const authority: AuthorityTier = freshness === "live" ? "live_service" : "synced_cache";
    return {
      kind: "live",
      authority,
      content,
      provenance: { ...record.result.provenance, freshness },
      tokens: estimateTokens(content),
      score: 1,
    };
  }

  private memoryItem(fact: MemoryItem): ContextItem {
    const content = `${fact.key}: ${stringifyValue(fact.value)}`;
    const provenance: Provenance = fact.source ?? {
      sourceType: "memory",
      retrievedAt: this.clock.now().toISOString(),
      freshness: "cached",
    };
    return {
      kind: "memory",
      authority: "memory",
      content,
      provenance: { ...provenance, confidence: fact.confidence },
      tokens: estimateTokens(content),
      score: fact.confidence ?? 0.5,
    };
  }

  private turnItem(turn: ConversationTurn): ContextItem {
    const content = `${turn.speaker}: ${turn.content}`;
    return {
      kind: "turn",
      authority: "conversation_inference",
      content,
      provenance: {
        sourceType: "conversation",
        sourceId: turn.conversationId,
        retrievedAt: turn.createdAt,
      },
      tokens: estimateTokens(content),
    };
  }

  private freshnessDisclosure(record: ToolCallRecord, freshness: Freshness): string {
    const at = record.result.provenance.retrievedAt;
    const when = Number.isNaN(Date.parse(at)) ? at : new Date(at).toISOString().slice(11, 16);
    // In the reader's words ("the application"), never the service's internal name.
    const { title, sourceType } = record.result.provenance;
    const source = title === undefined || title === "" ? sourceType : `the ${title.charAt(0).toLowerCase()}${title.slice(1)}`;
    switch (freshness) {
      case "live":
        return `Live data from ${source}.`;
      case "stale":
        return `This is cached information from ${when} UTC and may be out of date.`;
      default:
        return `Based on information last synchronized at ${when} UTC.`;
    }
  }

  /**
   * Part II §69–71 — greedy pack in authority order with per-section caps, so a flood of
   * knowledge chunks can never squeeze out live data (I-5). Anything that does not fit is
   * dropped from the bottom of the authority order upward.
   */
  private pack(
    items: readonly ContextItem[],
    budget: number,
  ): { items: ContextItem[]; usedTokens: number; dropped: number } {
    const sorted = [...items].sort((a, b) => {
      const rank = AUTHORITY_ORDER.indexOf(a.authority) - AUTHORITY_ORDER.indexOf(b.authority);
      return rank !== 0 ? rank : (b.score ?? 0) - (a.score ?? 0);
    });

    const caps = {
      live: Math.floor(budget * CONTEXT_SECTION_SHARE.live),
      knowledge: Math.floor(budget * CONTEXT_SECTION_SHARE.knowledge),
      memory: Math.floor(budget * CONTEXT_SECTION_SHARE.memory),
      turn: Math.floor(budget * CONTEXT_SECTION_SHARE.dialogue),
    };
    const used = { live: 0, knowledge: 0, memory: 0, turn: 0 };

    const packed: ContextItem[] = [];
    let total = 0;
    let dropped = 0;

    for (const item of sorted) {
      const cap = caps[item.kind];
      const remainingSection = cap - used[item.kind];
      const remainingTotal = budget - total;
      const allowance = Math.min(remainingSection, remainingTotal);

      if (allowance <= 0) { dropped += 1; continue; }

      if (item.tokens <= allowance) {
        packed.push(item);
        used[item.kind] += item.tokens;
        total += item.tokens;
        continue;
      }

      // Part II §70–71: compress rather than drop, when a useful fragment still fits.
      if (allowance >= 24 && (item.kind === "knowledge" || item.kind === "turn")) {
        const content = truncateToTokens(item.content, allowance);
        const tokens = estimateTokens(content);
        packed.push({ ...item, content, tokens });
        used[item.kind] += tokens;
        total += tokens;
      } else {
        dropped += 1;
      }
    }

    if (dropped > 0) {
      this.log.debug("context budget dropped items", { dropped, budget, used: total });
    }
    return { items: packed, usedTokens: total, dropped };
  }
}

function stringifyValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  try {
    return JSON.stringify(value);
  } catch (e) {
    throw AppError.of("internal", "memory value is not serializable", { cause: e });
  }
}

/** Flattens a service result into a sentence a small model can quote verbatim (Part II §132). */
const REFUSED = new Set(["not_found", "policy_denied", "unauthorized", "validation"]);

/** The system a tool reads, as a person calls it (ADR-0014: not every service is shipping). */
function liveSystem(record: ToolCallRecord): string {
  const title = record.result.provenance.title;
  if (title === undefined || title === "") return "shipping system";
  return /[A-Z]/.test((title.split(/\s+/)[0] ?? "").slice(1)) ? title : title.toLowerCase();
}

export function renderLiveData(tool: string, data: unknown): string {
  if (data === null || data === undefined) return `${tool}: no data`;
  if (typeof data !== "object") return `${tool}: ${String(data)}`;

  const parts: string[] = [];
  for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
    if (value === null || value === undefined) continue;
    if (typeof value === "object") {
      const nested = value as Record<string, unknown>;
      const label = nested["name"] ?? nested["code"] ?? nested["type"] ?? JSON.stringify(nested);
      const at = nested["timestamp"];
      parts.push(`${key}=${String(label)}${at === undefined ? "" : ` at ${String(at)}`}`);
    } else {
      parts.push(`${key}=${String(value)}`);
    }
  }
  return `${tool} → ${parts.join(", ")}`;
}

/** The same fact can arrive from memory and from the dialogue; keep the higher authority copy. */
function dedupeItems(items: readonly ContextItem[]): ContextItem[] {
  const byContent = new Map<string, ContextItem>();
  for (const item of items) {
    const key = `${item.kind}|${item.content}`;
    const existing = byContent.get(key);
    if (existing === undefined
      || AUTHORITY_ORDER.indexOf(item.authority) < AUTHORITY_ORDER.indexOf(existing.authority)) {
      byContent.set(key, item);
    }
  }
  return [...byContent.values()];
}
