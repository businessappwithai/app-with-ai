import type { SyncShape } from "@lap/agent-domain";

/** The part of a catalogue entry the plan needs. Injected, not imported, so agent-core stays a package. */
export interface PlannableShape {
  table: string;
  scope: "tenant" | "agent";
  where: (ctx: {
    tenantId: string; agentId?: string | undefined; subjectId?: string | undefined;
  }) => string;
}

/**
 * Part II §32, I-8 — which shape subscriptions a device opens.
 *
 * A tenant-scoped shape is opened once. An agent-scoped shape is opened once per agent the device
 * runs, with that agent's real id, so each agent's rows sync, resume and refetch on their own and
 * an agent's memory never rides along with another's. Previously every shape was opened with the
 * tenant id standing in for the agent id, which made agent-scoped predicates match nothing.
 */
export function planShapeSubscriptions(input: {
  tenantId: string;
  agentIds: readonly string[];
  shapes: Readonly<Record<string, PlannableShape>>;
}): SyncShape[] {
  const plan: SyncShape[] = [];
  for (const [name, def] of Object.entries(input.shapes)) {
    if (def.scope === "tenant") {
      plan.push({
        name, table: def.table, tenantId: input.tenantId,
        where: def.where({ tenantId: input.tenantId }),
      });
      continue;
    }
    for (const agentId of input.agentIds) {
      plan.push({
        name, table: def.table, tenantId: input.tenantId, agentId,
        where: def.where({ tenantId: input.tenantId, agentId }),
      });
    }
  }
  return plan;
}
