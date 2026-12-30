/**
 * A machine can parse, start and end and still describe something no business does:
 * the values of an enum drawn one after another make a rejected claim the only way to
 * a paid one, and cancel an order that was delivered. These hold the checker to
 * reporting that (eml-syntax.txt §5.2.2), and to reporting nothing on a flow that
 * branches the way work does.
 */

import { describe, expect, it } from "vitest";
import { checkSource } from "../../../../../common/language/checker";
import { compareWithBase } from "../../../../../common/language/enhance";

const FLOW = /^EML4(29|31|32|40|41|42|43)$/;

function model(states: string[], moves: string[], saga?: string): string {
  return `%%meta name: Claims
%%enum ClaimStatus: ${states.join(", ")}
%%field Claim.status enum: ClaimStatus
erDiagram
    Claim {
        string id PK
        string reference
        string status
    }

%%workflow ClaimLifecycle entity: Claim kind: state
stateDiagram-v2
    ${moves.join("\n    ")}
${saga ?? ""}`;
}

const found = (source: string): string[] =>
  checkSource(source)
    .issues.map((issue) => issue.code)
    .filter((code) => FLOW.test(code))
    .sort();

const SOUND = model(
  ["draft", "submitted", "approved", "rejected", "paid", "cancelled"],
  [
    "[*] --> draft",
    "draft --> submitted : submit",
    "draft --> cancelled : cancel",
    "submitted --> approved : approve",
    "submitted --> rejected : reject",
    "rejected --> draft : revise",
    "approved --> paid : pay",
    "paid --> [*]",
    "cancelled --> [*]",
    "cancelled --> draft : reopen",
  ]
);

const CHAIN = model(
  ["draft", "approved", "rejected", "paid", "cancelled"],
  [
    "[*] --> draft",
    "draft --> approved : advance",
    "approved --> rejected : advance",
    "rejected --> paid : advance",
    "paid --> cancelled : advance",
    "cancelled --> [*]",
  ]
);

describe("a flow drawn as the business runs it", () => {
  it("is accepted with branches, rework and reopening", () => {
    expect(found(SOUND)).toEqual([]);
  });

  it("reports unnamed moves and success that needs a failure", () => {
    expect(found(CHAIN)).toEqual(["EML429", "EML442"]);
  });

  it("reports one failed outcome leading into another, and finished work cancelled", () => {
    const source = model(
      ["draft", "completed", "rejected", "withdrawn", "cancelled"],
      [
        "[*] --> draft",
        "draft --> completed : finish",
        "draft --> rejected : reject",
        "rejected --> withdrawn : withdraw",
        "completed --> cancelled : cancel",
        "withdrawn --> [*]",
        "cancelled --> [*]",
      ]
    );
    expect(found(source)).toEqual(["EML440", "EML441"]);
  });

  it("reports a resource that is used once and never comes back", () => {
    const source = model(
      ["available", "occupied", "retired"],
      [
        "[*] --> available",
        "available --> occupied : occupy",
        "occupied --> retired : retire",
        "retired --> [*]",
      ]
    );
    expect(found(source)).toEqual(["EML443"]);
  });

  it("reports a box that does nothing and a step the chart never reaches", () => {
    const saga = `
%%workflow ClaimPaid entity: Claim kind: saga trigger: automatic operation: UPDATE status: paid
flowchart TD
    A([Paid]) --> B[Tell the claimant]
    B --> C[Close the file]
    C --> Z([Done])
    D[Archive] --> D
%%step C Formula target: reference operation: set value: closed
%%step D Formula target: reference operation: set value: archived
`;
    const source = `${SOUND}${saga}`;
    expect(found(source)).toEqual(["EML431", "EML432"]);
  });

  it("follows a repeat drawn as a subgraph into the steps it repeats", () => {
    const saga = `
%%workflow ClaimPaid entity: Claim kind: saga trigger: automatic operation: UPDATE status: paid
flowchart TD
    A([Paid]) --> R
    subgraph R[Repeat while something is owed]
      B(Take one off)
      C[Write it back]
    end
    R --> Z([Done])
%%loop R while: amount gt 0 max: 5
%%step B Formula target: left source: amount operation: subtract operand: 1 in: R
%%step C UpdateEntity field: amount source: left in: R
`;
    expect(found(`${SOUND}${saga}`)).toEqual([]);
  });

  it("counts redrawing a faulty machine as a repair, and still says what it now locks", () => {
    const kept = compareWithBase(CHAIN, SOUND)
      .issues.filter((issue) => issue.code !== "EML704")
      .map((issue) => `${issue.code} ${issue.item}`);
    expect(kept).toEqual(["EML703 transition ClaimLifecycle paid --> [*]"]);
  });
});
