import { describe, expect, it } from "vitest";
import type { StructuredGenerationRequest } from "@lap/agent-domain";
import {
  TestLLM, TestNativeModelBridge, fakeContextItem, fakeEvidence, fakeStateSnapshot,
} from "@lap/agent-domain/testing";
import { extractJsonObject, parseProposal } from "./proposal.js";
import {
  HALLUCINATION_POLICY, evidenceId, renderContext, renderProposalPrompt, renderSystemPrompt,
} from "./prompt.js";
import { FallbackModel, LlamaCppModel, RemoteModel } from "./adapters.js";
import { HeuristicModel, classifyIntent, extractEntities } from "./HeuristicModel.js";

const cfg = {
  llmModel: "qwen3-0.6b", llmTemperature: 0.2, llmMaxOutputTokens: 128, llmTimeoutMs: 200,
};

const request = (overrides: Partial<StructuredGenerationRequest> = {}): StructuredGenerationRequest => ({
  evidence: fakeEvidence(),
  state: fakeStateSnapshot(),
  input: "Where is MSCU1234567?",
  tools: [{ name: "shipping.container.lookup", description: "container status", schema: {} }],
  ...overrides,
});

describe("proposal decoding (I-4)", () => {
  it("accepts a bare JSON object", () => {
    const proposal = parseProposal('{"intent":"container_status","entities":{},"citations":[],"confidence":0.8}');
    expect(proposal.intent).toBe("container_status");
  });

  it("accepts a fenced block with prose around it, as small models emit", () => {
    const raw = 'Sure!\n```json\n{"intent":"procedure","entities":{},"citations":["E1:sop"],"confidence":0.7}\n```\nHope that helps.';
    expect(parseProposal(raw).citations).toEqual(["E1:sop"]);
  });

  it("handles braces inside strings", () => {
    const raw = '{"intent":"x","entities":{"note":"a } brace"},"citations":[],"confidence":0.5}';
    expect(extractJsonObject(raw)).toBe(raw);
  });

  it("rejects output with no JSON rather than guessing an answer", () => {
    expect(() => parseProposal("I think it was discharged."))
      .toThrowError(/did not return a JSON proposal/);
  });

  it("rejects malformed JSON", () => {
    expect(() => parseProposal('{"intent": }')).toThrowError(/malformed JSON/);
  });

  it("normalizes missing fields and clamps confidence", () => {
    const proposal = parseProposal('{"confidence": 5}');
    expect(proposal.intent).toBe("unknown");
    expect(proposal.confidence).toBe(1);
    expect(proposal.citations).toEqual([]);
  });

  it("drops an action with no name instead of inventing one", () => {
    expect(parseProposal('{"action":{"args":{}},"confidence":0.5}').action).toBeUndefined();
  });
});

describe("prompt rendering (Part II §42, §136)", () => {
  it("puts the hallucination policy in the system prompt, verbatim", () => {
    expect(renderSystemPrompt(request())).toContain("Never invent current business data");
    expect(HALLUCINATION_POLICY).toContain("If evidence is insufficient, say so");
  });

  it("states the output contract so the model returns a proposal, not prose (I-4)", () => {
    const prompt = renderProposalPrompt(request());
    expect(prompt).toContain("OUTPUT CONTRACT");
    expect(prompt).toContain("citations");
  });

  it("orders sections by authority so live data is read first (I-5)", () => {
    const pack = fakeEvidence([
      fakeContextItem({ kind: "memory", authority: "memory", content: "org: ABC" }),
      fakeContextItem({ kind: "live", authority: "live_service", content: "status=DISCHARGED" }),
    ]);
    const rendered = renderContext(pack);
    expect(rendered.indexOf("LIVE DATA")).toBeLessThan(rendered.indexOf("MEMORY"));
  });

  it("labels every item so a citation can be verified later (I-6)", () => {
    const item = fakeContextItem({ provenance: { sourceType: "document", sourceId: "doc-1",
      retrievedAt: "2026-08-12T00:00:00.000Z" } });
    expect(evidenceId(item, 0)).toBe("E1:doc-1");
    expect(renderContext(fakeEvidence([item]))).toContain("[E1:doc-1]");
  });

  it("lists the tools the model may request", () => {
    expect(renderProposalPrompt(request())).toContain("shipping.container.lookup");
  });
});

describe("HeuristicModel (ADR-0002)", () => {
  const model = new HeuristicModel();

  it("proposes a tool call when live data is needed and none is present", async () => {
    const proposal = await model.generateStructured(request({
      evidence: { ...fakeEvidence(), plan: { intent: "container_status",
        entities: { containerNo: "MSCU1234567" } } },
    }));
    expect(proposal.action?.name).toBe("shipping.container.lookup");
    expect(proposal.answer).toBeUndefined();
  });

  it("drafts only from evidence already in the pack, with citations (I-6)", async () => {
    const live = fakeContextItem({
      kind: "live", authority: "live_service", content: "status=DISCHARGED at Chennai",
      provenance: { sourceType: "shipping", sourceId: "shipping-service",
        retrievedAt: "2026-08-12T00:00:00.000Z", freshness: "live" },
    });
    const proposal = await model.generateStructured(request({ evidence: fakeEvidence([live]) }));
    expect(proposal.answer).toContain("DISCHARGED");
    expect(proposal.citations[0]).toContain("shipping-service");
  });

  it("answers a how-to from one section, and of a long list only what was asked about (ISSUE-005)", async () => {
    const page = (section: string, content: string) => fakeContextItem({
      kind: "knowledge", authority: "knowledge", content, score: 0.8,
      provenance: { sourceType: "guide", sourceId: section, title: "Admission", section, retrievedAt: "2026-12-22T00:00:00.000Z" },
    });
    const evidence = fakeEvidence([
      page("Buttons", "Open the record and press a button.\n\n- Authorized (authorize)\n- Admitted (admit)\n- Discharged (discharge)\n- Cancelled (cancel)"),
      page("Reports", "- Report: admissions by discharge date"),
    ]);
    const ask = async (input: string) =>
      (await model.generateStructured(request({ input, evidence, tools: [] }))).answer;
    expect(await ask("How do I discharge an admission?"))
      .toBe("Open the record and press a button.\n\n- Discharged (discharge)");
    // Naming none of the items asks about all of them.
    expect(await ask("What can I press on it?")).toContain("- Cancelled (cancel)");
  });

  it("asks rather than answers when there is no evidence and no tool", async () => {
    const proposal = await model.generateStructured(request({ tools: [] }));
    expect(proposal.answer).toBeUndefined();
    expect(proposal.clarification).toBeDefined();
  });

  it("asks an application's agent in the application's terms, never about containers (ADR-0014)", async () => {
    const tool = { name: "appwithai.record.search", description: "Search records", schema: {} };
    for (const intent of ["unknown", "procedure"]) {
      const proposal = await model.generateStructured(request({
        tools: [tool], evidence: { ...fakeEvidence([]), plan: { intent, entities: {} } },
      }));
      expect(proposal.clarification).toContain("what records can I see?");
      expect(proposal.clarification).not.toMatch(/container|booking|vessel/);
    }
  });

  it("never emits text that is not in the pack", async () => {
    const proposal = await model.generateStructured(request({ evidence: fakeEvidence([]) }));
    expect(proposal.answer).toBeUndefined();
  });

  it("classifies the documented intents (Part II §130)", () => {
    expect(classifyIntent("Where is MSCU1234567?")).toBe("container_status");
    expect(classifyIntent("What is the vessel ETA?")).toBe("vessel_schedule");
    expect(classifyIntent("How do I request a cutoff extension?")).toBe("procedure");
    expect(classifyIntent("Hello there")).toBe("smalltalk");
  });

  it("extracts identifiers", () => {
    expect(extractEntities("check MSCU1234567 please")["containerNo"]).toBe("MSCU1234567");
    expect(extractEntities("booking BKG12345")["bookingNo"]).toBe("BKG12345");
  });
});

describe("FallbackModel (I-9)", () => {
  it("uses the secondary when the primary is unavailable", async () => {
    const primary = new LlamaCppModel(cfg, new TestNativeModelBridge("{}", false));
    let fellBack = false;
    const model = new FallbackModel(primary, new TestLLM({ intent: "fallback" }), () => {
      fellBack = true;
    });
    const proposal = await model.generateStructured(request());
    expect(proposal.intent).toBe("fallback");
    expect(fellBack).toBe(true);
  });

  it("uses the secondary when the primary times out", async () => {
    const hanging = new LlamaCppModel({ ...cfg, llmTimeoutMs: 30 }, {
      id: "hang",
      available: () => true,
      generate: () => new Promise(() => {}),
    });
    const model = new FallbackModel(hanging, new TestLLM({ intent: "fallback" }));
    await expect(model.generateStructured(request())).resolves.toMatchObject({ intent: "fallback" });
  });

  it("falls back when the primary returns unparseable output", async () => {
    const babbling = new LlamaCppModel(cfg, new TestNativeModelBridge("not json at all"));
    const model = new FallbackModel(babbling, new TestLLM({ intent: "fallback" }));
    await expect(model.generateStructured(request())).resolves.toMatchObject({ intent: "fallback" });
  });

  it("passes the primary's result through when it works", async () => {
    const working = new LlamaCppModel(cfg, new TestNativeModelBridge(
      '{"intent":"native","entities":{},"citations":[],"confidence":0.9}',
    ));
    const model = new FallbackModel(working, new TestLLM({ intent: "fallback" }));
    await expect(model.generateStructured(request())).resolves.toMatchObject({ intent: "native" });
  });
});

describe("RemoteModel", () => {
  it("raises a typed error when the server rejects the call (I-9)", async () => {
    const model = new RemoteModel(cfg, {
      baseUrl: "http://localhost:9999",
      fetchImpl: async () => new Response("nope", { status: 503 }),
    });
    await expect(model.generate({ prompt: "hi" })).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("reads the completion from either response shape", async () => {
    const model = new RemoteModel(cfg, {
      baseUrl: "http://localhost:9999",
      fetchImpl: async () => new Response(
        JSON.stringify({ choices: [{ message: { content: "hello" } }] }),
        { headers: { "content-type": "application/json" } },
      ),
    });
    await expect(model.generate({ prompt: "hi" })).resolves.toMatchObject({ text: "hello" });
  });
});
