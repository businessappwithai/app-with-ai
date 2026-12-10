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

**301 tests, 9,479 assertions, all passing** on the final regeneration (with every fix below in
the templates). Two runs in a row on one database took 57 s and 88 s. Nothing was left behind:
`cleanup.ts` removed 0 flows, 0 workflows and 0 rules. The generated backend (156 files) and frontend
(396 files) both pass `bun check`.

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

3. **The generator wrote no `start.sh` / `stop.sh`.** `full-stack.generator.ts` listed both, and
   neither template existed. They are now `templates/tanstack-start-nestjs/{start,stop}.sh.hbs`.
   - `start.sh` refuses to start if the app is already running or the ports answer, installs if
     needed, and migrates. It then starts the backend on :4001 and the frontend on :4000 in their own
     process groups, waits for `/api/me/health` and the front page, and writes `.app.pids`.
   - `stop.sh` stops those process groups (TERM, then KILL after 15 s). It reports anything else on
     the ports but does not kill it.
   - This run's application was started and stopped with them.
4. **The generated frontend did not type-check (14 errors).** Fixed in the templates:
   - **`pg` was not a dependency.** `lib/copilot-runtime.ts` imported it, so the AI settings in
     System Config were never read. Added `pg` and `@types/pg` to `frontend/package.json.hbs`.
   - **The State flows screen was deleted, but routes still linked to it.** Restored as
     `admin/state-flows/index.tsx`; `admin/state-flows/$id.tsx` redirects to the flow's editor.
   - **Field layouts:** the `WindowHelpButton` was missing its `entityLabel`, a link was untyped, and
     the page read a column that does not exist.
5. **Workflow editor bugs, found while fixing 4** (`admin/workflow-definitions/$id/edit.tsx`):
   - **Active / Inactive did nothing.** The toggle sent `PATCH` with `is_active`, and there is no
     `PATCH` route, so every toggle answered 404. It now sends `PUT` with `{ isActive }`.
   - **The record screens kept showing the old buttons after a flow changed.** Saving, toggling or
     deleting a state flow did not refresh the cached lifecycles. They are now invalidated, here and
     on the State flows list.
6. **A flow on a table with no status machine left records stranded.** Such a table runs on
   `doc_status`, and admins can draw a flow on it. Fixed in `workflow-definitions.service.ts`
   (`moveTo`, `removeFlow`):
   - **Switching the flow off, or deleting it, used to leave rows in the flow's states.** They now
     return to Final, where an accepted save on such a table puts them.
   - **Switching it on now moves Final rows to the flow's first state**, the state an accepted save
     reaches. Draft rows stay in Draft.
7. **The phase overwrote the state on such a flow.** The lifecycle column of such a flow *is*
   `doc_status`, so writing the phase into `doc_status` after a press put `active` where `OPEN`
   belonged. Fixed in four templates: `bus.service`, `entity-promotion.service`,
   `transition.service` and `workflow.service`. They write the phase only when the lifecycle column
   is not `doc_status`. Both 6 and 7 are held by the new edge test "a flow on a table with no status
   machine: on, off, on again, removed".
8. **Rules API mismatches, which earlier rounds had only noted:**
   - **`listRules` and suite 23 read the wrong shape.** `GET /rules` answers `{ items }`; the
     generated harness's `listRules` and suite 23 now read it.
   - **An edited rule's graph was not serialised.** `rules.service` `update()` now runs `serializeJdm`
     on an edited graph, as `create()` did.

## Findings not fixed

| # | Finding | Severity | Notes |
|---|---|---|---|
| 9 | The model's `escalateEmergency` rule (`transform … field: status value: TRIAGED`) moves an ENCOUNTER's status after the create commits. That is a status change made by neither a button nor a logged transition | Low / design | The suite gives its own encounters a non-emergency priority |
| 10 | A failing REST step leaves its run marked successful, with the error on the step | By design | Asserted as such (`rest-nonfatal`) |
| 11 | The frontend dev server (vinxi) can be OOM-killed on a 15 GB machine. `start.sh` then reports the failure and stops both servers. A retry started it | Environment | CLAUDE.md already notes the dev server's memory peak |
| 12 | During generation, `createdb: role "root" does not exist` is printed when the database already exists | Cosmetic | The database is used as given |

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
| `bun check` (root, 394 files) | clean (run directly; `bun run type-check` refuses Bun 1.4.5) |
| `cd tests/hospital-logic-e2e && bun check` (28 files, test files included) | clean |
| `bun --filter @appwithai/web test` | 1753 passed, 0 failed, 12 skipped. The 9 that failed at HEAD now pass: `declared-templates` (start/stop scripts), `record-lifecycle-templates` and `rule-editor-generated-app` (updated to the current `doc_status` design and the split rule / workflow / state-flow lists), and `yamltecture` / `example-models` (they need `bun run sync:common` first) |
| `build:wasm-runtime -- --check` | clean. `runtime-assets.generated.ts` was rebuilt (it is a verbatim copy) |
| The four bundle `--check`s | **not judgeable here.** They must be built on Bun 1.4.6 on linux-x64, and 1.4.6 is not published (Docker Hub rate-limited, no mirror tag). `appwithai-wasm.js` inlines the runtime assets, so it most likely needs rebuilding where CI builds |
