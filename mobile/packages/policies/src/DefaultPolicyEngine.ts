import {
  RAG_CONFIDENCE_FLOOR,
  type AgentSession, type EvidencePack, type ModelProposal, type PolicyDecision,
  type PolicyEngine, type ToolDescriptor,
} from "@lap/agent-domain";
import { type Logger, nullLogger } from "@lap/shared-kernel";

/** Part II §49, §135–136 — the policy pack an agent package ships (config only, I-12). */
export interface PolicyPack {
  version: string;
  /** Permissions this agent's tools may require (I-4). */
  grants: readonly string[];
  /** Tool ids the agent may request at all. */
  allowedTools: readonly string[];
  /** I-6: business-fact answers must cite live data or knowledge. */
  requireSourcesForBusinessFacts: boolean;
  /** Below this, the runtime asks instead of answering (Part II §135). */
  minConfidence: number;
  /** Retrieval score below which knowledge is not evidence. */
  minEvidenceScore: number;
  /** Intents that always need grounding, i.e. are never answerable from model priors. */
  businessFactIntents: readonly string[];
}

export const DEFAULT_POLICY_PACK: PolicyPack = {
  version: "1",
  grants: [],
  allowedTools: [],
  requireSourcesForBusinessFacts: true,
  minConfidence: 0.4,
  minEvidenceScore: RAG_CONFIDENCE_FLOOR,
  businessFactIntents: [
    "container_status", "booking_status", "vessel_schedule", "shipment_status",
    "gate_appointment", "yard_position",
  ],
};

export interface PolicyEngineOptions {
  pack?: PolicyPack;
  logger?: Logger;
  /** Tool catalogue, so the engine can reject an action whose schema cannot be satisfied. */
  tools?: readonly ToolDescriptor[];
}

/**
 * §III.8 step 3 — the disposer. Everything the model proposed is treated as untrusted input:
 * the engine checks the action against the catalogue and grants (I-4), enforces tenancy (I-7),
 * and refuses ungrounded business claims (I-6).
 */
export class DefaultPolicyEngine implements PolicyEngine {
  private readonly pack: PolicyPack;
  private readonly log: Logger;

  constructor(private readonly options: PolicyEngineOptions = {}) {
    this.pack = options.pack ?? DEFAULT_POLICY_PACK;
    this.log = options.logger ?? nullLogger;
  }

  /** The evidence for this turn, needed to verify citations (I-6). Set by the runtime. */
  private evidence: EvidencePack | undefined;

  withEvidence(evidence: EvidencePack): this {
    this.evidence = evidence;
    return this;
  }

  async validate(proposal: ModelProposal, session: AgentSession): Promise<PolicyDecision> {
    // I-7: a session without a tenant cannot be served at all.
    if (session.tenantId === "" || session.agentId === "") {
      return this.deny("tenancy", "session is not tenant-scoped",
        "I can't help with that right now.");
    }

    if (proposal.clarification !== undefined && proposal.action === undefined) {
      return { allowed: true, reason: "clarification" };
    }

    if (proposal.action !== undefined) {
      const denial = this.validateAction(proposal.action.name);
      if (denial !== undefined) return denial;
      return { allowed: true, action: proposal.action };
    }

    if (proposal.confidence < this.pack.minConfidence) {
      return this.deny(
        "min_confidence",
        `confidence ${proposal.confidence.toFixed(2)} below floor ${this.pack.minConfidence}`,
        "I'm not confident enough to answer that — could you give me a bit more detail?",
      );
    }

    if (this.needsGrounding(proposal)) {
      const grounded = this.hasUsableEvidence(proposal);
      if (!grounded) {
        // I-6: no evidence, no business fact. The agent says so instead of guessing.
        this.log.info("policy denied ungrounded business answer", { intent: proposal.intent });
        return this.deny(
          "requires_grounding",
          `intent ${proposal.intent} requires cited live data or knowledge`,
          "I don't have verified information on that right now, so I'd rather not guess. " +
          "I can check the live system if you give me the reference.",
        );
      }
    }

    return { allowed: true };
  }

  private validateAction(name: string): PolicyDecision | undefined {
    if (this.pack.allowedTools.length > 0 && !this.pack.allowedTools.includes(name)) {
      return this.deny("tool_not_allowed", `tool ${name} is not in this agent's package`,
        "I'm not able to do that from here.");
    }
    const descriptor = this.options.tools?.find((t) => t.id === name);
    if (this.options.tools !== undefined && descriptor === undefined) {
      return this.deny("unknown_tool", `tool ${name} is not registered`,
        "I'm not able to do that from here.");
    }
    const missing = descriptor?.permissions.filter((p) => !this.pack.grants.includes(p)) ?? [];
    if (missing.length > 0) {
      return this.deny("missing_permission", `missing grant(s): ${missing.join(", ")}`,
        "I don't have permission to look that up.");
    }
    return undefined;
  }

  private needsGrounding(proposal: ModelProposal): boolean {
    if (!this.pack.requireSourcesForBusinessFacts) return false;
    if (proposal.answer === undefined) return false;
    return this.pack.businessFactIntents.includes(proposal.intent);
  }

  /** A citation only counts if it points at an item actually in this turn's pack (I-6). */
  private hasUsableEvidence(proposal: ModelProposal): boolean {
    const pack = this.evidence;
    if (pack === undefined) return proposal.citations.length > 0;

    const usable = pack.items.filter(
      (item) =>
        (item.kind === "live" || item.kind === "knowledge") &&
        (item.kind === "live" || (item.score ?? 0) >= this.pack.minEvidenceScore),
    );
    if (usable.length === 0) return false;
    if (proposal.citations.length === 0) return false;

    return proposal.citations.some((citation) =>
      usable.some((item) => {
        const source = item.provenance.sourceId ?? item.provenance.title
          ?? item.provenance.sourceType;
        return citation.includes(source);
      }));
  }

  private deny(rule: string, reason: string, saferResponse: string): PolicyDecision {
    return { allowed: false, rule, reason, saferResponse };
  }
}
