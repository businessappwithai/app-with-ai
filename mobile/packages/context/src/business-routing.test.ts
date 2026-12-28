import { describe, expect, it } from "vitest";
import type { PlanScope } from "@lap/agent-domain";
import { fakeStateSnapshot } from "@lap/agent-domain/testing";
import { DefaultContextPlanner } from "./ContextPlanner.js";

const scope: PlanScope = {
  tenantId: "11111111-1111-7111-8111-111111111111",
  agentId: "22222222-2222-7222-8222-222222222222",
  conversationId: "33333333-3333-7333-8333-333333333333",
  subjectType: "user",
  subjectId: "sub-ada",
  channel: "chat",
  offline: false,
};

const BUSINESS = [
  "appwithai.entities.list", "appwithai.dictionary.describe", "appwithai.record.search",
  "appwithai.record.get", "appwithai.record.actions", "reporting.search",
  "reporting.report.run", "reporting.chart.data", "reporting.dashboard.get",
];
const business = new DefaultContextPlanner({ availableTools: BUSINESS });
const shipping = new DefaultContextPlanner({
  availableTools: ["shipping.container.lookup", "shipping.booking.lookup", "shipping.vessel.schedule"],
});
const plan = (input: string, p = business, state = fakeStateSnapshot()) => p.plan(input, state, scope);

describe("AppWithAI routing (ADR-0014)", () => {
  it.each([
    ["Find fee invoices for ACME", { entity: "fee invoices", search: "ACME" }],
    ["show me accounts named \"Northwind\"", { entity: "accounts", search: "Northwind" }],
    ["Which invoices are waiting for me?", { entity: "invoices", awaiting: true }],
    ["list contracts", { entity: "contracts" }],
    // ADR-0021: the Pending button's own words, and the ways a person says it.
    ["Show my pending Fee Invoice", { entity: "Fee Invoice", awaiting: true }],
    ["my pending admissions", { entity: "admissions", awaiting: true }],
    ["Which admissions are pending for me?", { entity: "admissions", awaiting: true }],
    // The word alone may be a status: it stays with the type, for the connector to read.
    ["show me pending admissions", { entity: "pending admissions" }],
  ])("%s → a record search", async (input, args) => {
    const p = await plan(input);
    expect(p.intent).toBe("record_search");
    expect(p.serviceCalls).toEqual([expect.objectContaining({
      service: "appwithai.record.search", arguments: args,
    })]);
    expect(p.knowledgeQuery).toBeUndefined();
  });

  it.each(["What is pending for me?", "what's waiting for me", "Show my pending items", "my pending list"])(
    "%s → the record types, each with its Pending list (ADR-0021)", async (input) => {
      const p = await plan(input);
      expect(p.serviceCalls).toEqual([expect.objectContaining({ service: "appwithai.entities.list" })]);
    });

  // Found by QA of the generated hospital phone app: "Find patient Mary Johnson" was not
  // understood, and "Show admissions that are AUTHORIZED" reached the connector whole, which reads
  // it (the connector alone knows the person's record types and their states).
  it.each([
    ["Find patient Mary Johnson", { entity: "patient Mary Johnson" }],
    ["search for beds in WARD 3", { entity: "beds in WARD 3" }],
    ["look up patient PAT-0003", { entity: "patient PAT-0003" }],
    ["Show admissions that are AUTHORIZED", { entity: "admissions that are AUTHORIZED" }],
  ])("%s → the whole phrase, for the connector to read", async (input, args) => {
    const p = await plan(input);
    expect(p.intent).toBe("record_search");
    expect(p.serviceCalls).toEqual([expect.objectContaining({ service: "appwithai.record.search", arguments: args })]);
  });

  it.each([
    ["Tell me about admission ADM-0002", { entity: "admission", search: "ADM-0002" }],
    ["open the fee invoice INV-001", { entity: "fee invoice", search: "INV-001" }],
  ])("%s → a search for that display value (ADR-0016)", async (input, args) => {
    const p = await plan(input);
    expect(p.intent).toBe("record_search");
    expect(p.serviceCalls).toEqual([expect.objectContaining({ service: "appwithai.record.search", arguments: args })]);
  });

  it("opens one record by its id, with the buttons the person may press (ADR-0016)", async () => {
    const id = "21ae791b-471f-446b-a8a4-0e903ad2ee23";
    const p = await plan(`Open Admission ${id}`);
    expect(p.intent).toBe("record_open");
    expect(p.serviceCalls.map((c) => [c.service, c.arguments])).toEqual([
      ["appwithai.record.get", { entity: "Admission", id }],
      ["appwithai.record.actions", { entity: "Admission", id }],
    ]);
  });

  it("keeps \"show me open admissions\" a list: an identifier holds a digit", async () => {
    const p = await plan("show me open admissions");
    expect(p.intent).toBe("record_search");
    expect(p.serviceCalls[0]?.arguments).toEqual({ entity: "open admissions" });
  });

  it("asks the dictionary what a record type holds", async () => {
    const p = await plan("What fields does a fee invoice have?");
    expect(p.serviceCalls[0]).toMatchObject({
      service: "appwithai.dictionary.describe", arguments: { entity: "fee invoice" },
    });
  });

  it("lists the record types the person can see", async () => {
    const p = await plan("What records can I see?");
    expect(p.serviceCalls[0]?.service).toBe("appwithai.entities.list");
  });

  it("finds reports by the words in the question", async () => {
    const p = await plan("Is there a report on overdue invoices?");
    expect(p.serviceCalls[0]).toMatchObject({
      service: "reporting.search", arguments: { kind: "report", query: "overdue invoices" },
    });
  });

  it.each([
    ["report", "reporting.report.run", "reportId"],
    ["chart", "reporting.chart.data", "chartId"],
    ["dashboard", "reporting.dashboard.get", "dashboardId"],
  ])("opens a %s by its id (ADR-0018)", async (kind, tool, argument) => {
    const id = "21ae791b-471f-446b-a8a4-0e903ad2ee23";
    const p = await plan(`Open ${kind} ${id}`);
    expect(p.intent).toBe("report_open");
    expect(p.serviceCalls).toEqual([expect.objectContaining({ service: tool, arguments: { [argument]: id } })]);
    expect((await plan(`Open ${kind} ward 3`)).intent).toBe("report_lookup"); // by name, it is searched for
  });

  it.each([
    ["Find charts about admissions", { kind: "chart", query: "admissions" }],
    ["Find dashboards", { kind: "dashboard" }],
    ["Which reports can I see?", { kind: "report" }],
  ])("lists the kind that was named: %s", async (input, args) => {
    expect((await plan(input)).serviceCalls).toEqual([
      expect.objectContaining({ service: "reporting.search", arguments: args }),
    ]);
  });

  it("still sends a how-to question to cited knowledge, not to the application", async () => {
    const p = await plan("How do I approve an invoice?");
    expect(p.intent).toBe("procedure");
    expect(p.serviceCalls).toHaveLength(0);
  });

  it("does not carry one question's search text into the next", async () => {
    const first = await plan("Find invoices for ACME");
    const state = fakeStateSnapshot({ task: { intent: first.intent, entities: first.entities, status: "in_progress" } });
    const second = await plan("list invoices", business, state);
    expect(second.serviceCalls[0]?.arguments).toEqual({ entity: "invoices" });
  });

  it("leaves an agent without these tools routing exactly as before", async () => {
    const p = await plan("Find invoices for ACME", shipping);
    expect(p.serviceCalls).toHaveLength(0);
    expect(p.intent).not.toBe("record_search");
    const unconfigured = await plan("list contracts", new DefaultContextPlanner({}));
    expect(unconfigured.serviceCalls).toHaveLength(0);
  });
});
