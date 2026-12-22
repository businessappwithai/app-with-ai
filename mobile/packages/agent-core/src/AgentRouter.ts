import { AppError, type AgentDefinition } from "@lap/agent-domain";

export interface RouteResult {
  code: string;
  reason: string;
  confidence: number;
}

/**
 * Part II §82–83 — picks the agent for an utterance when the user has not chosen one.
 *
 * Routing is explicit and conservative: an ambiguous question stays with the current agent
 * rather than silently switching, because switching changes which memory and tools are in scope
 * (I-8) and a surprise switch is worse than a slightly wrong specialist.
 */
export class AgentRouter {
  constructor(private readonly agents: readonly AgentDefinition[]) {}

  route(input: string, currentCode?: string): RouteResult {
    const text = input.toLowerCase();

    const rules: { code: string; pattern: RegExp; reason: string }[] = [
      {
        code: "shipping-information",
        pattern: /\b([a-z]{4}\d{7}|container|booking|vessel|bill of lading|cutoff|eta|etd|shipment)\b/i,
        reason: "shipping vocabulary",
      },
      {
        code: "yard-operations",
        pattern: /\b(yard|gate (appointment|in|out)|block|reach stacker|rtg|stack|reefer plug)\b/i,
        reason: "yard vocabulary",
      },
      {
        code: "personal-secretary",
        pattern: /\b(remind me|my calendar|note to self|personal|preference|remember that i)\b/i,
        reason: "personal-assistant vocabulary",
      },
    ];

    for (const rule of rules) {
      if (!this.has(rule.code)) continue;
      if (rule.pattern.test(text)) {
        return { code: rule.code, reason: rule.reason, confidence: 0.8 };
      }
    }

    if (currentCode !== undefined && this.has(currentCode)) {
      return { code: currentCode, reason: "kept the active agent", confidence: 0.3 };
    }

    const fallback = this.agents[0];
    if (fallback === undefined) throw AppError.of("not_found", "no agents are installed");
    return { code: fallback.code, reason: "default agent", confidence: 0.2 };
  }

  private has(code: string): boolean {
    return this.agents.some((a) => a.code === code);
  }
}
