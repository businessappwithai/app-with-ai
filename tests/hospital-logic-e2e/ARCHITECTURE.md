# Architecture — hospital logic E2E

## What it is for

The hospital model (`common/language/examples/hospital-management-system.eml.mmd`) has 88
entities, 51 status machines and 30 `%%rbac` roles. It declares only a handful of rules and
workflows of its own. This suite asks a different question: **can an administrator of the
generated application build new logic in it, and does that logic then govern real records?**

It answers by building 106 rules, 116 workflows and 102 status flows through the application's
own API, the same endpoints Admin → Rules & workflows calls. Each is then judged by what it does
to records: a refusal, a rewritten field, a workflow run, a button that appears or does not.

The checklist is the repository's QA skill, `qa-lifecycle-workflows`, phase 5. Each scenario
belongs to one of its phases:

| Phase | What it checks | Where |
|---|---|---|
| 5a | A save promotes a record from Draft to its first state, and sets `doc_status` | `flow-runner.ts` (each walk starts from a new record) |
| 5b | Action buttons are exactly the drawn moves; an undrawn move gets 409; a Final record is locked | `flow-runner.ts`, `edge-status-flows` |
| 5c | The two-transaction press: 422, typed values kept, version up, status kept, failed run logged | `workflows-status` (`enter-failure`) |
| 5d | `ENTER:<state>` and `TRANSITION:<event>` bindings | `workflows-status` |
| 5e | `prevent`, `transform` and `trigger-workflow` rules, on writes and on presses | `rules-*`, `workflows-rule-started` |
| 5f | Moves granted per role, with 403 for a role not granted | `flow-runner.ts` (`exerciseGrant`) |

## Layout

```
run.ts                 preflight → bun test --parallel --concurrent → report.md / report.json
cleanup.ts             removes every hl- rule, workflow and flow (an interrupted run's)
setup/app.ts           imports the generated application's own tests/harness — the model's truth
setup/run.ts           the run token, names (hl-<token>-<id>) and markers
setup/columns.ts       which columns carry markers and effects; how the machine tables are shared out
setup/api.ts           one admin session; records, presses, rules, workflows, flows; the outcome log
setup/jdm.ts           GoRules graphs: collect / first-hit tables, expression, function, switch
setup/{rule,workflow,flow}-runner.ts   one function per scenario kind: build it, prove it, record it
catalogue/*.ts         the scenarios as data — adding one is adding an object
suites/*.test.ts       one test.concurrent per scenario (per table, for flows)
```

**Records come from the generated harness**, not from a second factory: `createWithParents` and
`buildValidRecord` fill in parents, enum values, unique pairs and per-run salt. They are
regenerated with the application, so the suite follows the model rather than a copy of it.

## Why it is safe to run in parallel

Four worker processes each run files, and up to eight tests at once inside each. They share one
application and one database. Five things keep them from seeing each other:

1. **Markers.** Every rule's condition and every workflow's `%%guard` is keyed on a value
   unique to the scenario (`hl-<token>-<id>-m`), written into a free text column of the record.
   A record without the marker is untouched. So 100 active rules and 100 workflows leave the
   seed alone, and leave each other alone. Each scenario also writes a *near miss*
   (`…-m-x`) and expects it to pass, so a rule that refused everything would fail.
2. **Machine tables are shared out, never shared.** A flow replaces a table's status machine
   for everyone. So:
   - 15 tables are pressed by rules and bound workflows, and never redrawn;
   - 2 are broken on purpose by `edge-status-flows`, one test at a time;
   - the other 34 belong to the status-flow shards, one test per table.
3. **A table's three flows run in sequence inside one test;** tables run side by side.
4. **Names and markers carry the run token,** so a second run on the same database collides
   with nothing.
5. **Every file cleans up after itself** (flows, then workflows, then rules) and asserts the
   model's own flow is back. `cleanup.ts` removes what an interrupted run left.

## Scenario kinds

- **Rules:** 13 kinds cycled over 17 non-machine hosts and the 15 press tables (91), plus a
  press refusal per press table (15). See the header of `catalogue/rules.ts`.
- **Workflows:** 11 kinds of write-started workflow (55), three status-bound ones per press
  table (45), and rule-started processes (16). See the header of `catalogue/workflows.ts`.
- **Status flows:** branch, fast-track and rework variants over each table's own states. They
  keep every state, so no record is stranded and deleting the flow always reverts cleanly.
  Ten branch flows carry per-role grants. See the header of `catalogue/status-flows.ts`.

## What it found

Running it found two defects in the generated application. Both were fixed in the template
and the application regenerated:

- **Any signed-in user could create, change or delete a workflow definition.** `/rules`
  writes were administrator-only and `/workflow-definitions` writes were not. Fixed with
  `@Roles('admin')` in `workflow-definitions.controller.ts`.
- **Status flows could silently revert under concurrent edits.** `LifecycleStore.reload()` ran
  concurrently. A reload started by another table's notification could read the table before a
  save committed and finish after it, putting the previous flow back. Reloads are now
  serialized.
- The other findings, not fixed, are in `docs/qa-reports/qa-report-hospital-logic-e2e-2026-12-10.md`.
