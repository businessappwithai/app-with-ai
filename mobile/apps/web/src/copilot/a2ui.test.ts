import { describe, expect, it } from "vitest";
import type { AgentResponse, ToolCallRecord } from "@lap/agent-domain";
import { fakeEvidence, fakeProvenance } from "@lap/agent-domain/testing";
import {
  BASIC_CATALOG_ID, display, newTarget, pressTarget, labelForAction, promptForAction, recordScreen, shownQuestion, surfaceForResponse, hasCards, type A2UIComponent,
} from "./a2ui.js";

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

describe("hasCards", () => {
  it("is true only where a card layout can be drawn, so other answers keep their wording", () => {
    expect(hasCards(response(call("appwithai.record.search", ADMISSIONS)))).toBe(true);
    expect(hasCards(response(call("appwithai.record.search", ADMISSIONS, false)))).toBe(false);
    expect(hasCards(response())).toBe(false);
    expect(hasCards(undefined)).toBe(false);
  });
});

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
      { name: "list_pending", context: { entity: "Admission" } },
      { name: "open_record", context: { entity: "Admission", id: "a-1", title: "ADM-0002" } },
      { name: "open_record", context: { entity: "Admission", id: "a-2", title: "ADM-0003" } },
    ]);
  });

  it("draws one record by its form sections, with Edit and the buttons this person may press", () => {
    const record = call("appwithai.record.get", {
      entity: "Admission", id: "a-1", title: "ADM-0002", status: "Authorized", version: 7, canEdit: true,
      fields: { "Admission Number": "ADM-0002", Patient: "Jane Doe", Reason: "Chest pain" },
      sections: [
        { title: "Identity and responsibility", fields: ["Admission Number", "Patient"] },
        { title: "Processing and outcome", fields: ["Reason"] },
      ],
    });
    const actions = call("appwithai.record.actions", { entity: "Admission", id: "a-1", actions: [{ event: "admit", label: "Admitted", to: "ADMITTED" }] });
    const cs = components(response(record, actions));
    expect(texts(cs)).toEqual([
      "Admission ADM-0002", "Authorized", "Identity and responsibility", "Admission Number", "ADM-0002",
      "Patient", "Jane Doe", "Processing and outcome", "Reason", "Chest pain",
      "Edit", "What you can do next", "Admitted",
    ]);
    // Edit opens a form (ADR-0017); a move carries the version it was drawn at and opens its
    // confirmation (ADR-0018).
    const buttons = cs.filter((c) => c.component === "Button");
    expect(buttons.map((b) => b["action"])).toEqual([
      { event: { name: "edit_record", context: { entity: "Admission", id: "a-1", title: "ADM-0002" } } },
      { event: { name: "press_action", context: { entity: "Admission", id: "a-1", title: "ADM-0002",
        version: 7, event: "admit", label: "Admitted", to: "ADMITTED" } } },
    ]);
  });

  it("draws no Edit on a record this person may not change", () => {
    const cs = components(response(call("appwithai.record.get", { entity: "Admission", id: "a-1", version: 7, fields: { Reason: "x" } })));
    expect(cs.filter((c) => c.component === "Button")).toEqual([]);
  });

  it("offers New under a list only where the application lets the person add one", () => {
    const events = (data: unknown) => components(response(call("appwithai.record.search", data)))
      .filter((c) => c.component === "Button").map((b) => (b["action"] as { event: { name: string } }).event.name);
    expect(events({ ...ADMISSIONS, canCreate: true })).toEqual(["list_pending", "open_record", "open_record", "new_record"]);
    expect(events(ADMISSIONS)).toEqual(["list_pending", "open_record", "open_record"]);
  });

  it("opens a report, chart or dashboard found by name, and nothing else", () => {
    const cs = components(response(call("reporting.search", { items: [
      { kind: "report", id: "r-1", name: "Open invoices" }, { kind: "query", id: "q-1", name: "A saved query" },
    ] })));
    expect(cs.filter((c) => c.component === "Button").map((b) => b["action"])).toEqual([
      { event: { name: "open_item", context: { kind: "report", id: "r-1", title: "Open invoices" } } },
    ]);
    expect(promptForAction({ name: "open_item", context: { kind: "report", id: "r-1" } })).toBe("Open report r-1");
    expect(promptForAction({ name: "open_item", context: { kind: "query", id: "q-1" } })).toBeUndefined();
  });

  it("draws a report's rows as cards and a chart's as a list, saying how many are left out", () => {
    const rows = Array.from({ length: 30 }, (_, i) => ({ invoice_no: `INV-${i}`, amount_due: i, days_overdue: null }));
    const report = texts(components(response(call("reporting.report.run", { name: "Overdue", rows, totalRows: 75 }))));
    expect(report.slice(0, 4)).toEqual(["Overdue · 75 rows", "INV-0", "Amount due", "0"]);
    expect(report).not.toContain("Days overdue"); // nothing to show for it
    expect(report.at(-1)).toBe("Showing 20 of 75.");
    const chart = texts(components(response(call("reporting.chart.data", { name: "By status", rows: [{ status: "ADMITTED", total: 4 }], totalRows: 1 }))));
    expect(chart).toEqual(["By status · 1 row", "Status", "Total", "ADMITTED", "4"]);
    expect(texts(components(response(call("reporting.report.run", { rows: [], totalRows: 0 })))))
      .toEqual(["Report · 0 rows", "It has no rows you can see."]);
  });

  it("lists what a dashboard holds, each opened on its own", () => {
    const cs = components(response(call("reporting.dashboard.get", { name: "Ward", widgets: [
      { type: "chart", title: "Beds", chartId: "ch-1" }, { type: "report", title: "Stays", reportId: "r-2" }] })));
    expect(cs.filter((c) => c.component === "Button").map((b) => (b["action"] as { event: { context: unknown } }).event.context))
      .toEqual([{ kind: "chart", id: "ch-1", title: "Beds" }, { kind: "report", id: "r-2", title: "Stays" }]);
  });

  it("lists the record types the person may read, each with Show and Pending", () => {
    const cs = components(response(call("appwithai.entities.list", {
      entities: [{ name: "Admission", description: "A stay" }, { name: "Bed", description: "" }],
    })));
    expect(texts(cs)).toEqual(["Record types you can see · 2", "Admission", "A stay", "Show", "Pending", "Bed", "Show", "Pending"]);
  });

  it("draws nothing for a refusal, or for an answer with no application data", () => {
    expect(surfaceForResponse(response(call("appwithai.record.search", ADMISSIONS, false)), "m")).toBeUndefined();
    expect(surfaceForResponse(response(call("shipping.container.lookup", { status: "DISCHARGED" })), "m")).toBeUndefined();
    expect(surfaceForResponse(response(), "m")).toBeUndefined();
  });

  it("says on each pending card who sent it, to whom, and the whole note, or that its status waits (ADR-0021)", () => {
    const note = `Please check ${"this ".repeat(50)}today`;
    const cs = components(response(call("appwithai.record.search", { entity: "Admission", total: 2, awaiting: true, canCreate: true, records: [
      { id: "a-1", title: "ADM-1", fields: {}, received: [{ from: "Ada", role: "Nurse", note, at: "2026-12-28T09:20:00.000Z" }] },
      { id: "a-2", title: "ADM-2", fields: {} },
    ] })));
    expect(texts(cs)).toEqual(["Pending Admission · 2 records", "All Admission",
      "ADM-1", "Sent to Nurse by Ada · 2026-12-28 09:20 UTC", note, "Open",
      "ADM-2", "Its status is waiting for you.", "Open"]);
    const none = components(response(call("appwithai.record.search", { entity: "Admission", total: 0, awaiting: true, records: [] })));
    expect(texts(none)).toEqual(["Pending Admission · 0 records", "All Admission", "No Admission is waiting for you."]);
  });

  it("offers Send only where the application takes one, and Mark as done only on what was sent here (ADR-0021)", () => {
    const record = { entity: "Admission", id: "a-1", title: "ADM-1", fields: {} };
    const labels = (d: Record<string, unknown>) => {
      const cs = components(response(call("appwithai.record.get", d)));
      return cs.filter((c) => c.component === "Button").map((b) => cs.find((c) => c.id === b["child"])?.["text"]);
    };
    expect(labels(record)).toEqual([]);
    expect(labels({ ...record, canSend: true })).toEqual(["Send"]);
    expect(labels({ ...record, received: [{ from: "Ada" }] })).toEqual(["Mark as done"]);
    expect(labels({ ...record, received: [] })).toEqual([]);
  });

  it("says plainly when no record matched", () => {
    const cs = components(response(call("appwithai.record.search", { entity: "Admission", total: 0, records: [] })));
    expect(texts(cs)).toEqual(["Admission · 0 records", "Pending", "No Admission records you can see match."]);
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
    expect(recordScreen(edit)).toEqual({ kind: "edit", target: { entity: "Admission", id: "a-1", title: "ADM-0002" } });
    expect(recordScreen({ name: "open_record", context: { entity: "Admission", id: "a-1" } })).toBeUndefined();
    expect(recordScreen({ name: "edit_record", context: { entity: "Admission" } })).toBeUndefined();
  });

  it("opens a screen for Send and Mark as done, and asks for the Pending list (ADR-0021)", () => {
    const context = { entity: "Admission", id: "a-1" };
    expect(recordScreen({ name: "send_record", context })).toEqual({ kind: "send", target: context });
    expect(recordScreen({ name: "finish_received", context })).toEqual({ kind: "done", target: context });
    expect(promptForAction({ name: "send_record", context })).toBeUndefined();
    expect(promptForAction({ name: "finish_received", context })).toBeUndefined();
    expect(promptForAction({ name: "list_pending", context: { entity: "Admission" } })).toBe("Show my pending Admission");
  });

  it("asks no question for New or an action button: the person finishes those on a screen (ADR-0018)", () => {
    const added = { name: "new_record", context: { entity: "Admission" } };
    const press = { name: "press_action", context: { entity: "Admission", id: "a-1", version: 7, event: "admit", label: "Admitted" } };
    expect([promptForAction(added), promptForAction(press)]).toEqual([undefined, undefined]);
    expect(newTarget(added)).toEqual({ entity: "Admission" });
    expect(pressTarget(press)).toEqual({ entity: "Admission", id: "a-1", version: 7, event: "admit", label: "Admitted" });
    const { version: _version, ...unversioned } = press.context;
    expect(pressTarget({ name: "press_action", context: unversioned })).toBeUndefined();
    expect(pressTarget(added)).toBeUndefined();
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

describe("what a pressed button shows", () => {
  const id = "fcde0ce3-73cd-4f81-92fd-6f7c00769c91";
  it("names the thing, never its id", () => {
    const title = "Change Orders by status";
    expect(labelForAction({ name: "open_item", context: { kind: "report", id, title } })).toBe(`Open report ${title}`);
    expect(shownQuestion(`Open report ${id}`, new Map([[`Open report ${id}`, `Open report ${title}`]]))).toBe(`Open report ${title}`);
  });
  it("drops an id it has no name for, and leaves typed words alone", () => {
    expect(shownQuestion(`Open report ${id}`, new Map())).toBe("Open report");
    expect(shownQuestion("Open report ward 3", new Map())).toBe("Open report ward 3");
  });
});
