# QA report — hospital management: new rules, workflows and status flows, end to end

**Date:** 2026-12-10
**Model:** `common/language/examples/hospital-management-system.eml.mmd` (88 entities, 51 status machines, 30 roles)
**Application:** generated locally (NestJS + TanStack on PostgreSQL 16 with pgvector), `--records-per-entity 25`
**Suite:** `tests/hospital-logic-e2e/` (`bun run test:e2e:hospital-logic`). The design is in its `ARCHITECTURE.md`
**Runner:** Bun 1.4.5, `bun test --parallel=4 --concurrent --max-concurrency=8`

## Result

| | Created through the API and exercised on records |
|---|---|
| Business rules | 106 (14 kinds: prevent on each operation, collect and first-hit tables, transform, expression / function / switch graphs, deactivated, revised, refusing a button press) |
| Workflows | 116 (write-started with every step type, `ENTER:<state>`, `TRANSITION:<event>`, the failing press, rule-started) |
| Status flows | 102 (branch, fast-track, rework on 34 tables; 10 with per-role grants) |
| Tables touched | 65 |

**300 tests, 9,465 assertions, all passing**. The suite was run three times in a row on one database
(51 s, 104 s, 51 s), and nothing was left behind (`cleanup.ts`: 0 / 0 / 0).

Against the `qa-lifecycle-workflows` checklist:

| Phase | Result |
|---|---|
| 5a Promotion on create | pass: every status-flow walk starts from a new record in the flow's first state |
| 5b Action buttons, undrawn 409, Final 409 | pass: 102 flows, plus edge cases (428 / 400 / 409 `VERSION_CONFLICT`, two presses of one version, 403 `STATE_FIELD_SYSTEM_MANAGED`) |
| 5c Two-transaction press | pass: 15 failing bindings. Each gave 422 `WORKFLOW_FAILED` with phase `workflow`, the typed value saved, version + 1, the status unmoved, a failed run logged, and the reason in `doc_status_message`. Each press went through once the workflow was switched off |
| 5d `ENTER:<state>` / `TRANSITION:<event>` | pass: 30 bindings ran on the marked press and not on an unmarked one |
| 5e prevent / transform / trigger-workflow | pass |
| 5f RBAC on moves | pass after the first fix below |

## Defects found and fixed (template first, then regenerated)

1. **Any signed-in user could create, change or delete a workflow definition.** A nurse's
   `POST /api/workflow-definitions` answered 201. `/rules` writes are administrator-only;
   `/workflow-definitions` had no `@Roles`. Workflows run with the system's authority, so this was
   a privilege escalation. Fixed in
   `templates/tanstack-start-nestjs/backend/src/modules/workflow-definitions/workflow-definitions.controller.ts`
   (`@Roles('admin')` on create, update, delete and grants). Held by
   `edge-workflows`: "only an administrator may create, change or delete a workflow".
2. **A status flow just saved could be silently replaced by the previous one.**
   `LifecycleStore.reload()` ran concurrently. A reload started by another table's
   `pg_notify('lifecycle_changed')` could read `sys_workflow_definitions` before a save committed,
   finish after the save's own reload, and apply the older set last. In parallel runs this showed
   up as a new flow whose events were not the ones drawn. Fixed in `lifecycle-store.service.ts`:
   reloads now queue one after another.

## Findings not fixed

| # | Finding | Severity | Notes |
|---|---|---|---|
| 3 | **The generator writes no `start.sh` / `stop.sh`.** `full-stack.generator.ts:414-415` lists `start.sh.hbs` and `stop.sh.hbs`, and neither template exists. Only `docker-start.sh` is written. CLAUDE.md makes these scripts the mandatory way to run an application | High (process) | The backend was started with `THROTTLE_LIMIT=1000000 bun run src/main.ts` |
| 4 | The generated frontend does not type-check: 14 errors in 4 files (`lib/copilot-runtime.ts`, `admin/fieldlayouts/index.tsx`, `admin/fieldlayouts/window/$windowId/tab/$tabId.tsx`, `admin/workflow-definitions/new.tsx`) | Medium | The generator reports it as a warning and carries on |
| 5 | Drawing a flow on a table with no status column rewrites its `draft`/`final` rows to the flow's first state. Deleting the flow does not put them back: the rows stay in `draft` | Medium | Seen on `bus_department` (76 rows, restored by hand). The suite no longer does this |
| 6 | The model's `escalateEmergency` rule (`transform … field: status value: TRIAGED`) moves an ENCOUNTER's status after the create commits. That is a status change made by neither a button nor a logged transition | Low / design | The suite gives its own encounters a non-emergency priority |
| 7 | A failing REST step leaves its run marked successful, with the error on the step | By design | Asserted as such (`rest-nonfatal`) |
| 8 | Unverified, from reading the generated harness: suite 23 and `harness listRules` read `data.rules`, but `GET /rules` answers `{ items }`. Also, `rules.service` `update()` does not `serializeJdm` | Unknown | Not exercised here |

## Toolchain notes

- **Bun 1.4.6 does not exist yet.** The GitHub release answers 404, and npm's newest is 1.4.5. The
  suite ran on 1.4.5, which is the first Bun with `bun test --parallel`. The runner prints the
  version it used. `scripts/require-bun.ts` refuses 1.4.5, so `bun check` was run directly: the root
  config is clean, and so is the suite's own config, which includes the `*.test.ts` files.
- In `bun test`, the `[test] timeout` key in `bunfig.toml` was not honoured, so the runner passes
  `--timeout`. Under `--concurrent`, `describe.serial` still let two tests start together, so
  `edge-status-flows` chains its tests itself.

## Repository checks before commit

| Check | Result |
|---|---|
| `bun check` (root, 394 files) and `bun check -p tsconfig.language.json` | clean (run directly; `bun run type-check` refuses Bun 1.4.5) |
| `cd tests/hospital-logic-e2e && bun check` (28 files, test files included) | clean |
| `bun --filter @appwithai/web test` | 1730 passed, 9 failed. **The same 9 fail at HEAD without this change**: `declared-templates` (finding 3), `record-lifecycle-templates` (2), `rule-editor-generated-app` (3), `yamltecture` integration (3), plus a load error in `example-models` |
| `build:wasm-runtime -- --check` | `runtime-assets.generated.ts` out of date, **already at HEAD** (it inlines `templates/wasm/**`, which this change does not touch) |
| The four bundle `--check`s | not judgeable on Bun 1.4.5 (CI builds on 1.4.6). None of them inlines the two templates changed here |
