import { AppError, type AgentDefinition } from "@lap/agent-domain";

/**
 * ADR-0015 — which of the installed agent packages a deployment offers, and which opens first.
 *
 * A device app built for one AppWithAI application installs that application's agent beside the
 * reference packages; `ENABLED_AGENTS` narrows the picker to what this deployment is for, and
 * `DEFAULT_AGENT` (else the first enabled package) is the one the chat opens on. Unset, every
 * installed package is offered and `shipping-information` opens first when installed, as before.
 */
export interface AgentSelection {
  agents: readonly AgentDefinition[];
  defaultCode: string;
}

const LEGACY_DEFAULT = "shipping-information";

export function selectAgents(
  installed: readonly AgentDefinition[],
  options: { enabled?: readonly string[]; defaultAgent?: string | undefined } = {},
): AgentSelection {
  const enabled = options.enabled ?? [];
  const unknown = enabled.filter((code) => !installed.some((a) => a.code === code));
  if (unknown.length > 0) {
    throw AppError.of("validation", `ENABLED_AGENTS names packages that are not installed: ${unknown.join(", ")}`);
  }
  // Keep the order ENABLED_AGENTS gives: it is the picker's order.
  const agents = enabled.length === 0
    ? installed
    : enabled.map((code) => installed.find((a) => a.code === code) as AgentDefinition);
  const first = agents[0];
  if (first === undefined) throw AppError.of("validation", "no agent package is installed");

  const wanted = options.defaultAgent;
  if (wanted !== undefined) {
    if (!agents.some((a) => a.code === wanted)) {
      throw AppError.of("validation", `DEFAULT_AGENT "${wanted}" is not an enabled agent package`);
    }
    return { agents, defaultCode: wanted };
  }
  const legacy = enabled.length === 0 && agents.some((a) => a.code === LEGACY_DEFAULT);
  return { agents, defaultCode: legacy ? LEGACY_DEFAULT : first.code };
}
