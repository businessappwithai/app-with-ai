import { describe, expect, it } from "vitest";
import {
  emitWorkflowSection,
  extractWorkflowSections,
} from "../../../../../common/language/composer";
import { AUTO_FIXABLE_CODES, checkSource } from "../../../../../common/language/checker";
import { applyFixes } from "../../../../../common/language/fixer";

const MACHINE = [
  "stateDiagram-v2",
  "    [*] --> draft",
  "    draft --> to_be_reviewed : submit",
  "    to_be_reviewed --> approved : approve",
  "    approved --> [*]",
].join("\n");

describe("a workflow bound to a status", () => {
  it("writes status: on a saga and reads it back", () => {
    const text = emitWorkflowSection({
      name: "ContractReview",
      entity: "Contract",
      kind: "saga",
      trigger: "automatic",
      operation: "UPDATE",
      status: "to_be_reviewed",
      diagram: "flowchart TD\n    A([Start]) --> B([End])",
    });
    expect(text).toContain(
      "%%workflow ContractReview entity: Contract kind: saga operation: UPDATE status: to_be_reviewed"
    );
    const [back] = extractWorkflowSections(text);
    expect(back?.status).toBe("to_be_reviewed");
    expect(back?.operation).toBe("UPDATE");
  });

  it("spells the state the way the machine's events are spelled", () => {
    const [back] = extractWorkflowSections(
      "%%workflow X entity: Contract kind: hook status: To-Be-Reviewed\nflowchart TD\n  A --> B"
    );
    expect(back?.status).toBe("to_be_reviewed");
  });

  it("never writes status: on a state machine", () => {
    const text = emitWorkflowSection({
      name: "ContractLifecycle",
      entity: "Contract",
      kind: "state",
      status: "approved",
      diagram: MACHINE,
    });
    expect(text).not.toContain("status:");
  });
});

describe("the checker holds a status binding to the machine", () => {
  const model = (workflow: string) =>
    [
      "%%meta name: Contracts",
      "erDiagram",
      "    Contract {",
      "        string id PK",
      "        string status",
      "    }",
      "",
      "%%workflow ContractLifecycle entity: Contract kind: state",
      MACHINE,
      "",
      workflow,
      "flowchart TD",
      "    A([Start]) --> B([End])",
    ].join("\n");

  const codes = (workflow: string) => checkSource(model(workflow)).issues.map((d) => d.code);

  it("accepts a state the machine enters, started by an update", () => {
    const found = codes(
      "%%workflow Review entity: Contract kind: saga trigger: automatic operation: UPDATE status: to_be_reviewed"
    );
    expect(found).not.toContain("EML243");
    expect(found).not.toContain("EML244");
    expect(found).not.toContain("EML245");
  });

  it("refuses a state the machine does not draw (EML243)", () => {
    expect(
      codes("%%workflow Review entity: Contract kind: saga operation: UPDATE status: signed")
    ).toContain("EML243");
  });

  it("refuses a status on a saga a create starts (EML244)", () => {
    expect(codes("%%workflow Review entity: Contract kind: saga status: to_be_reviewed")).toContain(
      "EML244"
    );
  });

  it("warns for the first state, which no button enters (EML245)", () => {
    expect(
      codes("%%workflow Review entity: Contract kind: saga operation: UPDATE status: draft")
    ).toContain("EML245");
  });
});

describe("every state flow is defined, and every workflow hangs on a state", () => {
  const FLOW = `\n%%workflow ContractLifecycle entity: Contract kind: state\n${MACHINE}`;
  const model = (workflow: string, { flow = FLOW, columns = "string status" } = {}) =>
    `%%meta name: Contracts
erDiagram
    Contract {
        string id PK
        ${columns}
    }
${flow}

${workflow}
flowchart TD
    A([Start]) --> B([End])
`;
  const saga = "%%workflow Review entity: Contract kind: saga";
  const flowCodes = (source: string) =>
    checkSource(source)
      .issues.map((d) => d.code)
      .filter((code) => /^EML24[678]$/.test(code));

  it("asks for the flow of an entity that keeps a state (EML246)", () => {
    for (const column of ["status", "state", "stage"])
      expect(flowCodes(model("", { flow: "", columns: `string ${column}` }))).toEqual(["EML246"]);
    expect(flowCodes(model("", { flow: "", columns: "string title" }))).toEqual([]);
    expect(flowCodes(model(""))).toEqual([]);
  });

  it("asks which state a workflow belongs to (EML247)", () => {
    for (const loose of [
      `${saga} trigger: rule`,
      `${saga} trigger: automatic operation: UPDATE`,
      saga,
      "%%workflow Review entity: Contract kind: hook\n%%hook afterUpdate notify on Contract",
    ])
      expect(flowCodes(model(loose)), loose).toEqual(["EML247"]);
  });

  it("does not ask where the state is named, or no move starts the work", () => {
    for (const settled of [
      `${saga} trigger: automatic operation: UPDATE status: approved`,
      `${saga} trigger: automatic operation: CREATE`,
      `${saga} trigger: automatic operation: DELETE`,
      `%%trigger cron:0 6 * * * -> Review on Contract\n${saga} trigger: rule`,
      "%%workflow Review entity: Contract kind: hook\n%%hook beforeUpdate tidy on Contract",
    ])
      expect(flowCodes(model(settled)), settled).toEqual([]);
  });

  it("never asks it of an entity with no flow", () => {
    const bare = { flow: "", columns: "string title" };
    expect(flowCodes(model(`${saga} trigger: automatic operation: UPDATE`, bare))).toEqual([]);
  });

  it("warns, so a model with either is not finished", () => {
    const report = checkSource(model(`${saga} trigger: rule`));
    expect(report.issues.find((d) => d.code === "EML247")?.severity).toBe("warning");
    const open = checkSource(model("", { flow: "" })).issues.find((d) => d.code === "EML246");
    expect(open?.severity).toBe("warning");
  });

  it("accepts a status that is not a state once the model says why", () => {
    const said = (why: string, flow = "") =>
      flowCodes(model(`%%entity Contract stateless: ${why}`, { flow }));
    expect(said("a log row, written once")).toEqual([]);
    expect(said("no")).toEqual(["EML246"]);
    expect(said("a log row, written once", FLOW)).toEqual(["EML246"]);
  });

  it("does not ask it of a create rule, a hook about another column, or one a state also runs", () => {
    const rule = (event: string) =>
      `%%rule watch on Contract event: ${event}
flowchart TD
    X --> Y
    %%action go trigger-workflow when: id != "" workflow: Review message: Go

${saga} trigger: rule`;
    expect(flowCodes(model(rule("afterCreate")))).toEqual([]);
    expect(flowCodes(model(rule("beforeUpdate")))).toEqual(["EML247"]);
    const hook =
      "%%workflow Keep entity: Contract kind: hook\n%%hook afterUpdate recount on Contract";
    const bound =
      "%%workflow KeepWhenApproved entity: Contract kind: hook status: approved\n%%hook afterUpdate recount on Contract";
    const columns = "string status\n        integer amount";
    expect(flowCodes(model(`${hook}[field: amount]`, { columns }))).toEqual([]);
    expect(flowCodes(model(`${hook}[field: status]`))).toEqual(["EML247"]);
    expect(flowCodes(model(`${hook}\n\n${bound}`))).toEqual([]);
  });

  it("judges a bound section by its own hooks (EML244, EML204)", () => {
    const section = (state: string, type = "afterUpdate") =>
      `%%workflow Tell${state} entity: Contract kind: hook status: ${state}\n%%hook ${type} tell on Contract\n`;
    const found = (text: string) => checkSource(model(text)).issues.map((d) => d.code);
    const two = found(`${section("approved")}\n${section("to_be_reviewed")}`);
    expect(two).not.toContain("EML204");
    expect(two).not.toContain("EML244");
    expect(found(section("approved", "afterCreate"))).toContain("EML244");
  });

  it("refuses a %%guard in a saga that cannot be read (EML249)", () => {
    const guard = (line: string) =>
      checkSource(
        `${model(`${saga} trigger: automatic operation: UPDATE status: approved`)}    ${line}\n`
      ).issues.some((d) => d.code === "EML249" && d.severity === "error");
    for (const line of ['%%guard status eq "approved"', "%%guard id isNotEmpty"])
      expect(guard(line), line).toBe(false);
    for (const line of ["%%guard amount gt 5", "%%guard status is 5", "%%guard status eq approved"])
      expect(guard(line), line).toBe(true);
  });

  it("takes status: off a workflow whose entity has no states (EML248)", () => {
    const line = `${saga} trigger: automatic operation: UPDATE`;
    const bare = { flow: "", columns: "string title" };
    const source = model(`${line} status: approved`, bare);
    expect(flowCodes(source)).toEqual(["EML248"]);
    const issues = checkSource(source)
      .issues.filter((d) => d.code === "EML248")
      .map((d) => ({ ...d, autoFixable: AUTO_FIXABLE_CODES.has(d.code) }));
    expect(applyFixes(source, issues).newSource).toBe(model(line, bare));
  });

  it("asks for the flow rather than dropping the binding when there is a state column", () => {
    const source = model(`${saga} operation: UPDATE status: approved`, { flow: "" });
    expect(flowCodes(source)).toEqual(["EML246"]);
    expect(checkSource(source).issues.map((d) => d.code)).toContain("EML243");
  });
});
