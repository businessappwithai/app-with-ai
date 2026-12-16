/**
 * EML426 / EML427 judge a state machine against the enum its entity's lifecycle
 * column is bound to — not against whichever enum shares the most values.
 *
 * The hospital model has `LeaveRequestStatus` and `PurchaseRequisitionStatus`, the
 * second a superset of the first (it adds ORDERED). `LEAVE_REQUEST.status` is bound
 * to the first, yet the checker picked the enum by overlap, found a tie, kept the
 * one declared first and reported "Enum PurchaseRequisitionStatus has values
 * [ORDERED] not present as states in workflow LeaveRequestLifecycle" — a note
 * about an enum the leave request never uses. Three of hospital's notes were this.
 */

import { describe, expect, it } from "vitest";
import { checkSource } from "../../../../../common/language/checker";

const source = (binding: string) => `%%meta name: Leave
%%enum PurchaseRequisitionStatus: DRAFT, SUBMITTED, APPROVED, REJECTED, ORDERED, CANCELLED
%%enum LeaveRequestStatus: DRAFT, SUBMITTED, APPROVED, REJECTED, CANCELLED
erDiagram
    LeaveRequest {
        string id PK
        string reason
        string status
    }
${binding}
%%workflow LeaveRequestLifecycle entity: LeaveRequest kind: state
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> SUBMITTED : submit
    SUBMITTED --> APPROVED : approve
    SUBMITTED --> REJECTED : reject
    DRAFT --> CANCELLED : cancel
    APPROVED --> [*]
    REJECTED --> [*]
    CANCELLED --> [*]
`;

const codes = (src: string, code: string) =>
  checkSource(src).issues.filter((issue) => issue.code === code);

describe("a state machine is judged against its entity's bound enum", () => {
  it("does not report an enum the entity is not bound to", () => {
    const notes = codes(source("%%field LeaveRequest.status enum: LeaveRequestStatus"), "EML427");
    expect(notes).toEqual([]);
  });

  it("still reports a value of the bound enum that the machine never reaches", () => {
    const notes = codes(
      source("%%field LeaveRequest.status enum: PurchaseRequisitionStatus"),
      "EML427"
    );
    expect(notes.map((n) => n.message)).toEqual([
      'Enum "PurchaseRequisitionStatus" has values [ORDERED] not present as states in workflow "LeaveRequestLifecycle".',
    ]);
  });

  it("reports a state the bound enum lacks, even when another enum has it", () => {
    const src = source("%%field LeaveRequest.status enum: LeaveRequestStatus").replace(
      "APPROVED --> [*]",
      "APPROVED --> ORDERED : order\n    ORDERED --> [*]"
    );
    const missing = codes(src, "EML426").map((n) => n.message);
    expect(missing).toEqual([
      'State workflow "LeaveRequestLifecycle": states [ORDERED] are not in enum "LeaveRequestStatus".',
    ]);
  });

  it("falls back to best overlap when nothing is bound", () => {
    // Unbound, EML146 already warns; the machine is matched by overlap as before.
    const notes = codes(source(""), "EML427");
    expect(notes).toHaveLength(1);
  });
});
