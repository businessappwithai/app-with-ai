import { describe, expect, it } from "vitest";
import type { AgentResponse, ToolCallRecord } from "@lap/agent-domain";
import { fakeEvidence, fakeProvenance } from "@lap/agent-domain/testing";
import { BASIC_CATALOG_ID, display, editTarget, promptForAction, surfaceForResponse, type A2UIComponent } from "./a2ui.js";

/** ADR-0016: an AppWithAI answer drawn as an A2UI v0.9 surface, from the tool data alone. */

function call(tool: string, data: unknown, ok = true): ToolCallRecord {
  return {
    tool, args: {}, startedAt: "2026-12-03T10:00:00Z", durationMs: 5,
    result: { ok, data, provenance: fakeProvenance({ freshness: "live" }) },
  };
}

function response(...toolCalls: ToolCallRecord[]): AgentResponse {
  return { text: "", evidence: fakeEvidence([]), toolCalls, disclosures: [] };
}

function components(r: AgentResponse): A2UIComponent[] {
  const ops = surfaceForResponse(r, "m1") ?? [];
  const update = ops.find((o) => "updateComponents" in o);
  return update !== undefined && "updateComponents" in update ? update.updateComponents.components : [];
}

const texts = (cs: A2UIComponent[]) => cs.filter((c) => c.component === "Text").map((c) => c["text"]);

const ADMISSIONS = {
  entity: "Admission", total: 12,
  records: [
    { id: "a-1", title: "ADM-0002", status: "Authorized",
      fields: { "Admission Number": "ADM-0002", Patient: "Jane Doe", Status: "Authorized",
        "Admitted At": "2026-12-03T13:02:15.995Z", Ward: "North", Notes: "fourth field" } },
    { id: "a-2", title: "ADM-0003", fields: {} },
  ],
};

describe("surfaceForResponse", () => {
  it("opens a v0.9 surface on the basic catalog, rooted at \"root\", one per answer", () => {
    const ops = surfaceForResponse(response(call("appwithai.record.search", ADMISSIONS)), "m1") ?? [];
    expect(ops[0]).toEqual({ version: "v0.9", createSurface: { surfaceId: "answer-m1", catalogId: BASIC_CATALOG_ID } });
    const cs = components(response(call("appwithai.record.search", ADMISSIONS)));
    expect(cs.filter((c) => c.id === "root")).toHaveLength(1);
    // Every child it names exists: a dangling id would leave the renderer waiting forever.
    const ids = new Set(cs.map((c) => c.id));
    for (const c of cs) {
      for (const ref of [c["child"], ...(Array.isArray(c["children"]) ? c["children"] : [])]) {
        if (ref !== undefined) expect(ids.has(ref as string)).toBe(true);
      }
    }
  });

  it("draws each record as a card: display value, status, first fields in dictionary order, Open", () => {
    const cs = components(response(call("appwithai.record.search", ADMISSIONS)));
    const t = texts(cs);
    expect(t).toEqual(expect.arrayContaining([
      "Admission · 12 records", "ADM-0002", "Authorized", "Patient", "Jane Doe", "Admitted At",
      "2026-12-03 13:02 UTC", "Ward", "North", "Showing 2 of 12.",
    ]));
    // The title and the status are not repeated as fields, and a card shows three fields at most.
    expect(t.filter((x) => x === "ADM-0002")).toHaveLength(1);
    expect(t).not.toContain("fourth field");
    const open = cs.filter((c) => c.component === "Button");
    expect(open.map((b) => (b["action"] as { event: unknown }).event)).toEqual([
      { name: "open_record", context: { entity: "Admission", id: "a-1", title: "ADM-0002" } },
      { name: "open_record", context: { entity: "Admission", id: "a-2", title: "ADM-0003" } },
    ]);
  });

  it("draws one record by its form sections, and lists — never presses — what the person may do", () => {
    const record = call("appwithai.record.get", {
      entity: "Admission", id: "a-1", title: "ADM-0002", status: "Authorized",
      fields: { "Admission Number": "ADM-0002", Patient: "Jane Doe", Reason: "Chest pain" },
      sections: [
        { title: "Identity and responsibility", fields: ["Admission Number", "Patient"] },
        { title: "Processing and outcome", fields: ["Reason"] },
      ],
    });
    const actions = call("appwithai.record.actions", { entity: "Admission", id: "a-1", actions: [{ label: "Admit" }] });
    const cs = components(response(record, actions));
    expect(texts(cs)).toEqual([
      "Admission ADM-0002", "Authorized", "Identity and responsibility", "Admission Number", "ADM-0002",
      "Patient", "Jane Doe", "Processing and outcome", "Reason", "Chest pain",
      "Edit", "What you can do next", "• Admit", "Press it in the application.",
    ]);
    // ADR-0017: the one button is Edit, which opens a form the person fills in and saves. The
    // lifecycle moves stay listed, never pressed (ADR-0014 D1).
    const buttons = cs.filter((c) => c.component === "Button");
    expect(buttons.map((b) => b["action"])).toEqual([
      { event: { name: "edit_record", context: { entity: "Admission", id: "a-1", title: "ADM-0002" } } },
    ]);
  });

  it("lists the record types the person may read, each with Show", () => {
    const cs = components(response(call("appwithai.entities.list", {
      entities: [{ name: "Admission", description: "A stay" }, { name: "Bed", description: "" }],
    })));
    expect(texts(cs)).toEqual(["Record types you can see · 2", "Admission", "A stay", "Show", "Bed", "Show"]);
  });

  it("draws nothing for a refusal, or for an answer with no application data", () => {
    expect(surfaceForResponse(response(call("appwithai.record.search", ADMISSIONS, false)), "m")).toBeUndefined();
    expect(surfaceForResponse(response(call("shipping.container.lookup", { status: "DISCHARGED" })), "m")).toBeUndefined();
    expect(surfaceForResponse(response(), "m")).toBeUndefined();
  });

  it("says plainly when no record matched", () => {
    const cs = components(response(call("appwithai.record.search", { entity: "Admission", total: 0, records: [] })));
    expect(texts(cs)).toEqual(["Admission · 0 records", "No Admission records you can see match."]);
  });
});

describe("promptForAction", () => {
  it("asks the next question in words a person could type", () => {
    expect(promptForAction({ name: "list_records", context: { entity: "Admission" } })).toBe("Show me Admission");
    expect(promptForAction({ name: "open_record", context: { entity: "Admission", id: "a-1" } })).toBe("Open Admission a-1");
    expect(promptForAction({ name: "open_record", context: { entity: "Admission" } })).toBeUndefined();
    expect(promptForAction({ name: "delete_everything", context: { entity: "Admission" } })).toBeUndefined();
  });

  it("asks no question for Edit: that opens the edit form (ADR-0017)", () => {
    const edit = { name: "edit_record", context: { entity: "Admission", id: "a-1", title: "ADM-0002" } };
    expect(promptForAction(edit)).toBeUndefined();
    expect(editTarget(edit)).toEqual({ entity: "Admission", id: "a-1", title: "ADM-0002" });
    expect(editTarget({ name: "open_record", context: { entity: "Admission", id: "a-1" } })).toBeUndefined();
    expect(editTarget({ name: "edit_record", context: { entity: "Admission" } })).toBeUndefined();
  });
});

describe("display", () => {
  it("shows a date-time in minutes and UTC, a bare date as a date, and yes/no in words", () => {
    expect(display("2026-12-03T16:07:42.587Z")).toBe("2026-12-03 16:07 UTC");
    expect(display("2026-12-08T00:00:00.000Z")).toBe("2026-12-08");
    expect(display(true)).toBe("Yes");
    expect(display("ADMITTED")).toBe("ADMITTED");
  });
});
