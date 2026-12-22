import { describe, expect, it } from "vitest";
import { AppError, type AgentDefinition } from "@lap/agent-domain";
import { TEST_AGENT, TEST_TENANT, TestRemoteAgentStore } from "@lap/agent-domain/testing";
import { suggestionsFor } from "./suggestions.js";

const SCOPE = { tenantId: TEST_TENANT, agentId: TEST_AGENT };
const GENERAL = ["What records can I see?"];
const definition = {
  suggestions: GENERAL,
  suggestedRecords: [
    { name: "Admission", plural: "admissions", moves: true },
    { name: "Lab Order", plural: "lab orders", moves: true },
    { name: "Invoice", plural: "invoices", moves: false },
  ],
} as unknown as AgentDefinition;

function sees(...names: string[]): TestRemoteAgentStore {
  const remote = new TestRemoteAgentStore();
  remote.live = { source: "appwithai-service", retrievedAt: "2026-12-22T10:00:00Z", authority: "live_service",
    data: { entities: names.map((name) => ({ name })) } };
  return remote;
}

describe("starter questions (ISSUE-004)", () => {
  it("names only record types this person may read, whatever case the application writes them in", async () => {
    expect(await suggestionsFor(definition, sees("LAB ORDER", "INVOICE", "ROOM"), SCOPE)).toEqual([
      "Which lab orders are waiting for me?", "Show me lab orders", "Show me invoices", ...GENERAL,
    ]);
  });

  it("offers nothing as waiting when what they read has no buttons", async () => {
    expect(await suggestionsFor(definition, sees("Invoice"), SCOPE)).toEqual(["Show me invoices", ...GENERAL]);
  });

  it("offers the general questions when the application cannot say", async () => {
    const remote = new TestRemoteAgentStore();
    remote.failWith = AppError.of("unavailable", "offline");
    expect(await suggestionsFor(definition, remote, SCOPE)).toEqual(GENERAL);
  });

  it("does not ask an application for an agent that has none", async () => {
    const remote = sees();
    expect(await suggestionsFor({ ...definition, suggestedRecords: [] } as AgentDefinition, remote, SCOPE)).toEqual(GENERAL);
    expect(remote.requests).toEqual([]);
  });
});
