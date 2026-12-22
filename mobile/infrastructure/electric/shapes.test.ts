import { describe, expect, it } from "vitest";
import { SHAPES, SYNCED_TABLES, buildShape } from "./shapes.js";

const TENANT = "11111111-1111-7111-8111-111111111111";
const AGENT = "22222222-2222-7222-8222-222222222222";

describe("sync shapes (I-2, I-7, Playbook P-3)", () => {
  it("scopes every tenant-data shape by tenant", () => {
    for (const [name, def] of Object.entries(SHAPES)) {
      if (name === "agent_type") continue;      // tenant-neutral configuration
      const where = def.where({ tenantId: TENANT, agentId: AGENT });
      expect(where, name).toContain(`tenant_id = '${TENANT}'`);
    }
  });

  it("refuses a predicate value that is not a uuid, instead of interpolating it (§0.7)", () => {
    expect(() => SHAPES["agent_memory"]?.where({
      tenantId: "'; DROP TABLE agent_memory; --", agentId: AGENT,
    })).toThrowError(/must be a uuid/);
  });

  it("escapes a text literal in a subject-scoped predicate", () => {
    const where = SHAPES["local_business_cache"]?.where({
      tenantId: TENANT, agentId: AGENT, subjectId: "o'brien",
    });
    expect(where).toContain("''brien");
  });

  it("declares, for every shape, whether it is partitioned by agent (I-8)", () => {
    expect(Object.fromEntries(Object.entries(SHAPES).map(([n, d]) => [n, d.scope]))).toEqual({
      agent: "tenant", agent_type: "tenant", agent_memory: "agent", conversation: "agent",
      conversation_turn: "tenant", document_chunk: "tenant", local_business_cache: "tenant",
    });
  });

  it("requires a real agent id for an agent-scoped shape instead of guessing one", () => {
    for (const [name, def] of Object.entries(SHAPES)) {
      if (def.scope !== "agent") continue;
      expect(() => def.where({ tenantId: TENANT }), name).toThrowError(/agentId must be a uuid/);
      expect(def.where({ tenantId: TENANT, agentId: AGENT }), name).toContain(`agent_id = '${AGENT}'`);
    }
  });

  it("builds a tenant-scoped shape without an agent", () => {
    expect(buildShape("conversation_turn", { tenantId: TENANT })).toEqual({
      table: "conversation_turn", where: `tenant_id = '${TENANT}'`, scope: "tenant",
    });
  });

  it("does not resolve a prototype property as a shape name", () => {
    for (const name of ["__proto__", "constructor", "toString"]) {
      expect(() => buildShape(name, { tenantId: TENANT }), name).toThrowError(/unknown sync shape/);
    }
  });

  it("exposes the synced tables the migration parity guard checks", () => {
    expect(SYNCED_TABLES).toContain("agent_memory");
    expect(SYNCED_TABLES).toContain("local_business_cache");
    expect(new Set(SYNCED_TABLES).size).toBe(SYNCED_TABLES.length);
  });

  it("reports an unknown shape rather than syncing something undeclared", () => {
    expect(() => buildShape("not_a_shape", { tenantId: TENANT, agentId: AGENT }))
      .toThrowError(/unknown sync shape/);
  });
});
