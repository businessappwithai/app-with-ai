import { describe, expect, it } from "vitest";
import { SHAPES } from "@lap/electric-shapes";
import { agentIdFor } from "./seed.js";
import { planShapeSubscriptions } from "./syncPlan.js";

const TENANT = "11111111-1111-7111-8111-111111111111";
const OTHER_TENANT = "99999999-9999-7999-8999-999999999999";
const SHIPPING = agentIdFor(TENANT, "shipping-information");
const YARD = agentIdFor(TENANT, "yard-operations");

const plan = (agentIds: string[]) => planShapeSubscriptions({ tenantId: TENANT, agentIds, shapes: SHAPES });

describe("planShapeSubscriptions (I-8)", () => {
  it("opens each tenant-scoped shape once, with no agent", () => {
    const tenantShapes = plan([SHIPPING, YARD]).filter((s) => SHAPES[s.name]?.scope === "tenant");
    expect(tenantShapes.map((s) => s.name).sort()).toEqual([
      "agent", "agent_type", "conversation_turn", "document_chunk", "local_business_cache",
    ]);
    expect(tenantShapes.every((s) => s.agentId === undefined)).toBe(true);
  });

  it("opens each agent-scoped shape once per agent, filtered to that agent's real id", () => {
    const agentShapes = plan([SHIPPING, YARD]).filter((s) => SHAPES[s.name]?.scope === "agent");
    expect(agentShapes.map((s) => `${s.name}:${s.agentId}`).sort()).toEqual([
      `agent_memory:${SHIPPING}`, `agent_memory:${YARD}`,
      `conversation:${SHIPPING}`, `conversation:${YARD}`,
    ].sort());
    for (const s of agentShapes) {
      expect(s.where).toContain(`agent_id = '${s.agentId}'`);
      expect(s.where).toContain(`tenant_id = '${TENANT}'`);
    }
  });

  it("no longer uses the tenant id as a stand-in for an agent id", () => {
    for (const s of plan([SHIPPING, YARD])) expect(s.agentId).not.toBe(TENANT);
    expect(plan([SHIPPING]).filter((s) => s.where.includes(`agent_id = '${TENANT}'`))).toEqual([]);
  });

  it("opens no agent-scoped shape when the device runs no agents, and still syncs the tenant's", () => {
    const names = plan([]).map((s) => s.name);
    expect(names).not.toContain("agent_memory");
    expect(names).toContain("agent");
  });

  it("carries the tenant on every subscription", () => {
    expect(plan([SHIPPING]).every((s) => s.tenantId === TENANT)).toBe(true);
  });
});

describe("agentIdFor", () => {
  it("is stable, distinct per agent and per tenant, and a uuid", () => {
    expect(agentIdFor(TENANT, "shipping-information")).toBe(SHIPPING);
    expect(SHIPPING).not.toBe(YARD);
    expect(agentIdFor(OTHER_TENANT, "shipping-information")).not.toBe(SHIPPING);
    expect(SHIPPING).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  });
});
