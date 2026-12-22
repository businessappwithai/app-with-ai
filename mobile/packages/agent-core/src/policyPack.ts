import { z } from "zod";
import type { AgentDefinition } from "@lap/agent-domain";
import { DEFAULT_POLICY_PACK, type PolicyPack } from "@lap/policies";

const PolicyFileSchema = z.object({
  version: z.string().optional(),
  require_sources_for_business_facts: z.boolean().optional(),
  min_confidence: z.number().min(0).max(1).optional(),
  min_evidence_score: z.number().min(0).max(1).optional(),
  business_fact_intents: z.array(z.string()).optional(),
  allowed_tools: z.array(z.string()).optional(),
  grants: z.array(z.string()).optional(),
});

/**
 * Merges an agent package's `policies/policy.yaml` with the platform defaults.
 *
 * A package may only *narrow* the platform floor: it cannot switch off grounding or lower the
 * evidence bar below the platform minimum, because I-6 is not a per-agent preference.
 */
export function policyPackFor(
  definition: AgentDefinition,
  policyFile: unknown,
): PolicyPack {
  const parsed = PolicyFileSchema.safeParse(policyFile ?? {});
  const file = parsed.success ? parsed.data : {};

  return {
    version: file.version ?? definition.policies.version,
    grants: file.grants ?? definition.grants,
    allowedTools: file.allowed_tools ?? definition.tools,
    requireSourcesForBusinessFacts:
      DEFAULT_POLICY_PACK.requireSourcesForBusinessFacts
      || (file.require_sources_for_business_facts
        ?? definition.policies.requireSourcesForBusinessFacts),
    minConfidence: Math.max(
      DEFAULT_POLICY_PACK.minConfidence,
      file.min_confidence ?? definition.policies.minConfidence,
    ),
    minEvidenceScore: Math.max(
      DEFAULT_POLICY_PACK.minEvidenceScore,
      file.min_evidence_score ?? DEFAULT_POLICY_PACK.minEvidenceScore,
    ),
    businessFactIntents: [
      ...new Set([
        ...DEFAULT_POLICY_PACK.businessFactIntents,
        ...(file.business_fact_intents ?? []),
      ]),
    ],
  };
}
