import {
  AUTHORITY_ORDER, type ContextItem, type EvidencePack, type StructuredGenerationRequest,
} from "@lap/agent-domain";

/**
 * Part II §136 — the hallucination policy, verbatim in the system prompt. Prompts are versioned
 * data, not code, so agent packages may override this; the default is the platform's floor.
 */
export const HALLUCINATION_POLICY = `Rules:

1. Never invent current business data.
2. Use live service data for current state.
3. Use retrieved knowledge for procedures.
4. Treat memory as contextual, not authoritative.
5. If evidence is insufficient, say so.
6. Do not invent citations.
7. Do not execute actions without validated tools.`;

export const PROPOSAL_SCHEMA = {
  type: "object",
  required: ["intent", "entities", "citations", "confidence"],
  properties: {
    intent: { type: "string" },
    entities: { type: "object" },
    action: {
      type: "object",
      required: ["name", "args"],
      properties: { name: { type: "string" }, args: { type: "object" } },
    },
    answer: { type: "string" },
    citations: { type: "array", items: { type: "string" } },
    confidence: { type: "number" },
    clarification: { type: "string" },
  },
} as const;

const SECTION_TITLES: Record<ContextItem["kind"], string> = {
  live: "LIVE DATA",
  knowledge: "KNOWLEDGE",
  memory: "MEMORY",
  turn: "RECENT DIALOGUE",
};

/** Stable evidence label so the model can cite an item and the policy engine can verify it. */
export function evidenceId(item: ContextItem, index: number): string {
  const source = item.provenance.sourceId ?? item.provenance.title ?? item.provenance.sourceType;
  return `E${index + 1}:${source}`;
}

/**
 * Part II §42 — renders the layered context stack. Sections are emitted in authority order
 * (I-5) so a small model reads the most authoritative material first.
 */
export function renderContext(evidence: EvidencePack): string {
  const byKind = new Map<ContextItem["kind"], { item: ContextItem; id: string }[]>();
  evidence.items.forEach((item, i) => {
    const bucket = byKind.get(item.kind) ?? [];
    bucket.push({ item, id: evidenceId(item, i) });
    byKind.set(item.kind, bucket);
  });

  const kindRank = (kind: ContextItem["kind"]): number => {
    const items = byKind.get(kind) ?? [];
    return items.reduce<number>(
      (rank, { item }) => Math.min(rank, AUTHORITY_ORDER.indexOf(item.authority)),
      AUTHORITY_ORDER.length,
    );
  };

  const sections: string[] = [];
  for (const kind of [...byKind.keys()].sort((a, b) => kindRank(a) - kindRank(b))) {
    const items = byKind.get(kind) ?? [];
    if (items.length === 0) continue;
    const body = items
      .map(({ item, id }) => {
        const freshness = item.provenance.freshness ?? "unknown";
        const title = item.provenance.title === undefined ? "" : ` — ${item.provenance.title}`;
        return `[${id}] (${freshness}${title}) ${item.content}`;
      })
      .join("\n");
    sections.push(`## ${SECTION_TITLES[kind]}\n${body}`);
  }
  return sections.join("\n\n");
}

/** Full prompt for a structured proposal: context stack + tool catalogue + output contract. */
export function renderProposalPrompt(req: StructuredGenerationRequest): string {
  const tools = req.tools.length === 0
    ? "(none available)"
    : req.tools.map((t) => `- ${t.name}: ${t.description} args=${JSON.stringify(t.schema)}`).join("\n");

  return `## SESSION
state=${req.state.state} turns=${req.state.turnCount}${
  req.state.summary === undefined ? "" : `\nsummary: ${req.state.summary}`}

${renderContext(req.evidence)}

## TOOLS YOU MAY REQUEST
${tools}

## USER
${req.input}

## OUTPUT CONTRACT
Reply with a single JSON object and nothing else:
${JSON.stringify(PROPOSAL_SCHEMA)}
Cite evidence by its [E#:source] label in "citations". If no evidence supports a business fact,
leave "answer" empty and either request a tool in "action" or ask in "clarification".`;
}

export function renderSystemPrompt(req: StructuredGenerationRequest): string {
  const base = req.system ?? "You are a specialist agent.";
  return `${base}\n\n${HALLUCINATION_POLICY}`;
}
