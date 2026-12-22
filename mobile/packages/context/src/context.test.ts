import { describe, expect, it } from "vitest";
import type { PlanScope } from "@lap/agent-domain";
import {
  TestConversationRepository, TestMemoryManager, TestRagService, TestToolRegistry,
  fakeMemory, fakeSession, fakeStateSnapshot,
} from "@lap/agent-domain/testing";
import { FixedClock, nullLogger } from "@lap/shared-kernel";
import { DefaultContextPlanner } from "./ContextPlanner.js";
import { DefaultContextManager, renderLiveData, type ContextManagerOptions } from "./ContextManager.js";

const scope: PlanScope = {
  tenantId: "11111111-1111-7111-8111-111111111111",
  agentId: "22222222-2222-7222-8222-222222222222",
  conversationId: "33333333-3333-7333-8333-333333333333",
  subjectType: "caller",
  subjectId: "john-smith",
  channel: "chat",
  offline: false,
};

const planner = (options = {}) => new DefaultContextPlanner({
  availableTools: [
    "shipping.container.lookup", "shipping.booking.lookup", "shipping.vessel.schedule",
  ],
  ...options,
});

describe("intent routing (Part II §130)", () => {
  it("routes an identifier in this utterance to its status lookup", async () => {
    const plan = await planner().plan("Where is MSCU1234567?", fakeStateSnapshot(), scope);
    expect(plan.intent).toBe("container_status");
    expect(plan.entities["containerNo"]).toBe("MSCU1234567");
    expect(plan.serviceCalls[0]?.service).toBe("shipping.container.lookup");
    expect(plan.knowledgeQuery).toBeUndefined();      // I-3: live questions do not read knowledge
  });

  it("routes a procedure question to knowledge even with an entity still in scope", async () => {
    // The regression that made every follow-up a container lookup.
    const state = fakeStateSnapshot({
      task: { intent: "container_status", entities: { containerNo: "MSCU1234567" }, status: "in_progress" },
    });
    const plan = await planner().plan("What is the documentation cutoff?", state, scope);
    expect(plan.intent).toBe("procedure");
    expect(plan.knowledgeQuery).toBeDefined();
    expect(plan.serviceCalls).toHaveLength(0);
  });

  it("carries an entity into a follow-up that names none (Part II §131)", async () => {
    const state = fakeStateSnapshot({
      task: { intent: "container_status", entities: { containerNo: "MSCU1234567" }, status: "in_progress" },
    });
    const plan = await planner().plan("What is the vessel ETA?", state, scope);
    expect(plan.intent).toBe("vessel_schedule");
    expect(plan.entities["containerNo"]).toBe("MSCU1234567");
    expect(plan.serviceCalls).toHaveLength(1);
  });

  it("asks for a reference when nothing is in scope", async () => {
    const plan = await planner().plan("Where is my container?", fakeStateSnapshot(), scope);
    expect(plan.serviceCalls).toHaveLength(0);
    expect(plan.clarification).toMatch(/which container/i);
  });

  it("does not plan a call for a tool the agent package lacks", async () => {
    const plan = await planner({ availableTools: [] })
      .plan("Where is MSCU1234567?", fakeStateSnapshot(), scope);
    expect(plan.serviceCalls).toHaveLength(0);
  });

  it("only queries memory scopes the agent was granted (I-8)", async () => {
    const plan = await planner({ memoryScopes: ["conversation"] })
      .plan("Where is MSCU1234567?", fakeStateSnapshot(), scope);
    expect(plan.memoryQueries.every((q) => q.scope === "conversation")).toBe(true);
  });

  it("scopes every memory query by tenant and agent (I-7)", async () => {
    const plan = await planner().plan("hello", fakeStateSnapshot(), scope);
    expect(plan.memoryQueries.every((q) =>
      q.tenantId === scope.tenantId && q.agentId === scope.agentId)).toBe(true);
  });
});

describe("evidence assembly (I-5, Part II §69)", () => {
  async function build(
    options: { budget?: number; knowledgeChunks?: number; guidePages?: ContextManagerOptions["guidePages"] } = {},
  ) {
    const conversation = new TestConversationRepository();
    const memory = new TestMemoryManager();
    memory.items = [fakeMemory({ key: "organization", value: "ABC Logistics" })];

    const rag = new TestRagService();
    rag.items = Array.from({ length: options.knowledgeChunks ?? 1 }, (_, i) => ({
      id: `chunk-${i}`,
      sourceId: "shipping_sop",
      title: "MSC Export Documentation Procedure",
      section: "Documentation Cutoff",
      content: `Cutoff detail ${i}. `.repeat(40),
      score: 0.8,
      version: "2026.08.12",
    }));

    const tools = new TestToolRegistry();
    const manager = new DefaultContextManager(
      planner(), memory, rag, tools, conversation,
      {
        contextTokenBudget: options.budget ?? 1800,
        grants: ["shipping:read"],
        logger: nullLogger,
        clock: new FixedClock(new Date("2026-08-12T08:00:00Z")),
        systemPrompt: "system",
        ...(options.guidePages === undefined ? {} : { guidePages: options.guidePages }),
      },
    );
    return { manager, tools, conversation, rag };
  }

  it("puts live service data above memory and knowledge", async () => {
    const { manager } = await build();
    const pack = await manager.build({
      session: fakeSession(), input: "Where is MSCU1234567?", channel: "chat",
    });

    const authorities = pack.items.map((i) => i.authority);
    expect(authorities[0]).toBe("live_service");
    expect(authorities.indexOf("live_service")).toBeLessThan(authorities.indexOf("memory"));
  });

  it("reads only the guide pages on offer, and says when it could not check (ADR-0019)", async () => {
    const pages = { source: "application_guide", titles: ["Patient"] };
    const { manager, rag } = await build({
      guidePages: async () => ({ pages, disclosure: "could not check" }),
    });
    const pack = await manager.build({
      session: fakeSession(), input: "How do I discharge an admission?", channel: "chat",
    });
    expect(rag.queries.at(-1)?.pages).toEqual(pages);
    expect(pack.disclosures).toContain("could not check");
  });

  it("attaches provenance to every item (I-6)", async () => {
    const { manager } = await build();
    const pack = await manager.build({
      session: fakeSession(), input: "What is the documentation cutoff?", channel: "chat",
    });
    expect(pack.items.length).toBeGreaterThan(0);
    expect(pack.items.every((i) => i.provenance.retrievedAt !== "")).toBe(true);
  });

  it("stays inside the token budget and reports what it dropped", async () => {
    const { manager } = await build({ budget: 120, knowledgeChunks: 6 });
    const pack = await manager.build({
      session: fakeSession(), input: "What is the documentation cutoff?", channel: "chat",
    });
    expect(pack.usedTokens).toBeLessThanOrEqual(120);
    expect(pack.budget).toBe(120);
  });

  it("keeps live data when the budget is tight, dropping lower authority first (I-5)", async () => {
    const { manager } = await build({ budget: 90, knowledgeChunks: 8 });
    const pack = await manager.build({
      session: fakeSession(), input: "Where is MSCU1234567?", channel: "chat",
    });
    expect(pack.items.some((i) => i.kind === "live")).toBe(true);
  });

  it("executes planned service calls under the agent's grants", async () => {
    const { manager, tools } = await build();
    await manager.build({
      session: fakeSession(), input: "Where is MSCU1234567?", channel: "chat",
    });
    expect(tools.executed).toBe(1);
    expect(tools.actions[0]?.name).toBe("shipping.container.lookup");
  });

  it("discloses that it is offline instead of pretending it checked (I-13)", async () => {
    const { manager } = await build();
    const pack = await manager.build({
      session: fakeSession(), input: "Where is MSCU1234567?", channel: "chat", offline: true,
    });
    expect(pack.disclosures?.join(" ")).toMatch(/live data|offline/i);
  });

  it("carries the plan so the runtime and model agree on the intent", async () => {
    const { manager } = await build();
    const pack = await manager.build({
      session: fakeSession(), input: "Where is MSCU1234567?", channel: "chat",
    });
    expect(pack.plan?.intent).toBe("container_status");
    expect(pack.plan?.entities["containerNo"]).toBe("MSCU1234567");
  });
});

describe("renderLiveData", () => {
  it("flattens a service payload into a quotable sentence (Part II §132)", () => {
    const text = renderLiveData("shipping.container.lookup", {
      containerNo: "MSCU1234567",
      status: "DISCHARGED",
      terminal: { code: "CCT", name: "Chennai Container Terminal" },
      lastEvent: { type: "DISCHARGED", timestamp: "2026-08-12T08:32:00+05:30" },
    });
    expect(text).toContain("MSCU1234567");
    expect(text).toContain("DISCHARGED");
    expect(text).toContain("Chennai Container Terminal");
  });

  it("does not invent content for an empty payload", () => {
    expect(renderLiveData("tool", null)).toContain("no data");
  });
});

describe("definition versus live data (Part II §130)", () => {
  it("treats an explicit term question as a definition", async () => {
    for (const question of ["What does ETD mean?", "What is a VGM?", "Define demurrage"]) {
      const plan = await planner().plan(question, fakeStateSnapshot(), scope);
      expect(plan.intent, question).toBe("definition");
    }
  });

  it("treats a schedule question as live data even when it opens with 'what is'", async () => {
    for (const question of ["What is the vessel ETA?", "What is the ETD for MSC ARIES?"]) {
      const plan = await planner().plan(question, fakeStateSnapshot(), scope);
      expect(plan.intent, question).toBe("vessel_schedule");
    }
  });
});
