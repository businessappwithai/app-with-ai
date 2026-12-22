import { AppError, type ModelProposal } from "@lap/agent-domain";

/**
 * A 0.6B-class model will not always emit clean JSON. Decoding is therefore forgiving about
 * packaging (code fences, leading prose) but strict about content: anything that cannot be
 * parsed into a well-formed proposal becomes a typed error, never a guessed answer (I-6).
 */
export function extractJsonObject(raw: string): string | undefined {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  const text = (fenced?.[1] ?? raw).trim();

  const start = text.indexOf("{");
  if (start < 0) return undefined;

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (escaped) { escaped = false; continue; }
    if (ch === "\\") { escaped = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return undefined;
}

function asRecord(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : {};
}

function asStringArray(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

/** Parse + normalize a model's raw output into a ModelProposal (I-4: a proposal, not an act). */
export function parseProposal(raw: string): ModelProposal {
  const json = extractJsonObject(raw);
  if (json === undefined) {
    throw AppError.of("validation", "model did not return a JSON proposal", { invariant: "I-4" });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (e) {
    throw AppError.of("validation", "model returned malformed JSON", { cause: e, invariant: "I-4" });
  }

  const obj = asRecord(parsed);
  const actionRaw = obj["action"];
  const action = actionRaw === undefined || actionRaw === null ? undefined : asRecord(actionRaw);
  const actionName = typeof action?.["name"] === "string" ? (action["name"] as string) : undefined;

  const confidence = typeof obj["confidence"] === "number" ? obj["confidence"] : 0.5;
  const answer = typeof obj["answer"] === "string" && obj["answer"].trim() !== ""
    ? (obj["answer"] as string).trim()
    : undefined;
  const clarification = typeof obj["clarification"] === "string" && obj["clarification"].trim() !== ""
    ? (obj["clarification"] as string).trim()
    : undefined;

  return {
    intent: typeof obj["intent"] === "string" ? (obj["intent"] as string) : "unknown",
    entities: asRecord(obj["entities"]),
    ...(actionName === undefined ? {} : { action: { name: actionName, args: asRecord(action?.["args"]) } }),
    ...(answer === undefined ? {} : { answer }),
    ...(clarification === undefined ? {} : { clarification }),
    citations: asStringArray(obj["citations"]),
    confidence: Math.min(1, Math.max(0, confidence)),
  };
}
