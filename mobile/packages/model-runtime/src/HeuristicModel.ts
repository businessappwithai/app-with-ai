import {
  RAG_CONFIDENCE_FLOOR,
  type ContextItem, type GenerationRequest, type LanguageModel, type ModelDelta,
  type ModelProposal, type ModelResponse, type StructuredGenerationRequest,
} from "@lap/agent-domain";
import { evidenceId } from "./prompt.js";

/**
 * A deterministic, dependency-free LanguageModel (ADR-0002).
 *
 * It exists for two jobs the platform cannot go without:
 *  - I-9's "defined fallback" when the native runtime is missing, cold, or times out;
 *  - I-13's offline mode on a device with no model weights resident.
 *
 * It proposes exactly like any other model — the runtime, policy engine and tools still dispose
 * (I-4) — and it never asserts a business fact that is not already in the evidence pack (I-6).
 */
export class HeuristicModel implements LanguageModel {
  readonly id = "heuristic";

  async generate(req: GenerationRequest): Promise<ModelResponse> {
    const text = req.prompt.slice(0, 0);
    return { text, tokensIn: 0, tokensOut: 0, model: this.id, finishReason: "stop" };
  }

  async *generateStream(req: GenerationRequest): AsyncIterable<ModelDelta> {
    const res = await this.generate(req);
    if (res.text !== "") yield { text: res.text, done: false };
    yield { text: "", done: true };
  }

  async generateStructured<T = ModelProposal>(req: StructuredGenerationRequest): Promise<T> {
    const plan = req.evidence.plan;
    const intent = plan?.intent ?? classifyIntent(req.input);
    const entities = plan?.entities ?? extractEntities(req.input);

    // A tool the planner already reached for has produced live evidence; anything else that
    // needs live data is proposed as an action for the policy engine to approve (I-4).
    const live = req.evidence.items.filter((i) => i.kind === "live");
    const knowledge = req.evidence.items.filter(
      (i) => i.kind === "knowledge" && (i.score ?? 0) >= RAG_CONFIDENCE_FLOOR,
    );

    if (plan?.clarification !== undefined) {
      return {
        intent, entities, citations: [], confidence: 0.4, clarification: plan.clarification,
      } as ModelProposal as T;
    }

    if (live.length === 0 && knowledge.length === 0) {
      const action = proposeAction(intent, entities, req.tools.map((t) => t.name));
      if (action !== undefined) {
        return { intent, entities, action, citations: [], confidence: 0.7 } as ModelProposal as T;
      }
      return {
        intent, entities, citations: [], confidence: 0.3,
        clarification: clarificationFor(intent, req.tools.map((t) => t.name)),
      } as ModelProposal as T;
    }

    // Grounded draft: cite exactly the items the answer is built from (I-6).
    const cited = live.length > 0 ? [...live, ...knowledge].slice(0, 4) : onePassage(knowledge);
    const citations = cited.map((item) => evidenceId(item, req.evidence.items.indexOf(item)));
    return {
      intent,
      entities,
      answer: draftAnswer(cited, req.input),
      citations,
      confidence: live.length > 0 ? 0.9 : 0.7,
    } as ModelProposal as T;
  }
}

const CONTAINER_RE = /\b([A-Z]{4}\d{7})\b/;
const BOOKING_RE = /\b(BKG[A-Z0-9]{4,})\b/i;
const VESSEL_RE = /\bvessel\s+([A-Z][\w-]*(?:\s+[A-Z][\w-]*)?)/i;

/**
 * Part II §130's query router, in the smallest form that routes correctly. The ContextPlanner
 * owns routing for the platform; this copy exists because adapter packages may not depend on
 * use-case packages (§0.5), and it only runs when no plan was attached to the pack.
 */
export function classifyIntent(input: string): string {
  const text = input.toLowerCase();
  if (CONTAINER_RE.test(input.toUpperCase())) return "container_status";
  if (BOOKING_RE.test(input)) return "booking_status";
  if (/\beta\b|schedule|arriv|depart|vessel/.test(text)) return "vessel_schedule";
  if (/how do i|procedure|process|steps|cutoff|policy|sop/.test(text)) return "procedure";
  if (/what is|what's|define|meaning|explain/.test(text)) return "definition";
  if (/hello|hi\b|good (morning|afternoon|evening)|thanks|thank you/.test(text)) return "smalltalk";
  return "unknown";
}

export function extractEntities(input: string): Record<string, unknown> {
  const entities: Record<string, unknown> = {};
  const container = CONTAINER_RE.exec(input.toUpperCase());
  if (container?.[1] !== undefined) entities["containerNo"] = container[1];
  const booking = BOOKING_RE.exec(input);
  if (booking?.[1] !== undefined) entities["bookingNo"] = booking[1].toUpperCase();
  const vessel = VESSEL_RE.exec(input);
  if (vessel?.[1] !== undefined) entities["vesselName"] = vessel[1].trim();
  return entities;
}

function proposeAction(
  intent: string,
  entities: Record<string, unknown>,
  available: readonly string[],
): { name: string; args: Record<string, unknown> } | undefined {
  const pick = (name: string): string | undefined => available.find((t) => t === name);

  if (intent === "container_status" && typeof entities["containerNo"] === "string") {
    const name = pick("shipping.container.lookup");
    if (name !== undefined) return { name, args: { containerNo: entities["containerNo"] } };
  }
  if (intent === "booking_status" && typeof entities["bookingNo"] === "string") {
    const name = pick("shipping.booking.lookup");
    if (name !== undefined) return { name, args: { bookingNo: entities["bookingNo"] } };
  }
  if (intent === "vessel_schedule" && typeof entities["vesselName"] === "string") {
    const name = pick("shipping.vessel.schedule");
    if (name !== undefined) return { name, args: { vesselName: entities["vesselName"] } };
  }
  return undefined;
}

function clarificationFor(intent: string, tools: readonly string[]): string {
  // ADR-0014: an agent over a generated application asks in that application's terms, never
  // about containers — a hospital's doctor has none.
  if (tools.some((t) => t.startsWith("appwithai."))) {
    return intent === "procedure"
      ? "I couldn't find that in this application's guide. I can look up records you can see — " +
        "ask \"what records can I see?\" to start."
      : "I'm not sure what to look up. Name a record type (\"show me <record type>\"), ask which " +
        "are waiting for you, or ask \"what records can I see?\".";
  }
  switch (intent) {
    case "container_status":
      return "Which container number should I check? It looks like ABCD1234567.";
    case "booking_status":
      return "Which booking reference should I look up?";
    case "vessel_schedule":
      return "Which vessel should I check the schedule for?";
    case "smalltalk":
      return "How can I help with your shipment today?";
    default:
      return "I don't have information on that yet — could you tell me the container, booking, or vessel involved?";
  }
}

/**
 * The section that answers, whole: the best passage and the rest of its own section. A passage from
 * another section of the same page matched the page's name, not the question — quoting it as well
 * buries the answer. Pages without sections keep what was retrieved.
 */
function onePassage(knowledge: readonly ContextItem[]): ContextItem[] {
  const best = knowledge[0]?.provenance;
  if (best?.section === undefined) return knowledge.slice(0, 4);
  return knowledge.filter((i) => i.provenance.title === best.title && i.provenance.section === best.section)
    .slice(0, 4);
}

const LIST_LINE = /^\s*(?:[-*]|\d+[.)])\s+/;
const ASKED_ABOUT = /[a-z]{5,}/g;

/** Of a quoted list, the items the question names ("discharge"), when it names any; else all of it. */
function relevantLines(content: string, question: string): string {
  const lines = content.split("\n");
  const items = lines.filter((line) => LIST_LINE.test(line));
  const terms = (question.toLowerCase().match(ASKED_ABOUT) ?? []).map((t) => t.replace(/(?:ies|s|ed|ing)$/, ""));
  const named = (line: string): boolean => terms.some((t) => line.toLowerCase().includes(t));
  if (items.length < 4 || !items.some(named)) return content;
  return lines.filter((line) => !LIST_LINE.test(line) || named(line)).join("\n");
}

/** Renders only what the evidence says; no interpolation of unsupported claims (I-6). */
function draftAnswer(items: readonly ContextItem[], question: string): string {
  const live = items.filter((i) => i.kind === "live");
  if (live.length > 0) {
    return live.map((i) => i.content).join(" ");
  }
  return items.map((i) => relevantLines(i.content, question)).filter((t) => t.trim() !== "").join("\n\n");
}
