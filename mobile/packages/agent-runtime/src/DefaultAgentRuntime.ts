import {
  AppError, RUNTIME_VERSION,
  type AgentResponse, type AgentRuntime, type AgentSession, type ContextItem,
  type ContextManager, type ConversationRepository, type ConversationStateMachine,
  type EvidencePack, type LanguageModel, type MemoryManager, type ModelProposal,
  type NetworkMonitor, type PolicyDecision, type PolicyEngine, type RuntimeVersions,
  type SessionInput, type ToolCallRecord, type ToolRegistry, type UserInput,
} from "@lap/agent-domain";
import {
  type Clock, type IdGen, type Logger, nullLogger, systemClock, Uuid7Gen, withTimeout,
} from "@lap/shared-kernel";

export interface AgentRuntimeOptions {
  conversation: ConversationRepository;
  network?: NetworkMonitor | undefined;
  logger?: Logger;
  clock?: Clock;
  ids?: IdGen;
  grants?: readonly string[];
  versions?: Partial<RuntimeVersions>;
  contextTimeoutMs?: number;
  modelTimeoutMs?: number;
  greeting?: string;
}

/** Policy engines that can verify citations against this turn's pack (I-6). */
interface EvidenceAwarePolicy extends PolicyEngine {
  withEvidence(evidence: EvidencePack): unknown;
}

const hasEvidenceHook = (p: PolicyEngine): p is EvidenceAwarePolicy =>
  typeof (p as EvidenceAwarePolicy).withEvidence === "function";

/**
 * §III.8 — orchestration. The ordering here IS the architecture:
 *   context → model proposes → policy disposes → tools execute → memory observes → compose.
 * Nothing in this file lets the model skip a step (I-4), and nothing lets a lower-authority
 * source overwrite a higher one (I-5).
 */
export class DefaultAgentRuntime implements AgentRuntime {
  private readonly log: Logger;
  private readonly clock: Clock;
  private readonly ids: IdGen;

  constructor(
    private readonly stateMachine: ConversationStateMachine,
    private readonly context: ContextManager,
    private readonly model: LanguageModel,
    private readonly policy: PolicyEngine,
    private readonly tools: ToolRegistry,
    private readonly memory: MemoryManager,
    private readonly options: AgentRuntimeOptions,
  ) {
    this.log = options.logger ?? nullLogger;
    this.clock = options.clock ?? systemClock;
    this.ids = options.ids ?? new Uuid7Gen();
  }

  async startSession(input: SessionInput): Promise<AgentSession> {
    if (input.tenantId === "" || input.agentId === "") {
      throw AppError.of("unauthorized", "a session requires a tenant and an agent", {
        invariant: "I-7",
      });
    }

    const conversationId = input.conversationId ?? this.ids.next();
    const session: AgentSession = {
      id: this.ids.next(),
      tenantId: input.tenantId,
      agentId: input.agentId,
      conversationId,
      channel: input.channel,
      ...(input.subjectId === undefined ? {} : { subjectId: input.subjectId }),
      ...(input.subjectType === undefined ? {} : { subjectType: input.subjectType }),
      versions: this.versions(),
    };

    // Continuing an existing conversation across channels must not create a second row
    // (Part II §120): create is a no-op when the id already exists.
    const existing = input.conversationId === undefined
      ? undefined
      : await this.options.conversation.get(input.tenantId, conversationId);

    if (existing === undefined) {
      await this.options.conversation.create({
        id: conversationId,
        tenantId: input.tenantId,
        agentId: input.agentId,
        channel: input.channel,
        status: "open",
        startedAt: this.clock.now().toISOString(),
      });
      this.stateMachine.transition(session, "GREETING");
    } else {
      const stored = await this.options.conversation.getState(input.tenantId, conversationId);
      if (stored !== undefined) this.stateMachine.load(session, stored);
    }

    return session;
  }

  async process(session: AgentSession, input: UserInput): Promise<AgentResponse> {
    const started = this.clock.now();
    const state = this.stateMachine.current(session);
    const offline = this.options.network?.isOnline() === false;

    // Voice partials drive barge-in and UI, but never a full turn (Part II §56–57).
    if (input.partial === true) {
      return this.empty(session, "partial input ignored", offline);
    }

    await this.options.conversation.appendTurn({
      id: this.ids.next(),
      conversationId: session.conversationId,
      sequenceNo: 0,
      speaker: "user",
      content: input.text,
      channel: input.channel,
      createdAt: started.toISOString(),
    });

    this.stateMachine.transition(session, this.stateMachine.next(state.state, "input"));

    // 1) Build evidence-bounded context (Part II §42–45, §69). Timed (I-9).
    const evidence = await withTimeout(
      () => this.context.build({
        session, input: input.text, channel: input.channel, offline,
      }),
      this.options.contextTimeoutMs ?? 3000,
      "context.build",
    );

    this.stateMachine.transition(
      session,
      this.stateMachine.next(this.stateMachine.current(session).state, "context_ready"),
    );

    // 2) Model PROPOSES a structured action (never executes) — I-4.
    const proposal = await this.propose(session, input, evidence);

    // 3) Policy disposes (I-4, I-6). Rejections short-circuit safely.
    if (hasEvidenceHook(this.policy)) this.policy.withEvidence(evidence);
    const decision = await this.policy.validate(proposal, session);

    if (!decision.allowed) {
      const response = await this.rejection(session, decision, evidence, offline);
      await this.finishTurn(session, response, proposal, undefined, "denied");
      return response;
    }

    // 4) Tools execute under permission (Part II §48, §91). Authority: live > memory (I-5).
    let toolCall: ToolCallRecord | undefined;
    if (decision.action !== undefined) {
      this.stateMachine.transition(
        session,
        this.stateMachine.next(this.stateMachine.current(session).state, "tool_required"),
      );
      toolCall = await this.tools.execute(decision.action, {
        session,
        tenantId: session.tenantId,
        agentId: session.agentId,
        grants: this.options.grants ?? [],
        offline,
      });
    }

    // 5) Memory observes (never before policy) — Part II §15.
    await this.memory.observe(session, input, proposal, toolCall);

    // 6) Compose a grounded answer with disclosures (Part II §128, §133–136).
    const response = this.compose(session, proposal, toolCall, evidence, offline);
    await this.finishTurn(session, response, proposal, toolCall, "answered");
    return response;
  }

  async endSession(session: AgentSession): Promise<void> {
    await this.options.conversation.saveState(session.tenantId, session.conversationId, {
      ...this.stateMachine.current(session),
      state: "ENDED",
    });
    await this.options.conversation.close(
      session.tenantId, session.conversationId, this.clock.now().toISOString(),
    );
    this.stateMachine.end(session);
  }

  /** The greeting a channel plays when a session opens (Part II §140). */
  greeting(): string {
    return this.options.greeting ?? "How can I help?";
  }

  private async propose(
    session: AgentSession,
    input: UserInput,
    evidence: EvidencePack,
  ): Promise<ModelProposal> {
    const state = this.stateMachine.current(session);
    try {
      return await withTimeout(
        () => this.model.generateStructured<ModelProposal>({
          evidence,
          state,
          input: input.text,
          tools: this.tools.list().map((t) => ({
            name: t.id, description: t.description, schema: t.inputSchema,
          })),
          system: state.systemPrompt,
          traceId: session.conversationId,
        }),
        this.options.modelTimeoutMs ?? 8000,
        "model.generateStructured",
      );
    } catch (e) {
      // I-9: a dead model degrades to an evidence-only answer instead of failing the turn.
      const error = AppError.from(e, "unavailable");
      this.log.warn("model unavailable; proposing from evidence alone", { error: error.message });
      return {
        intent: evidence.plan?.intent ?? "unknown",
        entities: evidence.plan?.entities ?? {},
        citations: [],
        confidence: 0.3,
        clarification: evidence.plan?.clarification
          ?? "I'm having trouble thinking that through right now — could you rephrase?",
      };
    }
  }

  private async rejection(
    session: AgentSession,
    decision: PolicyDecision,
    evidence: EvidencePack,
    offline: boolean,
  ): Promise<AgentResponse> {
    this.log.info("policy rejected proposal", { rule: decision.rule, reason: decision.reason });
    const text = decision.saferResponse
      ?? "I'm not able to answer that with the information I can verify.";
    return {
      text,
      evidence,
      toolCalls: [],
      disclosures: [...(evidence.disclosures ?? [])],
      state: this.stateMachine.current(session).state,
      offline,
    };
  }

  /**
   * Part II §135's response policy, applied to what actually happened this turn:
   * live data → cited knowledge → memory → say so. The composer never invents a fact that is
   * not in `evidence` or `toolCall` (I-6).
   */
  private compose(
    session: AgentSession,
    proposal: ModelProposal,
    toolCall: ToolCallRecord | undefined,
    evidence: EvidencePack,
    offline: boolean,
  ): AgentResponse {
    const disclosures = [...(evidence.disclosures ?? [])];
    const toolCalls = [
      ...(evidence.toolCalls ?? []),
      ...(toolCall === undefined ? [] : [toolCall]),
    ];

    // A service result is a service result whether the planner fetched it while building the
    // context or the policy engine approved the model's request for it — both are live data of
    // the same authority, and both must read as prose rather than as a raw payload.
    const succeeded = toolCalls.filter((c) => c.result.ok);
    const failed = toolCalls.filter((c) => !c.result.ok);

    let text: string;

    if (succeeded.length > 0) {
      text = succeeded.map((call) => describeToolResult(call)).join(" ");
      for (const call of succeeded) {
        const freshness = call.result.provenance.freshness ?? "live";
        if (freshness === "live") {
          disclosures.push(`Live data from ${call.result.provenance.sourceId
            ?? call.result.provenance.sourceType}.`);
        } else {
          disclosures.push(
            `Based on information last synchronized at ${
              formatTime(call.result.provenance.retrievedAt)}${
              freshness === "stale" ? ", which may be out of date" : ""}.`,
          );
        }
      }
    } else if (failed.length > 0) {
      // ADR-0014: a refusal (no such record type, no account, not permitted) is an answer, not
      // an outage — trying again would get the same one. Say what the system said (I-6).
      const refused = failed.find((c) => REFUSALS.has(c.result.error?.kind ?? ""));
      const system = systemName(failed[0]?.result.provenance.title);
      text = refused !== undefined
        ? `${system.charAt(0).toUpperCase()}${system.slice(1)} could not answer that: ${
          refusalReason(refused.result.error?.message)}`
        : offline
          ? "I'm offline right now, so I can't confirm the current status. " +
            "I'll have it as soon as the connection is back."
          : `I couldn't reach ${system} just now, so I don't want to give you a status ` +
            "that might be wrong. Shall I try again?";
      for (const call of failed) {
        disclosures.push(call.result.error?.message ?? "service unavailable");
      }
    } else if (proposal.answer !== undefined && proposal.answer !== "") {
      text = proposal.answer;
      const cited = citedItems(evidence, proposal.citations);
      for (const item of cited) {
        if (item.provenance.freshness === "stale") {
          disclosures.push(`Some of this is cached from ${formatTime(item.provenance.retrievedAt)}.`);
        }
      }
    } else if (proposal.clarification !== undefined) {
      text = proposal.clarification;
    } else {
      // I-6: nothing verified, nothing invented.
      text = "I don't have verified information on that yet.";
    }

    return {
      text,
      evidence,
      toolCalls,
      disclosures: dedupeStrings(disclosures),
      intent: proposal.intent,
      state: this.stateMachine.current(session).state,
      offline,
    };
  }

  private async finishTurn(
    session: AgentSession,
    response: AgentResponse,
    proposal: ModelProposal,
    toolCall: ToolCallRecord | undefined,
    event: "answered" | "denied",
  ): Promise<void> {
    const state = this.stateMachine.transition(
      session,
      this.stateMachine.next(this.stateMachine.current(session).state, event),
    );

    await this.options.conversation.appendTurn({
      id: this.ids.next(),
      conversationId: session.conversationId,
      sequenceNo: 0,
      speaker: "agent",
      content: response.text,
      intent: proposal.intent,
      channel: session.channel,
      metadata: {
        citations: proposal.citations,
        disclosures: response.disclosures,
        tool: toolCall?.tool,
        versions: session.versions,   // I-11: the turn records what it ran under
      },
      createdAt: this.clock.now().toISOString(),
    });

    const machine = this.stateMachine as ConversationStateMachine & {
      update?: (s: AgentSession, patch: Record<string, unknown>) => void;
    };
    machine.update?.(session, {
      turnCount: state.turnCount + 1,
      task: { intent: proposal.intent, entities: proposal.entities, status: "in_progress" },
    });

    await this.options.conversation.saveState(session.tenantId, session.conversationId, {
      ...this.stateMachine.current(session),
      turnCount: state.turnCount + 1,
      // Part II §42's TASK layer must outlive the process, not just the turn.
      task: { intent: proposal.intent, entities: proposal.entities, status: "in_progress" },
    });
  }

  private empty(session: AgentSession, reason: string, offline: boolean): AgentResponse {
    return {
      text: "",
      evidence: { items: [], usedTokens: 0, budget: 0, disclosures: [] },
      toolCalls: [],
      disclosures: [],
      intent: reason,
      state: this.stateMachine.current(session).state,
      offline,
    };
  }

  private versions(): RuntimeVersions {
    return {
      agentTypeVersion: "1.0.0",
      agentVersion: "1.0.0",
      modelVersion: this.model.id,
      ragVersion: "1",
      policyVersion: "1",
      toolVersion: "1",
      runtimeVersion: RUNTIME_VERSION,
      ...(this.options.versions ?? {}),
    };
  }
}

function citedItems(evidence: EvidencePack, citations: readonly string[]): ContextItem[] {
  return evidence.items.filter((item) => {
    const source = item.provenance.sourceId ?? item.provenance.title ?? item.provenance.sourceType;
    return citations.some((c) => c.includes(source));
  });
}

/** Renders a service payload as a sentence, quoting only fields the service returned. */
export function describeToolResult(record: ToolCallRecord): string {
  const data = record.result.data;
  if (data === null || typeof data !== "object") {
    return `${record.tool} returned no details.`;
  }
  const d = data as Record<string, unknown>;

  const collection = describeCollection(d);
  if (collection !== undefined) return collection;

  const subject = d["containerNo"] ?? d["bookingNo"] ?? d["vesselName"] ?? d["id"];
  const status = d["status"];
  const terminal = d["terminal"];
  const lastEvent = d["lastEvent"];
  const eta = d["eta"];

  const parts: string[] = [];
  if (subject !== undefined && status !== undefined) {
    parts.push(`${String(subject)} is currently ${String(status)}`);
  } else if (status !== undefined) {
    parts.push(`The current status is ${String(status)}`);
  }

  if (terminal !== null && typeof terminal === "object") {
    const name = (terminal as Record<string, unknown>)["name"];
    if (name !== undefined) parts.push(`at ${String(name)}`);
  }
  if (lastEvent !== null && typeof lastEvent === "object") {
    const e = lastEvent as Record<string, unknown>;
    if (e["timestamp"] !== undefined) {
      parts.push(`the last event (${String(e["type"] ?? "update")}) was recorded at ${
        formatTime(String(e["timestamp"]))}`);
    }
  }
  if (eta !== undefined) parts.push(`ETA ${String(eta)}`);

  if (parts.length === 0) {
    const summary = Object.entries(d)
      .filter(([, v]) => v !== null && typeof v !== "object")
      .map(([k, v]) => `${k}: ${String(v)}`)
      .join(", ");
    return summary === "" ? `${record.tool} returned no details.` : summary;
  }
  return `${parts.join(", ")}.`;
}

/** Errors that are the upstream's answer rather than its absence (never retried, never "try again"). */
const REFUSALS = new Set(["not_found", "policy_denied", "unauthorized", "validation"]);

/** "Shipping system" → "the shipping system"; a proper name ("AppWithAI application") keeps its case. */
function systemName(title: string | undefined): string {
  if (title === undefined || title === "") return "the shipping system";
  const first = title.split(/\s+/)[0] ?? "";
  const proper = /[A-Z]/.test(first.slice(1));
  return `the ${proper ? title : title.charAt(0).toLowerCase() + title.slice(1)}`;
}

/** The upstream's own words, without the transport label (`data.search_records: …`). */
function refusalReason(message: string | undefined): string {
  // Both label shapes in use: `data.search_records: …` and an upstream's `GET /containers/X: …`.
  const text = (message ?? "it refused the request")
    .replace(/^(?:[A-Z]+ \/\S*|[\w.-]+):\s+/, "").trim();
  return /[.!?]$/.test(text) ? text : `${text}.`;
}

const LIST_KEYS = ["records", "entities", "items", "rows", "fields", "actions", "widgets"] as const;
const MAX_LISTED = 10;

/**
 * ADR-0014: an AppWithAI answer is a list (records, record types, reports, rows) or one record's
 * fields. Rendered from the data alone — labels and values exactly as the service returned them.
 */
function describeCollection(d: Record<string, unknown>): string | undefined {
  const heading = typeof d["entity"] === "string" ? d["entity"]
    : typeof d["name"] === "string" && d["name"] !== "" ? d["name"] : undefined;
  const fields = d["fields"];
  if (fields !== null && typeof fields === "object" && !Array.isArray(fields)) {
    // One record: named by its display value (the dictionary's identifier), else its id.
    const name = typeof d["title"] === "string" ? d["title"] : d["id"] === undefined ? "" : String(d["id"]);
    return `${heading ?? "Record"}${name === "" ? "" : ` ${name}`}: ${flat(fields as Record<string, unknown>)}.`;
  }
  const key = LIST_KEYS.find((k) => Array.isArray(d[k]));
  if (key === undefined) return undefined;
  const list = d[key] as unknown[];
  const total = typeof d["total"] === "number" ? d["total"]
    : typeof d["totalRows"] === "number" ? d["totalRows"] : list.length;
  const plural = NOUNS[key] ?? key;
  if (list.length === 0) return `No ${heading === undefined ? plural : `${heading} ${plural}`} found.`;
  const lines = list.slice(0, MAX_LISTED).map((item) =>
    item !== null && typeof item === "object" ? listed(item as Record<string, unknown>) : String(item));
  const more = total > MAX_LISTED ? ` (showing ${Math.min(MAX_LISTED, list.length)} of ${total})` : "";
  const noun = total === 1 ? singularOf(plural) : plural;
  return `${heading === undefined ? "" : `${heading} — `}${total} ${noun}${more}: ${lines.join("; ")}.`;
}

/** What each list is called to a person: "record types", never "entities" (or "1 entitie"). */
const NOUNS: Partial<Record<(typeof LIST_KEYS)[number], string>> = { entities: "record types" };

function singularOf(plural: string): string {
  return plural.endsWith("ies") ? `${plural.slice(0, -3)}y` : plural.replace(/s$/, "");
}

/** A listed record by its display value and status ("ADM-0002 (Authorized)"); else its fields. */
function listed(item: Record<string, unknown>): string {
  if (typeof item["title"] === "string" && item["title"] !== "") {
    return typeof item["status"] === "string" && item["status"] !== ""
      ? `${item["title"]} (${item["status"]})` : item["title"];
  }
  // An item that is not a record (a record type, an action) is named, never dumped as key: value
  // pairs: "Admitted", not "label: Admitted, to: ADMITTED" (found by QA on the hospital phone app).
  for (const key of ["label", "name"]) {
    const value = item[key];
    if (typeof value === "string" && value !== "") return value;
  }
  const fields = item["fields"];
  if (fields !== null && typeof fields === "object" && !Array.isArray(fields)) {
    return flat(fields as Record<string, unknown>);
  }
  return flat(item);
}

function flat(o: Record<string, unknown>): string {
  return Object.entries(o)
    .filter(([, v]) => v !== null && v !== undefined && v !== "" && typeof v !== "object")
    .map(([k, v]) => `${k}: ${String(v)}`)
    .join(", ");
}

function formatTime(iso: string): string {
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  return new Date(parsed).toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

function dedupeStrings(values: readonly string[]): string[] {
  return [...new Set(values.filter((v) => v !== ""))];
}
