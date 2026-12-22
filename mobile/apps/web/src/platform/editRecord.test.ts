import { describe, expect, it } from "vitest";
import { AppError } from "@lap/agent-domain";
import { TEST_AGENT, TEST_TENANT, TestRemoteAgentStore } from "@lap/agent-domain/testing";
import { changedValues, loadEditForm, saveEdit, spokenValue, takesSpeech, type EditForm } from "./editRecord.js";

/** ADR-0017: the phone's edit form, through the RemoteAgentStore port's fake. */

const SCOPE = { tenantId: TEST_TENANT, agentId: TEST_AGENT };
const live = (data: Record<string, unknown>) => ({
  source: "appwithai-service", retrievedAt: "2026-12-03T10:00:00Z", authority: "live_service" as const, data,
});

const FORM: EditForm = {
  entity: "Patient", id: "p-1", title: "Mary Johnson", version: 3, fixed: [],
  fields: [
    { label: "Full Name", kind: "text", value: "Mary Johnson", required: true },
    { label: "Address", kind: "long-text", value: "12 Harbour Road" },
    { label: "Weight", kind: "number", value: "64" },
    { label: "Deceased", kind: "yesno", value: false },
    { label: "Blood Group", kind: "choice", value: "A_POSITIVE",
      options: [{ value: "A_POSITIVE", label: "A POSITIVE" }, { value: "O_NEGATIVE", label: "O NEGATIVE" }] },
  ],
};

describe("loading the edit form", () => {
  it("asks the application for this record's form, on the read path", async () => {
    const remote = new TestRemoteAgentStore();
    remote.live = live({ ...FORM, fields: [...FORM.fields, { label: "Odd", kind: "colour", value: 1 }] });
    const result = await loadEditForm(remote, SCOPE, { entity: "Patient", id: "p-1" });
    expect(remote.requests[0]).toMatchObject({ service: "appwithai", operation: "edit_form", arguments: { entity: "Patient", id: "p-1" } });
    expect(remote.updates).toEqual([]);
    // A field of a kind this app does not know is not drawn rather than guessed at.
    expect(result.ok && result.value.fields.map((f) => f.label)).toEqual(["Full Name", "Address", "Weight", "Deceased", "Blood Group"]);
  });

  it("passes on the application's refusal", async () => {
    const remote = new TestRemoteAgentStore();
    remote.failWith = AppError.of("not_found", "Patient: nothing you can see");
    const result = await loadEditForm(remote, SCOPE, { entity: "Patient", id: "p-1" });
    expect(!result.ok && result.error.message).toBe("Patient: nothing you can see");
  });
});

describe("saving", () => {
  it("sends only what changed, with the version the form was read at, on the save path", async () => {
    const remote = new TestRemoteAgentStore();
    remote.live = live({ version: 4, title: "Mary J. Johnson" });
    const changes = changedValues(FORM, {
      "Full Name": "Mary J. Johnson", Address: " 12 Harbour Road ", Weight: "64", Deceased: false,
    });
    expect(changes).toEqual({ "Full Name": "Mary J. Johnson" });
    const saved = await saveEdit(remote, SCOPE, FORM, changes);
    expect(remote.requests).toEqual([]);
    expect(remote.updates[0]).toMatchObject({ operation: "update_record",
      arguments: { entity: "Patient", id: "p-1", version: 3, changes: { "Full Name": "Mary J. Johnson" } } });
    expect(saved.ok && saved.value).toEqual({ version: 4, title: "Mary J. Johnson" });
  });

  it("sends nothing when nothing changed", async () => {
    const remote = new TestRemoteAgentStore();
    const saved = await saveEdit(remote, SCOPE, FORM, changedValues(FORM, { "Full Name": "Mary Johnson" }));
    expect(!saved.ok && saved.error.kind).toBe("validation");
    expect(remote.updates).toEqual([]);
  });

  it("keeps the application's conflict as the answer", async () => {
    const remote = new TestRemoteAgentStore();
    remote.failWith = AppError.of("conflict", "Someone else saved this record after you opened it.");
    const saved = await saveEdit(remote, SCOPE, FORM, { Address: "1 Quay" });
    expect(!saved.ok && saved.error.kind).toBe("conflict");
  });
});

describe("speaking into a field", () => {
  const field = (label: string) => FORM.fields.find((f) => f.label === label)!;

  it("puts the words into a text field, and adds them to a long one", () => {
    expect(spokenValue(field("Full Name"), "Mary Johnson", "Mary Jane Johnson")).toBe("Mary Jane Johnson");
    expect(spokenValue(field("Address"), "12 Harbour Road", "flat 3")).toBe("12 Harbour Road flat 3");
  });

  it("chooses an option by its spoken label, and leaves the choice alone otherwise", () => {
    expect(spokenValue(field("Blood Group"), "A_POSITIVE", "o negative")).toBe("O_NEGATIVE");
    expect(spokenValue(field("Blood Group"), "A_POSITIVE", "purple")).toBe("A_POSITIVE");
  });

  it("keeps the number a person says", () => {
    expect(spokenValue(field("Weight"), "64", "about 1,250.5 kilos")).toBe("1250.5");
    expect(spokenValue(field("Weight"), "64", "heavy")).toBe("64");
  });

  it("offers speech on words, numbers and choices, not on dates or yes/no", () => {
    expect(FORM.fields.filter(takesSpeech).map((f) => f.label)).toEqual(["Full Name", "Address", "Weight", "Blood Group"]);
  });
});
