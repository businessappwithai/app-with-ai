import { describe, expect, it } from "vitest";
import type { ConversationState } from "@lap/agent-domain";
import {
  TestContextManager, TestLLM, TestMemoryManager, TestPolicyEngine, TestToolRegistry,
  TestConversationRepository, fakeContextItem, fakeEvidence, fakeSession,
} from "@lap/agent-domain/testing";
import { nullLogger, FixedClock, SeededIdGen } from "@lap/shared-kernel";
import { DefaultAgentRuntime } from "./DefaultAgentRuntime.js";
import { DefaultConversationStateMachine } from "./ConversationStateMachine.js";

function build(overrides: {
  llm?: TestLLM; policy?: TestPolicyEngine; tools?: TestToolRegistry;
  context?: TestContextManager; memory?: TestMemoryManager;
} = {}) {
  const conversation = new TestConversationRepository();
  const tools = overrides.tools ?? new TestToolRegistry();
  const memory = overrides.memory ?? new TestMemoryManager();
  const runtime = new DefaultAgentRuntime(
    new DefaultConversationStateMachine("system"),
    overrides.context ?? new TestContextManager(),
    overrides.llm ?? new TestLLM(),
    overrides.policy ?? new TestPolicyEngine({ allowed: true }),
    tools,
    memory,
    {
      conversation,
      logger: nullLogger,
      clock: new FixedClock(new Date("2026-08-12T08:00:00Z")),
      ids: new SeededIdGen(),
      grants: ["shipping:read"],
    },
  );
  return { runtime, tools, memory, conversation };
}

describe("runtime honors policy before tools (I-4)", () => {
  it("does not execute a tool when policy denies", async () => {
    const { runtime, tools } = build({
      llm: new TestLLM({ action: { name: "shipping.container.lookup", args: {} } }),
      policy: new TestPolicyEngine({
        allowed: false, rule: "missing_permission",
        saferResponse: "I'm not permitted to look that up.",
      }),
    });

    const res = await runtime.process(fakeSession(), {
      text: "where is MSCU1234567", channel: "chat",
    });

    expect(tools.executed).toBe(0);                      // I-4 upheld
    expect(res.text).toMatch(/can.?t|unable|not permitted/i);
  });

  it("executes only the action the policy returned, not the one the model asked for", async () => {
    const { runtime, tools } = build({
      llm: new TestLLM({ action: { name: "shipping.booking.lookup", args: { bookingNo: "X" } } }),
      policy: new TestPolicyEngine({
        allowed: true, action: { name: "shipping.container.lookup", args: { containerNo: "C" } },
      }),
    });

    await runtime.process(fakeSession(), { text: "anything", channel: "chat" });

    expect(tools.executed).toBe(1);
    expect(tools.actions[0]?.name).toBe("shipping.container.lookup");
  });
});

describe("memory observes after the policy decision (Part II §15)", () => {
  it("records an observation for an allowed turn", async () => {
    const { runtime, memory } = build();
    await runtime.process(fakeSession(), { text: "hello", channel: "chat" });
    expect(memory.observations).toHaveLength(1);
  });

  it("does not observe a denied turn", async () => {
    const { runtime, memory } = build({
      policy: new TestPolicyEngine({ allowed: false, saferResponse: "no" }),
    });
    await runtime.process(fakeSession(), { text: "hello", channel: "chat" });
    expect(memory.observations).toHaveLength(0);
  });
});

describe("grounding and disclosure (I-6, Part II §128)", () => {
  it("says it has nothing verified rather than inventing an answer", async () => {
    const { runtime } = build({ llm: new TestLLM({ answer: undefined, citations: [] }) });
    const res = await runtime.process(fakeSession(), { text: "what is the ETA", channel: "chat" });
    expect(res.text).toMatch(/don't have verified information/i);
  });

  it("discloses when the answer came from a live service", async () => {
    const { runtime } = build({
      llm: new TestLLM({ action: { name: "shipping.container.lookup", args: {} } }),
    });
    const res = await runtime.process(fakeSession(), { text: "status", channel: "chat" });
    expect(res.disclosures.join(" ")).toMatch(/live data/i);
    expect(res.toolCalls).toHaveLength(1);
  });

  it("surfaces tool calls the context planner made, not only policy-approved ones", async () => {
    const plannedCall = {
      tool: "shipping.container.lookup",
      args: { containerNo: "MSCU1234567" },
      result: {
        ok: true,
        data: { containerNo: "MSCU1234567", status: "DISCHARGED" },
        provenance: {
          sourceType: "shipping", sourceId: "shipping-service",
          retrievedAt: "2026-08-12T08:00:00.000Z", freshness: "live" as const,
        },
      },
      startedAt: "2026-08-12T08:00:00.000Z",
      durationMs: 12,
    };
    const { runtime } = build({
      context: new TestContextManager({
        ...fakeEvidence([fakeContextItem({ kind: "live", authority: "live_service" })]),
        toolCalls: [plannedCall],
      }),
    });

    const res = await runtime.process(fakeSession(), { text: "status", channel: "chat" });
    expect(res.toolCalls).toHaveLength(1);
    expect(res.text).toContain("MSCU1234567");
    expect(res.text).toContain("DISCHARGED");
  });
});

describe("voice partials (Part II §56)", () => {
  it("never commits a partial transcript as a turn", async () => {
    const { runtime, conversation, memory } = build();
    const res = await runtime.process(fakeSession({ channel: "voice" }), {
      text: "where is MSCU12", channel: "voice", partial: true,
    });
    expect(res.text).toBe("");
    expect(conversation.turns).toHaveLength(0);
    expect(memory.observations).toHaveLength(0);
  });
});

describe("sessions (I-7, Part II §120)", () => {
  it("refuses a session without a tenant", async () => {
    const { runtime } = build();
    await expect(runtime.startSession({ tenantId: "", agentId: "a", channel: "chat" }))
      .rejects.toMatchObject({ kind: "unauthorized", invariant: "I-7" });
  });

  it("reuses an existing conversation instead of creating a second one", async () => {
    const { runtime, conversation } = build();
    const first = await runtime.startSession({
      tenantId: "t", agentId: "a", channel: "chat",
    });
    const second = await runtime.startSession({
      tenantId: "t", agentId: "a", channel: "voice", conversationId: first.conversationId,
    });
    expect(second.conversationId).toBe(first.conversationId);
    expect(conversation.conversations.size).toBe(1);
  });

  it("stamps the versions the turn ran under (I-11)", async () => {
    const { runtime } = build();
    const session = await runtime.startSession({ tenantId: "t", agentId: "a", channel: "chat" });
    expect(session.versions.runtimeVersion).toBe("1.0.0");
    expect(session.versions.modelVersion).toBe("test-llm");
  });
});

describe("conversation state machine (Part II §50)", () => {
  const machine = new DefaultConversationStateMachine();

  it("moves deterministically through the documented states", () => {
    expect(machine.next("START", "input")).toBe("GREETING");
    expect(machine.next("UNDERSTANDING_PURPOSE", "input")).toBe("RETRIEVING_CONTEXT");
    expect(machine.next("RETRIEVING_CONTEXT", "tool_required")).toBe("EXECUTING_TOOL");
    expect(machine.next("EXECUTING_TOOL", "answered")).toBe("ANSWERING");
    expect(machine.next("ANSWERING", "end")).toBe("ENDING");
    expect(machine.next("ENDING", "end")).toBe("ENDED");
  });

  it("rejects an illegal transition rather than guessing one", () => {
    expect(() => machine.next("ENDED", "input")).toThrowError(/illegal conversation transition/);
  });

  it("tracks state per conversation", () => {
    const a = fakeSession({ conversationId: "conv-a" });
    const b = fakeSession({ conversationId: "conv-b" });
    machine.transition(a, "ANSWERING" as ConversationState);
    expect(machine.current(a).state).toBe("ANSWERING");
    expect(machine.current(b).state).toBe("START");
  });
});
