/**
 * ADR-0008 — the AG-UI adapter between CopilotKit and the on-device runtime.
 *
 * These drive the adapter the way CopilotKit does (`AbstractAgent.runAgent`, which applies the
 * emitted events to `messages`), against a fake turn — no browser, no PGlite, no model.
 */
import { describe, expect, it, vi } from "vitest";
import type { Message } from "@ag-ui/client";
import type { AgentResponse, ToolCallRecord } from "@lap/agent-domain";
import { AppError } from "@lap/agent-domain";
import { fakeContextItem, fakeEvidence, fakeProvenance } from "@lap/agent-domain/testing";
import { LocalRuntimeAgent, parseToolOutcome, type RunTurn } from "./LocalRuntimeAgent.js";

function lookup(overrides: Partial<ToolCallRecord> = {}): ToolCallRecord {
  return {
    tool: "shipping.container.lookup",
    args: { containerNo: "MSCU1234567" },
    result: { ok: true, data: { status: "DISCHARGED" }, provenance: fakeProvenance({ freshness: "live" }) },
    startedAt: "2026-08-12T08:00:00.000Z",
    durationMs: 42,
    ...overrides,
  };
}

function answer(overrides: Partial<AgentResponse> = {}): AgentResponse {
  return {
    text: "MSCU1234567 is currently DISCHARGED at Chennai Container Terminal.",
    evidence: fakeEvidence([fakeContextItem({ kind: "live" })]),
    toolCalls: [lookup()],
    disclosures: ["Live data from shipping-service."],
    ...overrides,
  };
}

function agentWith(runTurn: RunTurn): LocalRuntimeAgent {
  return new LocalRuntimeAgent({ agentId: "shipping-information", description: "", runTurn, chunkMs: 0 });
}

function ask(agent: LocalRuntimeAgent, text: string): void {
  agent.addMessage({ id: `u-${agent.messages.length}`, role: "user", content: text });
}

describe("LocalRuntimeAgent", () => {
  it("hands the newest user message to the runtime and streams its answer", async () => {
    const runTurn = vi.fn<RunTurn>().mockResolvedValue(answer({ toolCalls: [] }));
    const agent = agentWith(runTurn);
    ask(agent, "an earlier question");
    agent.addMessage({ id: "a-0", role: "assistant", content: "an earlier answer" });
    ask(agent, "Where is MSCU1234567?");

    await agent.runAgent();

    expect(runTurn).toHaveBeenCalledTimes(1);
    expect(runTurn).toHaveBeenCalledWith("Where is MSCU1234567?", "chat");
    const last = agent.messages.at(-1);
    expect(last).toMatchObject({ role: "assistant", content: answer().text });
  });

  it("takes the voice channel from forwarded props (Part II §52)", async () => {
    const runTurn = vi.fn<RunTurn>().mockResolvedValue(answer());
    const agent = agentWith(runTurn);
    ask(agent, "where is MSCU1234567");

    await agent.runAgent({ forwardedProps: { channel: "voice" } });

    expect(runTurn).toHaveBeenCalledWith("where is MSCU1234567", "voice");
  });

  it("replays executed tools as completed tool calls, before the answer (I-4)", async () => {
    const agent = agentWith(vi.fn<RunTurn>().mockResolvedValue(answer()));
    ask(agent, "Where is MSCU1234567?");

    await agent.runAgent();

    const [, calling, result, text] = agent.messages as Message[];
    expect(calling).toMatchObject({ role: "assistant" });
    const toolCall = calling?.role === "assistant" ? calling.toolCalls?.[0] : undefined;
    expect(toolCall?.function.name).toBe("shipping.container.lookup");
    expect(JSON.parse(toolCall?.function.arguments ?? "{}")).toEqual({ containerNo: "MSCU1234567" });

    // A result already present is what stops CopilotKit from trying to execute the tool itself.
    expect(result).toMatchObject({ role: "tool", toolCallId: toolCall?.id });
    expect(parseToolOutcome(result?.role === "tool" ? String(result.content) : undefined))
      .toEqual({ ok: true, durationMs: 42, freshness: "live" });
    expect(text).toMatchObject({ role: "assistant", content: answer().text });
  });

  it("draws an application answer as an A2UI surface after its text (ADR-0016)", async () => {
    const search = lookup({
      tool: "appwithai.record.search", args: { entity: "Admission" },
      result: { ok: true, provenance: fakeProvenance({ freshness: "live" }), data: {
        entity: "Admission", total: 1,
        records: [{ id: "a-1", title: "ADM-0002", status: "Authorized", fields: { Ward: "North" } }],
      } },
    });
    const agent = agentWith(vi.fn<RunTurn>().mockResolvedValue(answer({ toolCalls: [search], text: "Admission — 1 record: ADM-0002 (Authorized)." })));
    ask(agent, "show me admissions");
    await agent.runAgent();

    const activity = agent.messages.at(-1) as { role: string; activityType?: string; content?: Record<string, unknown> };
    expect(activity.role).toBe("activity");
    expect(activity.activityType).toBe("a2ui-surface");
    expect(JSON.stringify(activity.content?.["a2ui_operations"])).toContain("ADM-0002");
    expect(agent.messages.at(-2)).toMatchObject({ role: "assistant" });
  });

  it("draws no surface for an answer that is only text", async () => {
    const agent = agentWith(vi.fn<RunTurn>().mockResolvedValue(answer()));
    ask(agent, "Where is MSCU1234567?");
    await agent.runAgent();
    expect(agent.messages.some((m) => m.role === "activity")).toBe(false);
  });

  it("keeps the evidence behind each answer, keyed by its message (I-6)", async () => {
    const response = answer();
    const agent = agentWith(vi.fn<RunTurn>().mockResolvedValue(response));
    ask(agent, "Where is MSCU1234567?");

    await agent.runAgent();

    const id = agent.messages.at(-1)?.id ?? "";
    expect(agent.responseFor(id)).toBe(response);
    expect(agent.responseFor("u-0")).toBeUndefined();
  });

  it("answers a timeout with a retry prompt instead of failing the run (I-9)", async () => {
    const agent = agentWith(vi.fn<RunTurn>().mockRejectedValue(
      AppError.of("timeout", "model exceeded 8000ms", { invariant: "I-9" }),
    ));
    ask(agent, "Where is MSCU1234567?");

    await agent.runAgent();

    expect(agent.messages.at(-1)).toMatchObject({
      role: "assistant", content: "That took too long on this device. Try again?",
    });
    expect(agent.responseFor(agent.messages.at(-1)?.id ?? "")).toBeUndefined();
  });

  it("says nothing was saved when the turn fails for any other reason", async () => {
    const agent = agentWith(vi.fn<RunTurn>().mockRejectedValue(new Error("boom")));
    ask(agent, "Where is MSCU1234567?");

    await agent.runAgent();

    expect(agent.messages.at(-1)?.content).toMatch(/Nothing was saved/);
  });

  it("ends the run with an error, rather than hanging, when replaying it fails (I-9)", async () => {
    // A BigInt argument cannot be serialized as AG-UI tool-call args.
    const agent = agentWith(vi.fn<RunTurn>().mockResolvedValue(
      answer({ toolCalls: [lookup({ args: { containerNo: 1n } })] }),
    ));
    ask(agent, "Where is MSCU1234567?");

    await expect(agent.runAgent()).rejects.toThrow(/BigInt/);
  });

  it("does not call the runtime when there is no question", async () => {
    const runTurn = vi.fn<RunTurn>();
    const agent = agentWith(runTurn);
    agent.addMessage({ id: "g", role: "assistant", content: "Hello" });

    await agent.runAgent();

    expect(runTurn).not.toHaveBeenCalled();
  });

  it("carries provenance across when a transcript moves to another agent", async () => {
    const from = agentWith(vi.fn<RunTurn>().mockResolvedValue(answer()));
    ask(from, "Where is MSCU1234567?");
    await from.runAgent();

    const to = agentWith(vi.fn<RunTurn>());
    to.resetTranscript([...from.messages], from);

    const id = from.messages.at(-1)?.id ?? "";
    expect(to.messages).toHaveLength(from.messages.length);
    expect(to.responseFor(id)).toBe(from.responseFor(id));

    to.resetTranscript([]);
    expect(to.responseFor(id)).toBeUndefined();
  });
});

describe("parseToolOutcome", () => {
  it("rejects anything that is not an outcome rather than throwing in a render", () => {
    expect(parseToolOutcome(undefined)).toBeUndefined();
    expect(parseToolOutcome("")).toBeUndefined();
    expect(parseToolOutcome("not json")).toBeUndefined();
    expect(parseToolOutcome(JSON.stringify({ ok: "yes" }))).toBeUndefined();
    expect(parseToolOutcome(JSON.stringify({ ok: false, durationMs: 3, error: "down" })))
      .toEqual({ ok: false, durationMs: 3, error: "down" });
  });
});
