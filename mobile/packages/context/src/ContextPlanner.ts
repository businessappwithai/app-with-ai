import type {
  ContextPlan, ContextPlanner, ConversationStateSnapshot, MemoryQuery, MemoryScope, PlanScope,
  ServiceCallPlan, TaskContext,
} from "@lap/agent-domain";

export interface PlannerOptions {
  ragProfile?: string | undefined;
  /** Knowledge source codes this agent's RAG profile may read (Part II §35). */
  ragSources?: readonly string[];
  /**
   * Memory scopes the agent package grants (I-8). The planner never emits a query for a scope
   * the agent cannot read — asking and being refused is a bug, not a safety mechanism.
   */
  memoryScopes?: readonly MemoryScope[];
  /** Tool ids available to this agent; the planner only plans calls it can actually make. */
  availableTools?: readonly string[];
  memoryMaxFacts?: number;
  ragMaxChunks?: number;
}

const CONTAINER_RE = /\b([A-Z]{4}\d{7})\b/;
const BOOKING_RE = /\b((?:BKG|BK|SHP)[A-Z0-9]{3,})\b/i;
const VESSEL_RE = /\b(?:vessel|ship|vsl)\s+([A-Za-z][\w-]*(?:\s+[A-Z][\w-]*)?)/i;

const PROCEDURE_RE = /\b(how do i|how to|procedure|process|steps|cut ?off|deadline|policy|sop|requirement|documentation)\b/i;
/** Unambiguous "explain this term" phrasing — outranks everything except a named identifier. */
const DEFINITION_ONLY_RE = /\b(what does .+ mean|define|meaning of|difference between|stands for)\b/i;
/** Weak definition phrasing: "what is X" is a definition question only when X is not live data. */
const DEFINITION_RE = /\b(what is|what's|whats|explain)\b/i;
const STATUS_RE = /\b(where is|status|located|position|track|tracking|discharged|delivered)\b/i;
const SCHEDULE_RE = /\b(eta|etd|schedule|arrival|arrive|departure|depart|berth)\b/i;
const GREETING_RE = /^\s*(hi|hello|hey|good (morning|afternoon|evening)|thanks|thank you|bye)\b/i;

// ADR-0014 — AppWithAI routes. They run only for an agent that holds the AppWithAI tools, and the
// record type is passed through as words: the gateway resolves it against *this person's* own
// Application Dictionary, so the planner never needs (or guesses) the list of entities.
const LEAD = String.raw`^\s*(?:please\s+|can you\s+|could you\s+)?`;
const TYPE = String.raw`(?:all\s+|the\s+|my\s+|our\s+)?([a-z][a-z ]{1,40}?)`;
const RECORD_TYPES_RE = /\b(record types|what records|which records|what (?:data|entities)|what can i (?:see|look up)|list (?:the )?entities)\b/i;
const AWAITING_RE = new RegExp(String.raw`${LEAD}(?:show|list|find|which|what)(?: me)?\s+${TYPE}\s+(?:are\s+|is\s+)?(?:(?:waiting|pending) (?:for|on|with) me|awaiting me|sent to me|need(?:s|ing)? my (?:approval|action))\s*[?.!]?$`, "i");
/** "Show my pending admissions", which a Pending button asks (ADR-0021). Without "my" the word may be a status. */
const MY_PENDING_RE = /^\s*(?:please\s+|can you\s+|could you\s+)?(?:(?:show|list|find|open|what are)(?: me)?\s+)?my\s+pending\s+([a-z][a-z ]{1,40}?)\s*[?.!]?$/i;
/** Everything pending, no type named: the record types, each with its Pending list. */
const ANY_PENDING_RE = /^\s*(?:(?:show|list)(?: me)?\s+|what(?:'s|\u2019s| is| are)?\s+|(?:is\s+)?(?:anything|something)\s+)?(?:my\s+pending(?:\s+(?:items?|list|records?|work|things))?|(?:records?\s+)?(?:pending|waiting)\s+(?:for|on|with)\s+me|awaiting me|sent to me)\s*[?.!]?$/i;
const SEARCH_RE = new RegExp(String.raw`${LEAD}(?:find|search(?: for)?|show(?: me)?|list|look up|get)\s+${TYPE}\s+(?:for|matching|named|called|with|about|containing)\s+["“']?(.+?)["”']?\s*[?.!]?$`, "i");
/**
 * "Find patient Mary Johnson", "look up bed BED-0003": a record type and what to look for with no
 * joining word. The planner cannot tell where the type ends; the connector, which knows the
 * person's record types, reads the whole phrase (ADR-0014).
 */
const FIND_RE = new RegExp(String.raw`${LEAD}(?:find|search(?: for)?|look (?:up|for))(?: me)?\s+(?:all\s+|the\s+|my\s+)?([a-z][\w ,.'-]{1,79}?)\s*[?.!]?$`, "i");
const LIST_RE = new RegExp(String.raw`${LEAD}(?:show|list)(?: me)?\s+${TYPE}\s*[?.!]?$`, "i");
/**
 * "Open Admission ADM-0002", "tell me about the fee invoice INV-001": one record, named by its
 * identifier. The identifier must hold a digit, so "show me open admissions" stays a list.
 */
const OPEN_RE = new RegExp(String.raw`${LEAD}(?:open|view|tell me about|show(?: me)?|details? (?:of|for))\s+${TYPE}\s+["“']?([A-Za-z0-9][A-Za-z0-9_-]{0,63})["”']?\s*[?.!]?$`, "i");
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** "Open report <id>", which an Open button asks (ADR-0018). By name, a report is searched for. */
const OPEN_ITEM_RE = new RegExp(String.raw`${LEAD}open\s+(?:the\s+)?(report|chart|dashboard)\s+(\S+)\s*$`, "i");
const REPORT_TOOLS = {
  report: { tool: "reporting.report.run", operation: "run_report", argument: "reportId" },
  chart: { tool: "reporting.chart.data", operation: "chart_data", argument: "chartId" },
  dashboard: { tool: "reporting.dashboard.get", operation: "get_dashboard", argument: "dashboardId" },
} as const;
const isReportKind = (v: unknown): v is keyof typeof REPORT_TOOLS => typeof v === "string" && Object.hasOwn(REPORT_TOOLS, v);
const DESCRIBE_RE = /\b(?:what fields (?:does|do|are on) (?:an? |the )?([a-z][a-z ]{1,40}?)(?: have| has)?|describe (?:an? |the )?([a-z][a-z ]{1,40}?)(?: record type)?)\s*[?.!]?$/i;
const BUSINESS_KEYS = new Set([
  "recordTypes", "describeType", "recordType", "search", "awaiting", "reportQuery", "recordId",
  "reportKind", "reportId",
]);
const REPORT_RE = /\b(?:find|show|open|run|which|what|any|is there|are there|do (?:we|i) have)\b.*\b(reports?|dashboards?|charts?)\b/i;
/** "Open report ward 3", "find charts about beds": a report by its name, never a record type "report". */
const NAMED_REPORT_RE = new RegExp(String.raw`${LEAD}(?:find|search for|show(?: me)?|open|run|list|get|look up)\s+(?:me\s+)?(?:all\s+|the\s+|my\s+|a\s+)?(?:reports?|dashboards?|charts?)\b`, "i");
const REPORT_STOP = /\b(find|show|me|open|run|which|what|any|is|are|there|do|we|i|have|a|an|the|for|about|on|of|my|our|please|can|could|you|see|get|list|all|look|up|search|to|reports?|dashboards?|charts?)\b/gi;

/**
 * Part II §43 + §130 — deterministic routing. The planner decides which of the four data classes
 * to consult before the model sees anything (I-3, I-4): the model does not get to decide whether
 * to call a service, and it never sees data the plan did not authorize.
 */
export class DefaultContextPlanner implements ContextPlanner {
  constructor(private readonly options: PlannerOptions) {}

  async plan(
    input: string,
    state: ConversationStateSnapshot,
    scope: PlanScope,
  ): Promise<ContextPlan> {
    const mentioned = this.extractEntities(input);
    // ADR-0014: an AppWithAI question's words (record type, search text) belong to that question;
    // carrying "ACME" into the next "show invoices" would silently narrow it.
    const carried = Object.fromEntries(Object.entries(state.task?.entities ?? {})
      .filter(([key]) => !BUSINESS_KEYS.has(key)));
    const entities = { ...carried, ...mentioned };
    const intent = this.classify(input, mentioned, entities);
    const task: TaskContext = {
      intent,
      entities,
      status: state.task?.status === "resolved" ? "new" : (state.task?.status ?? "new"),
    };

    const memoryQueries = this.planMemory(intent, scope);
    const serviceCalls = this.planServiceCalls(intent, entities);
    const knowledgeQuery = this.planKnowledge(intent, input, scope);
    const clarification = this.clarificationFor(intent, entities, serviceCalls);

    return {
      intent,
      entities,
      memoryQueries,
      ...(knowledgeQuery === undefined ? {} : { knowledgeQuery }),
      serviceCalls,
      task,
      ...(clarification === undefined ? {} : { clarification }),
    };
  }

  /**
   * Part II §130's router.
   *
   * The ordering matters more than the patterns. An entity carried over from an earlier turn must
   * NOT decide the intent: after "Where is MSCU1234567?", the question "what is the documentation
   * cutoff?" is a procedure question, and answering it with a container status because a container
   * is still in scope is exactly the failure mode carried context invites. Only an entity named in
   * *this* utterance routes on its own; carried entities are for filling arguments afterwards.
   */
  private classify(
    input: string,
    mentioned: Record<string, unknown>,
    entities: Record<string, unknown>,
  ): string {
    if (GREETING_RE.test(input) && Object.keys(mentioned).length === 0) return "smalltalk";

    // 1. An identifier named in this utterance is unambiguous.
    if (mentioned["containerNo"] !== undefined) return "container_status";
    if (mentioned["bookingNo"] !== undefined) return "booking_status";

    // 2. Otherwise the question's own wording decides which data class answers it (I-3).
    if (PROCEDURE_RE.test(input)) return "procedure";

    // 2b. ADR-0014: business-application questions, for an agent that holds those tools.
    const business = this.businessIntent(mentioned);
    if (business !== undefined) return business;

    // "What does ETD mean?" explains a term; "What is the vessel ETA?" asks for live data. The
    // shared "what ..." opening is why explicit definition phrasing is tested before schedule
    // vocabulary, and weak phrasing after it.
    if (DEFINITION_ONLY_RE.test(input)) return "definition";
    if (SCHEDULE_RE.test(input)) return "vessel_schedule";
    if (mentioned["vesselName"] !== undefined) return "vessel_schedule";
    if (DEFINITION_RE.test(input)) return "definition";

    // 3. A status question with no new identifier falls back to what is already in play
    //    (Part II §131: "what's happening with my container?").
    if (STATUS_RE.test(input)) return "container_status";
    if (entities["containerNo"] !== undefined || entities["bookingNo"] !== undefined) {
      return "unknown";
    }
    return "unknown";
  }

  private has(tool: string): boolean {
    // Explicit only: an agent that never listed AppWithAI tools routes exactly as it always did.
    return this.options.availableTools?.includes(tool) === true;
  }

  private businessIntent(mentioned: Record<string, unknown>): string | undefined {
    if (mentioned["recordTypes"] === true) return "record_types";
    if (mentioned["describeType"] !== undefined) return "record_describe";
    if (mentioned["recordType"] !== undefined && mentioned["recordId"] !== undefined) return "record_open";
    if (mentioned["recordType"] !== undefined) return "record_search";
    if (mentioned["reportId"] !== undefined) return "report_open";
    if (mentioned["reportQuery"] !== undefined) return "report_lookup";
    return undefined;
  }

  /** ADR-0014: what an AppWithAI question names, read only when the agent can ask it. */
  private extractBusiness(input: string, mentioned: Record<string, unknown>): void {
    const item = OPEN_ITEM_RE.exec(input);
    const kind = item?.[1]?.toLowerCase();
    if (item?.[2] !== undefined && isReportKind(kind) && UUID_RE.test(item[2]) && this.has(REPORT_TOOLS[kind].tool)) {
      mentioned["reportKind"] = kind;
      mentioned["reportId"] = item[2];
      return;
    }
    if (this.has("appwithai.dictionary.describe")) {
      const d = DESCRIBE_RE.exec(input);
      const named = (d?.[1] ?? d?.[2])?.trim();
      if (named !== undefined && named !== "") {
        mentioned["describeType"] = named;
        return;
      }
    }
    if (this.has("appwithai.record.search") && !(this.has("reporting.search") && NAMED_REPORT_RE.test(input))) {
      if (this.has("appwithai.entities.list") && ANY_PENDING_RE.test(input)) {
        mentioned["recordTypes"] = true;
        return;
      }
      const awaiting = MY_PENDING_RE.exec(input) ?? AWAITING_RE.exec(input);
      if (awaiting?.[1] !== undefined) {
        mentioned["recordType"] = awaiting[1].trim();
        mentioned["awaiting"] = true;
        return;
      }
      const open = OPEN_RE.exec(input);
      const token = open?.[2]?.trim();
      if (open?.[1] !== undefined && token !== undefined && /\d/.test(token)) {
        mentioned["recordType"] = open[1].trim();
        // A record's id opens it; a display value ("ADM-0002") is searched for (ADR-0016).
        if (UUID_RE.test(token) && this.has("appwithai.record.get")) mentioned["recordId"] = token;
        else mentioned["search"] = token;
        return;
      }
      const search = SEARCH_RE.exec(input);
      if (search?.[1] !== undefined && search[2] !== undefined) {
        mentioned["recordType"] = search[1].trim();
        mentioned["search"] = search[2].trim();
        return;
      }
    }
    if (this.has("reporting.search")) {
      const report = REPORT_RE.exec(input);
      if (report !== null) {
        const words = input.replace(/[?.!,"“”']/g, " ").replace(REPORT_STOP, " ").replace(/\s+/g, " ").trim();
        // The kind named is the kind listed; with no other word, all of that kind.
        mentioned["reportQuery"] = {
          kind: (report[1] ?? "report").toLowerCase().replace(/s$/, ""), ...(words === "" ? {} : { query: words }),
        };
        return;
      }
    }
    if (this.has("appwithai.entities.list") && RECORD_TYPES_RE.test(input)) {
      mentioned["recordTypes"] = true;
      return;
    }
    if (this.has("appwithai.record.search")) {
      const list = LIST_RE.exec(input) ?? FIND_RE.exec(input);
      if (list?.[1] !== undefined) mentioned["recordType"] = list[1].trim();
    }
  }

  /** Entities named in THIS utterance. Carry-over is applied by the caller (Part II §42). */
  private extractEntities(input: string): Record<string, unknown> {
    const mentioned: Record<string, unknown> = {};
    this.extractBusiness(input, mentioned);

    const container = CONTAINER_RE.exec(input.toUpperCase())?.[1];
    if (container !== undefined) mentioned["containerNo"] = container;

    const booking = BOOKING_RE.exec(input)?.[1];
    if (booking !== undefined) mentioned["bookingNo"] = booking.toUpperCase();

    const vessel = VESSEL_RE.exec(input)?.[1];
    if (vessel !== undefined) mentioned["vesselName"] = vessel.trim();

    return mentioned;
  }

  private planMemory(intent: string, scope: PlanScope): MemoryQuery[] {
    const base = {
      tenantId: scope.tenantId,
      agentId: scope.agentId,
      limit: this.options.memoryMaxFacts ?? 12,
    };
    const granted = (s: MemoryScope): boolean =>
      this.options.memoryScopes === undefined || this.options.memoryScopes.includes(s);

    const queries: MemoryQuery[] = [];

    // The subject the caller/user is identified as, under whichever scope the agent holds.
    for (const subjectScope of ["caller", "user", "customer"] as const) {
      if (!granted(subjectScope)) continue;
      queries.push({
        ...base,
        scope: subjectScope,
        ...(scope.subjectType === undefined ? {} : { subjectType: scope.subjectType }),
        ...(scope.subjectId === undefined ? {} : { subjectId: scope.subjectId }),
      });
      break;
    }

    // Conversation-scoped memory only matters once the task is under way.
    if (intent !== "smalltalk") {
      if (granted("conversation")) {
        queries.push({
          ...base,
          scope: "conversation",
          subjectType: "conversation",
          subjectId: scope.conversationId,
          limit: 6,
        });
      }
      if (granted("task")) queries.push({ ...base, scope: "task", limit: 4 });
    }
    return queries;
  }

  private planKnowledge(
    intent: string,
    input: string,
    scope: PlanScope,
  ): ContextPlan["knowledgeQuery"] {
    // I-3: knowledge explains; it is not consulted for "what is true now" questions.
    if (intent !== "procedure" && intent !== "definition" && intent !== "unknown") return undefined;
    if (intent === "unknown" && input.trim().split(/\s+/).length < 3) return undefined;
    return {
      tenantId: scope.tenantId,
      agentId: scope.agentId,
      text: input,
      limit: this.options.ragMaxChunks ?? 6,
      ...(this.options.ragProfile === undefined ? {} : { profile: this.options.ragProfile }),
      ...(this.options.ragSources === undefined ? {} : { sources: this.options.ragSources }),
    };
  }

  private planServiceCalls(
    intent: string,
    entities: Record<string, unknown>,
  ): ServiceCallPlan[] {
    const available = this.options.availableTools;
    const can = (tool: string): boolean => available === undefined || available.includes(tool);
    const calls: ServiceCallPlan[] = [];

    if (intent === "container_status" && typeof entities["containerNo"] === "string"
      && can("shipping.container.lookup")) {
      calls.push({
        service: "shipping.container.lookup",
        operation: "get_container",
        arguments: { containerNo: entities["containerNo"] },
        maxAgeMs: 0,
      });
    }
    if (intent === "booking_status" && typeof entities["bookingNo"] === "string"
      && can("shipping.booking.lookup")) {
      calls.push({
        service: "shipping.booking.lookup",
        operation: "get_booking",
        arguments: { bookingNo: entities["bookingNo"] },
        maxAgeMs: 60_000,
      });
    }
    // ADR-0014 — the AppWithAI calls, each through its own tool (I-4: the planner only plans calls
    // the agent can make; the tool still re-checks the permission when it runs).
    if (intent === "record_types" && this.has("appwithai.entities.list")) {
      calls.push({ service: "appwithai.entities.list", operation: "list_entities", arguments: {}, maxAgeMs: 60_000 });
    }
    if (intent === "record_describe" && typeof entities["describeType"] === "string") {
      calls.push({
        service: "appwithai.dictionary.describe", operation: "describe_entity",
        arguments: { entity: entities["describeType"] }, maxAgeMs: 60_000,
      });
    }
    if (intent === "record_search" && typeof entities["recordType"] === "string"
      && this.has("appwithai.record.search")) {
      calls.push({
        service: "appwithai.record.search", operation: "search_records",
        arguments: {
          entity: entities["recordType"],
          ...(typeof entities["search"] === "string" ? { search: entities["search"] } : {}),
          ...(entities["awaiting"] === true ? { awaiting: true } : {}),
        },
        maxAgeMs: 60_000,
      });
    }
    if (intent === "record_open" && typeof entities["recordType"] === "string"
      && typeof entities["recordId"] === "string") {
      const args = { entity: entities["recordType"], id: entities["recordId"] };
      calls.push({ service: "appwithai.record.get", operation: "get_record", arguments: args, maxAgeMs: 0 });
      // The buttons this person may press on it — the application filters them by role (%%rbac).
      if (this.has("appwithai.record.actions")) {
        calls.push({ service: "appwithai.record.actions", operation: "list_actions", arguments: args, maxAgeMs: 0 });
      }
    }
    const kind = entities["reportKind"];
    if (intent === "report_open" && typeof entities["reportId"] === "string" && isReportKind(kind)) {
      const { tool, operation, argument } = REPORT_TOOLS[kind];
      calls.push({ service: tool, operation, arguments: { [argument]: entities["reportId"] }, maxAgeMs: 60_000 });
    }
    if (intent === "report_lookup" && typeof entities["reportQuery"] === "object" && entities["reportQuery"] !== null) {
      calls.push({
        service: "reporting.search", operation: "search",
        arguments: { ...entities["reportQuery"] }, maxAgeMs: 60_000,
      });
    }
    if (intent === "vessel_schedule" && can("shipping.vessel.schedule")) {
      const vessel = entities["vesselName"];
      const container = entities["containerNo"];
      if (typeof vessel === "string") {
        calls.push({
          service: "shipping.vessel.schedule",
          operation: "get_vessel",
          arguments: { vesselName: vessel },
          maxAgeMs: 5 * 60_000,
        });
      } else if (typeof container === "string" && can("shipping.container.lookup")) {
        // The vessel is unknown but the container knows it — look the container up first.
        calls.push({
          service: "shipping.container.lookup",
          operation: "get_container",
          arguments: { containerNo: container },
          maxAgeMs: 0,
        });
      }
    }
    return calls;
  }

  /** Part II §130's "Unknown → clarification" branch. */
  private clarificationFor(
    intent: string,
    entities: Record<string, unknown>,
    serviceCalls: readonly ServiceCallPlan[],
  ): string | undefined {
    if (serviceCalls.length > 0) return undefined;
    if (intent === "container_status" && entities["containerNo"] === undefined) {
      return "Which container number should I check? They look like MSCU1234567.";
    }
    if (intent === "booking_status" && entities["bookingNo"] === undefined) {
      return "Which booking reference should I look up?";
    }
    if (intent === "vessel_schedule" && entities["vesselName"] === undefined
      && entities["containerNo"] === undefined) {
      return "Which vessel or container should I check the schedule for?";
    }
    return undefined;
  }
}
