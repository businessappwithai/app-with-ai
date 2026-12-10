/**
 * The workflows the suite creates in the running hospital application — at least 100.
 *
 * Each is an automation as the Rules & workflows screen saves it: a Mermaid
 * flowchart with `%%step` lines (UpdateEntity, CreateEntity, DeleteEntity,
 * Formula, Decision, REST) and a `%%guard` on the scenario's marker, bound to a
 * write (CREATE / UPDATE / DELETE / ALL), to a status (`ENTER:<STATE>`), to a
 * button (`TRANSITION:<EVENT>`), or started only by a rule (`triggerType: rule`).
 *
 * Each line: kind: bound to; proved by.
 *
 * - create-set: CREATE; the effect column written by UpdateEntity
 * - update-guarded: UPDATE; runs for the marked update only; an unmarked update has no run
 * - all-writes: ALL; runs on the create and again on the update
 * - delete-run: DELETE; a successful DELETE run whose Formula published its value
 * - formula-chain: CREATE; set → multiply → add → subtract → divide, the result written
 * - formula-copy: UPDATE; copy of a record value carried to another column
 * - decision-inline: UPDATE; an inline decision table publishes a value, then written
 * - decision-rule: UPDATE; a Decision step reads a saved rule by name
 * - create-entity: UPDATE; CreateEntity inserts a sibling record carrying the value
 * - step-order: CREATE; two writes of one column: the later step's value wins
 * - rest-nonfatal: UPDATE; an unreachable web service is recorded, the steps after it still run
 * - enter-state: ENTER:<second state>; pressing into that state runs it (`ranWorkflows`) and its
 *   effect lands
 * - transition-event: TRANSITION:ADVANCE; the press of that button runs it
 * - enter-failure: ENTER:<second state>; 422 `WORKFLOW_FAILED`: typed values saved, status unmoved,
 *   error run; retried after it is switched off
 * - rule-started: triggerType rule; a `trigger-workflow` rule starts it for the marked record only
 */

import { CRUD_HOSTS, PRESS_TABLES, entityOf } from "../setup/columns";

export type WorkflowKind =
  | "create-set"
  | "update-guarded"
  | "all-writes"
  | "delete-run"
  | "formula-chain"
  | "formula-copy"
  | "decision-inline"
  | "decision-rule"
  | "create-entity"
  | "step-order"
  | "rest-nonfatal"
  | "enter-state"
  | "transition-event"
  | "enter-failure"
  | "rule-started";

export interface WorkflowScenario {
  id: string;
  title: string;
  table: string;
  kind: WorkflowKind;
}

export const WRITE_WORKFLOW_KINDS: WorkflowKind[] = [
  "create-set",
  "update-guarded",
  "all-writes",
  "delete-run",
  "formula-chain",
  "formula-copy",
  "decision-inline",
  "decision-rule",
  "create-entity",
  "step-order",
  "rest-nonfatal",
];

const PHRASE: Record<WorkflowKind, string> = {
  "create-set": "fill in the intake note on registration",
  "update-guarded": "record the review when a record is flagged",
  "all-writes": "keep the audit note current on every write",
  "delete-run": "log the removal of a record",
  "formula-chain": "compute a score on registration",
  "formula-copy": "carry the flag into the summary",
  "decision-inline": "grade the record from a lookup table",
  "decision-rule": "grade the record from a saved rule",
  "create-entity": "open a follow-up record",
  "step-order": "apply corrections in the order drawn",
  "rest-nonfatal": "notify an outside system, carrying on if it is down",
  "enter-state": "prepare the record as it reaches its next status",
  "transition-event": "stamp the record whenever it is advanced",
  "enter-failure": "refuse the move when its preparation fails, keeping the typed values",
  "rule-started": "start only when a rule says so",
};

const STORIES: Record<string, string> = {
  "bus_patient:create-set": "Patient intake: write the triage note on registration",
  "bus_admission:enter-state": "Admission authorised: prepare the bed request",
  "bus_admission:enter-failure":
    "Admission authorised: refuse when the bed request cannot be raised",
  "bus_prescription:transition-event": "Prescription advanced: stamp the pharmacist hand-off",
  "bus_complaint:enter-state": "Complaint acknowledged: assign the patient-relations note",
  "bus_ward:formula-chain": "Ward: compute the staffing score on opening",
  "bus_payer:decision-inline": "Payer: grade the contract tier",
  "bus_medication:rest-nonfatal": "Medication: notify the formulary service",
  "bus_doctor:create-entity": "Doctor: open the credential follow-up",
};

const title = (table: string, kind: WorkflowKind) =>
  STORIES[`${table}:${kind}`] ?? `${entityOf(table).displayName}: ${PHRASE[kind]}`;

const WRITE_COUNT = 55;
const RULE_STARTED_COUNT = 16;
let serial = 0;
const id = () => `w${String(++serial).padStart(3, "0")}`;

const writes: WorkflowScenario[] = Array.from({ length: WRITE_COUNT }, (_, i) => {
  const table = CRUD_HOSTS[i % CRUD_HOSTS.length]!;
  const kind = WRITE_WORKFLOW_KINDS[i % WRITE_WORKFLOW_KINDS.length]!;
  return { id: id(), title: title(table, kind), table, kind };
});

const STATUS_KINDS: WorkflowKind[] = ["enter-state", "transition-event", "enter-failure"];
const status: WorkflowScenario[] = PRESS_TABLES.flatMap((table) =>
  STATUS_KINDS.map((kind) => ({ id: id(), title: title(table, kind), table, kind }))
);

const ruleStarted: WorkflowScenario[] = Array.from({ length: RULE_STARTED_COUNT }, (_, i) => {
  // From the far end of the host list, so these land on other tables than the first writes.
  const table = CRUD_HOSTS[CRUD_HOSTS.length - 1 - (i % CRUD_HOSTS.length)]!;
  return { id: id(), title: title(table, "rule-started"), table, kind: "rule-started" as const };
});

export const WORKFLOW_SCENARIOS: WorkflowScenario[] = [...writes, ...status, ...ruleStarted];

export const workflowsOfKind = (...kinds: WorkflowKind[]): WorkflowScenario[] =>
  WORKFLOW_SCENARIOS.filter((s) => kinds.includes(s.kind));
