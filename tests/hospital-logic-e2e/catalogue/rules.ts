/**
 * The business rules the suite creates in the running hospital application — at least 100.
 *
 * Each scenario is data: which table, which kind of rule, which write it is
 * judged on. `suites/rules-*.test.ts` turn a kind into the rule the editor would
 * save and the writes that prove it acts. Adding a rule is adding an object.
 *
 * Kinds, by what the application does with the rule's answer:
 *
 * Each line: kind: rule; proved by.
 *
 * - prevent-create / -update / -delete / -all: collect table, `prevent` on the marker; the write
 *   refused (400, the rule's message), a write without the marker accepted
 * - collect-two: two refusing rows; both messages in one refusal
 * - first-hit-bare: the table editor's bare first-hit table on one field; the first matching row
 *   decides; a later row is never reached
 * - transform-create / -update: `transform` with `transformData`; the effect column rewritten after
 *   the write
 * - function-graph / expression-graph / switch-graph: a graph through that node; refusal on the
 *   marker, acceptance off it
 * - deactivated: prevent, then `isActive: false`; the same write accepted once it is off
 * - revised: prevent, then a new condition (version up); the old marker accepted, the new one
 *   refused
 * - press-refusal: prevent on UPDATE, on a status-machine table; the action button answers 422
 *   `RULE_REFUSED`, the status unmoved
 */

import { CRUD_HOSTS, PRESS_TABLES, entityOf } from "../setup/columns";

export type RuleKind =
  | "prevent-create"
  | "prevent-update"
  | "prevent-delete"
  | "prevent-all"
  | "collect-two"
  | "first-hit-bare"
  | "transform-create"
  | "transform-update"
  | "function-graph"
  | "expression-graph"
  | "switch-graph"
  | "deactivated"
  | "revised"
  | "press-refusal";

export interface RuleScenario {
  id: string;
  title: string;
  table: string;
  kind: RuleKind;
}

/** Kinds every create/update/delete host takes in turn. */
export const CRUD_RULE_KINDS: RuleKind[] = [
  "prevent-create",
  "prevent-update",
  "prevent-delete",
  "prevent-all",
  "collect-two",
  "first-hit-bare",
  "transform-create",
  "transform-update",
  "function-graph",
  "expression-graph",
  "switch-graph",
  "deactivated",
  "revised",
];

const PHRASE: Record<RuleKind, string> = {
  "prevent-create": "refuse a new record flagged for review",
  "prevent-update": "refuse a change that flags the record",
  "prevent-delete": "refuse deleting a flagged record",
  "prevent-all": "refuse any write of a flagged record",
  "collect-two": "report every reason a flagged record is refused",
  "first-hit-bare": "first matching row of the table editor decides",
  "transform-create": "stamp a note on a flagged new record",
  "transform-update": "stamp a note when a record is flagged",
  "function-graph": "a function decides the refusal",
  "expression-graph": "an expression decides the refusal",
  "switch-graph": "a switch routes flagged records to a refusal",
  deactivated: "a switched-off rule refuses nothing",
  revised: "a revised rule judges by its new condition",
  "press-refusal": "refuse the next status move of a flagged record",
};

/** Hand-named rules for the clinical and financial records the hospital runs on. */
const STORIES: Record<string, string> = {
  "bus_patient:prevent-create": "Patient: refuse registration while identity check is pending",
  "bus_prescription:press-refusal":
    "Prescription: block signing while an interaction is unresolved",
  "bus_admission:press-refusal": "Admission: block authorisation while the bed request is disputed",
  "bus_clinical_order:press-refusal": "Clinical order: block acceptance of an order under query",
  "bus_complaint:press-refusal": "Complaint: block acknowledgement of a complaint under legal hold",
  "bus_medication:prevent-update": "Medication: refuse editing a formulary entry under recall",
  "bus_doctor:prevent-delete": "Doctor: refuse removing a doctor with open cases",
  "bus_ward:transform-create": "Ward: stamp new wards for infection-control review",
  "bus_payer:switch-graph": "Payer: route payers on the watch list to refusal",
  "bus_facility:collect-two": "Facility: list every licensing gap at once",
};

const CRUD_RULE_COUNT = 91;

const crud: RuleScenario[] = Array.from({ length: CRUD_RULE_COUNT }, (_, i) => {
  const table = CRUD_HOSTS[i % CRUD_HOSTS.length]!;
  const kind = CRUD_RULE_KINDS[i % CRUD_RULE_KINDS.length]!;
  return {
    id: `r${String(i + 1).padStart(3, "0")}`,
    title: STORIES[`${table}:${kind}`] ?? `${entityOf(table).displayName}: ${PHRASE[kind]}`,
    table,
    kind,
  };
});

const press: RuleScenario[] = PRESS_TABLES.map((table, i) => ({
  id: `r${String(CRUD_RULE_COUNT + i + 1).padStart(3, "0")}`,
  title:
    STORIES[`${table}:press-refusal`] ??
    `${entityOf(table).displayName}: ${PHRASE["press-refusal"]}`,
  table,
  kind: "press-refusal" as const,
}));

export const RULE_SCENARIOS: RuleScenario[] = [...crud, ...press];

/** The scenarios of the given kinds — how each suite file takes its share. */
export const rulesOfKind = (...kinds: RuleKind[]): RuleScenario[] =>
  RULE_SCENARIOS.filter((s) => kinds.includes(s.kind));
