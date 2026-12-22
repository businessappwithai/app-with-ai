// infrastructure/electric/shapes.ts — every synced subset in one place (§III.10, Playbook P-3).
import { AppError, isUuid } from "@lap/agent-domain";

export interface ShapeContext {
  tenantId: string;
  /** Required by `scope: "agent"` shapes, ignored by tenant-scoped ones. */
  agentId?: string | undefined;
  subjectId?: string | undefined;
}

export interface SyncShapeDef {
  table: string;
  /**
   * What the shape is partitioned by besides the tenant. An `"agent"` shape is requested once per
   * agent the device runs (I-8: agent isolation), so each agent's rows sync, refetch and resume
   * independently; a `"tenant"` shape is requested once.
   */
  scope: "tenant" | "agent";
  /** WHERE clause scoping the device's subset (tenant + subject). Never sync whole tables. */
  where: (ctx: ShapeContext) => string;
}

/**
 * §0.7 forbids interpolating unvalidated values into SQL. Shape predicates are strings by
 * Electric's contract, so identifiers are validated as UUIDs and literals are escaped before
 * they reach the predicate — a shape is a query, and it gets the same treatment as one.
 */
function uuidLiteral(value: string, field: string): string {
  if (!isUuid(value)) {
    throw AppError.of("validation", `shape predicate field ${field} must be a uuid`, {
      invariant: "I-7",
    });
  }
  return `'${value}'`;
}

function textLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export const SHAPES: Record<string, SyncShapeDef> = {
  agent: {
    table: "agent",
    scope: "tenant",
    where: (c) => `tenant_id = ${uuidLiteral(c.tenantId, "tenantId")}`,
  },
  agent_type: {
    // Agent types are tenant-neutral configuration; the device still only pulls what its
    // agents reference, which the server enforces by scoping the shape to the agent's type.
    table: "agent_type",
    scope: "tenant",
    where: () => "true",
  },
  agent_memory: {
    table: "agent_memory",
    scope: "agent",
    where: (c) =>
      `tenant_id = ${uuidLiteral(c.tenantId, "tenantId")} AND agent_id = ${uuidLiteral(c.agentId ?? "", "agentId")}`,
  },
  conversation: {
    table: "conversation",
    scope: "agent",
    where: (c) =>
      `tenant_id = ${uuidLiteral(c.tenantId, "tenantId")} AND agent_id = ${uuidLiteral(c.agentId ?? "", "agentId")}`,
  },
  conversation_turn: {
    table: "conversation_turn",
    scope: "tenant",
    where: (c) => `tenant_id = ${uuidLiteral(c.tenantId, "tenantId")}`,
  },
  document_chunk: {
    table: "document_chunk",
    scope: "tenant",
    where: (c) => `tenant_id = ${uuidLiteral(c.tenantId, "tenantId")}`,
  },
  local_business_cache: {
    table: "local_business_cache",
    scope: "tenant",
    where: (c) =>
      c.subjectId === undefined
        ? `tenant_id = ${uuidLiteral(c.tenantId, "tenantId")}`
        : `tenant_id = ${uuidLiteral(c.tenantId, "tenantId")} AND key LIKE ${textLiteral(`${c.subjectId}%`)}`,
  },
  // TODO(agent): add new shapes here when a table must reach the device (Playbook P-3).
};

/** Tables the parity guard in scripts/migrate.ts must find on both sides (I-2). */
export const SYNCED_TABLES: readonly string[] = Object.values(SHAPES).map((s) => s.table);

export function buildShape(
  name: string,
  ctx: ShapeContext,
): { table: string; where: string; scope: SyncShapeDef["scope"] } {
  const def = Object.hasOwn(SHAPES, name) ? SHAPES[name] : undefined;
  if (!def) throw AppError.of("not_found", `unknown sync shape: ${name}`);
  return { table: def.table, where: def.where(ctx), scope: def.scope };
}
