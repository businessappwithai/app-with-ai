import { describe, expect, it } from "vitest";
import type { ToolCallRecord } from "@lap/agent-domain";
import { describeToolResult } from "./DefaultAgentRuntime.js";

const call = (data: unknown): ToolCallRecord => ({
  tool: "appwithai.record.search", args: {}, startedAt: "2026-12-03T08:00:00Z", durationMs: 1,
  result: { ok: true, data, provenance: { sourceType: "appwithai", retrievedAt: "2026-12-03T08:00:00Z" } },
});

describe("describeToolResult for AppWithAI answers (ADR-0014, I-6)", () => {
  it("renders a list of records from the data alone", () => {
    expect(describeToolResult(call({
      entity: "Fee Invoice", total: 1, records: [{ id: "inv-1", "Invoice No": "INV-1", Status: "Paid" }],
    }))).toBe("Fee Invoice — 1 record: id: inv-1, Invoice No: INV-1, Status: Paid.");
  });

  it("names each record by its display value and status (dictionary identifier)", () => {
    expect(describeToolResult(call({
      entity: "Admission", total: 2, records: [
        { id: "a1", title: "ADM-0002", status: "Authorized", fields: { "Admission Number": "ADM-0002" } },
        { id: "a2", title: "ADM-0003", fields: {} },
      ],
    }))).toBe("Admission — 2 records: ADM-0002 (Authorized); ADM-0003.");
    expect(describeToolResult(call({
      entity: "Admission", id: "a1", title: "ADM-0002", fields: { Status: "Authorized" },
    }))).toBe("Admission ADM-0002: Status: Authorized.");
  });

  it("calls entities record types, singular and plural", () => {
    expect(describeToolResult(call({ entities: [{ name: "Admission" }] })))
      .toBe("1 record type: Admission.");
    expect(describeToolResult(call({ entities: [{ name: "A" }, { name: "B" }] })))
      .toBe("2 record types: A; B.");
  });

  // Found by QA of the generated hospital phone app: "What records can I see?" answered
  // "name: ADMISSION, description: Operational Admission record used by …" ten times over, and a
  // record's next move read "1 action: label: Admitted, to: ADMITTED". An item is named, not dumped.
  it("names a listed item by its label or name, never as key: value pairs", () => {
    expect(describeToolResult(call({ entities: [
      { name: "ADMISSION", description: "Operational Admission record used by hospital staff." },
      { name: "BED", description: "Operational Bed record." },
    ] }))).toBe("2 record types: ADMISSION; BED.");
    expect(describeToolResult(call({ entity: "ADMISSION", actions: [{ label: "Admitted", to: "ADMITTED" }] })))
      .toBe("ADMISSION — 1 action: Admitted.");
  });

  it("says how many it is not showing", () => {
    const records = Array.from({ length: 12 }, (_, i) => ({ "Invoice No": `INV-${i}` }));
    expect(describeToolResult(call({ entity: "Fee Invoice", total: 40, records })))
      .toMatch(/^Fee Invoice — 40 records \(showing 10 of 40\): /);
  });

  it("says plainly when nothing matched", () => {
    expect(describeToolResult(call({ entity: "Fee Invoice", total: 0, records: [] })))
      .toBe("No Fee Invoice records found.");
  });

  it("renders one record's fields", () => {
    expect(describeToolResult(call({ entity: "Fee Invoice", id: "inv-1", fields: { Status: "Paid", Note: null } })))
      .toBe("Fee Invoice inv-1: Status: Paid.");
  });

  it("leaves a shipping answer as it was", () => {
    expect(describeToolResult(call({ containerNo: "MSCU1234567", status: "DISCHARGED" })))
      .toBe("MSCU1234567 is currently DISCHARGED.");
  });
});
