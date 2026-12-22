import { describe, expect, it } from "vitest";
import type { EvidencePack, ToolDescriptor } from "@lap/agent-domain";
import { fakeContextItem, fakeEvidence, fakeProposal, fakeSession } from "@lap/agent-domain/testing";
import { DEFAULT_POLICY_PACK, DefaultPolicyEngine } from "./DefaultPolicyEngine.js";

const lookupTool: ToolDescriptor = {
  id: "shipping.container.lookup",
  name: "Get container status",
  description: "",
  inputSchema: {},
  permissions: ["shipping:read"],
  version: "1",
  timeoutMs: 4000,
};

function engine(pack: Partial<typeof DEFAULT_POLICY_PACK> = {}, evidence?: EvidencePack) {
  const e = new DefaultPolicyEngine({
    pack: { ...DEFAULT_POLICY_PACK, ...pack },
    tools: [lookupTool],
  });
  if (evidence !== undefined) e.withEvidence(evidence);
  return e;
}

describe("tool gating (I-4)", () => {
  it("denies a tool the agent package does not declare", async () => {
    const decision = await engine({ allowedTools: ["shipping.booking.lookup"] }).validate(
      fakeProposal({ action: { name: "shipping.container.lookup", args: {} } }),
      fakeSession(),
    );
    expect(decision.allowed).toBe(false);
    expect(decision.rule).toBe("tool_not_allowed");
  });

  it("denies a declared tool whose permission was never granted", async () => {
    const decision = await engine({
      allowedTools: ["shipping.container.lookup"], grants: [],
    }).validate(
      fakeProposal({ action: { name: "shipping.container.lookup", args: {} } }),
      fakeSession(),
    );
    expect(decision.allowed).toBe(false);
    expect(decision.rule).toBe("missing_permission");
    expect(decision.saferResponse).toMatch(/permission/i);
  });

  it("allows a granted tool and passes the action through unchanged", async () => {
    const action = { name: "shipping.container.lookup", args: { containerNo: "MSCU1234567" } };
    const decision = await engine({
      allowedTools: ["shipping.container.lookup"], grants: ["shipping:read"],
    }).validate(fakeProposal({ action }), fakeSession());
    expect(decision.allowed).toBe(true);
    expect(decision.action).toEqual(action);
  });

  it("denies a tool that is not registered at all", async () => {
    const decision = await engine({ allowedTools: [], grants: ["shipping:read"] }).validate(
      fakeProposal({ action: { name: "shell.exec", args: { cmd: "rm -rf /" } } }),
      fakeSession(),
    );
    expect(decision.allowed).toBe(false);
  });
});

describe("grounding (I-6, Part II §136)", () => {
  const liveEvidence = fakeEvidence([
    fakeContextItem({
      kind: "live", authority: "live_service",
      provenance: {
        sourceType: "shipping", sourceId: "shipping-service",
        retrievedAt: "2026-08-12T08:00:00.000Z", freshness: "live",
      },
    }),
  ]);

  it("refuses an ungrounded business answer and offers a safe reply", async () => {
    const decision = await engine({}, fakeEvidence([])).validate(
      fakeProposal({
        intent: "container_status", answer: "It was discharged yesterday.", citations: [],
        confidence: 0.95,
      }),
      fakeSession(),
    );
    expect(decision.allowed).toBe(false);
    expect(decision.rule).toBe("requires_grounding");
    expect(decision.saferResponse).toMatch(/don't have verified information/i);
  });

  it("refuses a citation that points at evidence not in this turn's pack", async () => {
    const decision = await engine({}, liveEvidence).validate(
      fakeProposal({
        intent: "container_status", answer: "Discharged.",
        citations: ["E1:some-other-source"], confidence: 0.9,
      }),
      fakeSession(),
    );
    expect(decision.allowed).toBe(false);
  });

  it("allows a business answer cited to live evidence in the pack", async () => {
    const decision = await engine({}, liveEvidence).validate(
      fakeProposal({
        intent: "container_status", answer: "Discharged at Chennai.",
        citations: ["E1:shipping-service"], confidence: 0.9,
      }),
      fakeSession(),
    );
    expect(decision.allowed).toBe(true);
  });

  it("does not require grounding for a non-business intent", async () => {
    const decision = await engine({}, fakeEvidence([])).validate(
      fakeProposal({ intent: "smalltalk", answer: "Hello.", confidence: 0.9 }),
      fakeSession(),
    );
    expect(decision.allowed).toBe(true);
  });

  it("ignores knowledge below the evidence score floor", async () => {
    const weak = fakeEvidence([
      fakeContextItem({ kind: "knowledge", authority: "knowledge", score: 0.05 }),
    ]);
    const decision = await engine({ minEvidenceScore: 0.35 }, weak).validate(
      fakeProposal({
        intent: "container_status", answer: "Discharged.", citations: ["E1:document"],
        confidence: 0.9,
      }),
      fakeSession(),
    );
    expect(decision.allowed).toBe(false);
  });
});

describe("confidence and tenancy", () => {
  it("asks instead of answering below the confidence floor (Part II §135)", async () => {
    const decision = await engine({ minConfidence: 0.5 }).validate(
      fakeProposal({ intent: "smalltalk", answer: "maybe", confidence: 0.2 }),
      fakeSession(),
    );
    expect(decision.allowed).toBe(false);
    expect(decision.rule).toBe("min_confidence");
  });

  it("refuses a session without tenancy (I-7)", async () => {
    const decision = await engine().validate(
      fakeProposal({ answer: "hi", confidence: 0.9 }),
      fakeSession({ tenantId: "" }),
    );
    expect(decision.allowed).toBe(false);
    expect(decision.rule).toBe("tenancy");
  });

  it("always allows a clarification", async () => {
    const decision = await engine().validate(
      fakeProposal({ clarification: "Which container?", confidence: 0.1 }),
      fakeSession(),
    );
    expect(decision.allowed).toBe(true);
  });
});
