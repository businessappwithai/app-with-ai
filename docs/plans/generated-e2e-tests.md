# Generated end-to-end tests: complete, on `bun test` only, run against the whole application

## Context

Every generated application should carry end-to-end tests written from the same `.mmd` as the application. They must
cover create, read, update and delete of every entity, every rule, every workflow and every status flow. They run on
`bun test` only, locally and in Docker. With the test flag set, the generator starts the **full application** and tests it.

A large suite already exists (`packages/generator/src/generators/tests/bun-e2e.generator.ts`, templates in
`templates/tanstack-start-nestjs/tests/`: about 40 shared suites plus a CRUD and a rules file per entity).
This plan extends it. It does not start again. What is missing:

| Gap found in the code | Where |
|---|---|
| Suites are written on `node:test` with a hand-made `expect`, not `bun:test` | `tests/harness/testing.ts` |
| Browser specs run on Playwright | `tests/ui/*`, `Dockerfile.ui` |
| A case that cannot run often does `if (...) return;` and shows as **passed** (about 250 places) | most suites, 20 in `crud-entity` alone |
| Nothing proves that every item of the model was tested; gaps are only printed | suites 35, 36 |
| CRUD updates one text column, not every column the model lets a person change | `crud-entity.test.ts.hbs` |
| No tests for `%%trigger` (cron, webhook) or `%%field display/readonly/mandatory` logic; rule actions judged on delete are skipped | the first never reaches the test generator |
| All flows are in one file and all workflows in another, so a failure does not name its entity | suites 35, 36 |
| `%%hook` runs cannot be checked in Docker, because the log is unreadable there | suite 36 |
| `--run-tests` starts **only the backend** | `runE2ETests` in `cli/generate.ts`, `harness/server.ts` |
| `--no-tests` can leave the tests out | `cli/generate.ts` |

## Architecture

```
model.eml.mmd ─ parseModel ─┬─ application (backend, frontend, reporting, chat, phone)
                            └─ BunE2ETestGenerator
                                 ├ harness/model.ts      the model as data (exists)
                                 ├ harness/coverage.ts   the checklist: one id per thing the model declares (new)
                                 ├ suites/*              shared, and per entity
                                 └ ui/*                  the browser, through Bun.WebView
generate --run-tests ─▶ ./start.sh --test ─▶ start every product ─▶ bun test, suite by suite
                                                                 ─▶ 99-coverage ─▶ stop ─▶ exit code
```

Expected results come from the **model**, never from the running application's dictionary (the rule the suite already
follows). `run.ts` stays as the thing that orders suites; each suite is one `bun test <file>` process.

## Implementation

### 1. `bun:test` is the only runner
- `harness/testing.ts` becomes a re-export of `bun:test` plus `sleep`. Fix assertions that relied on the old shim
  (for example `toContain` on objects becomes `toContainEqual`).
- `tests/package.json.hbs` and `tsconfig.json.hbs`: `@types/bun`; remove `@playwright/test`. Add `bunfig.toml` with the
  timeout. `run.ts`, `server.ts` and `config.ts` lose their Node branches.
- **Browser (WASM) edition:** it has no Bun by design. The current Node shim moves to `templates/wasm-overlay/tests/`, and
  `overlay.ts` writes it over `testing.ts` and restores the Node start commands. The browser specs are left out there. The
  overlay's file list in `ci.yml` changes to match.

### 2. A checklist from the model, and no silent passes
- New `src/generators/tests/coverage-plan.ts` lists an id for each: entity × create/read/update/delete, writable column,
  constraint (required, unique, min/max, length, enum, reference, not updatable), field logic, rule action, workflow,
  hook, flow arrow, role grant, trigger and report.
- `harness/coverage.ts`: `proved(id)` after the assertion, `notTested(id, reason)` otherwise. Both append to the
  per-process shard files that `metrics.ts` already uses.
- `suites/99-coverage.test.ts` runs last on a full run. It **fails** for an id that is neither proved nor explained, prints
  a table per entity, and writes `test-results/coverage.json`. Allowed reasons are a fixed list (for example "the model's
  own rules accept no such record", "agent steps do nothing yet"). `--only` runs skip it.
- **No reason stands in for behaviour.** Every rule, workflow, hook, status move, granted move and trigger is
  really tested, or the run fails and names it. A rule that can never fire, or an arrow nothing can follow, is a
  fault in the model and is mended there. Reasons are left for storage only: a column or an operation the model
  itself rules out.
- Replace silent `return`s in the model-driven suites: what the model decides is settled at generation or with
  `it.skipIf`; a record that should have been created and was not is a **failure**.
- A test in this repository fails if a suite template gains a bare `if (...) return;` inside a case.

### 3. Every entity, complete

| File (one per entity) | Adds to what exists |
|---|---|
| `03-crud.<entity>` | Create with every column and read each back; change **every** updatable column; clear every optional one; delete, then gone from read and list; delete refused while a line item needs it |
| `05-rules.<entity>` | Every `%%action` of that entity (moved from suite 36), those judged on a delete included; `%%jdm-graph` rules through the dry run and a real write |
| `35-status-flow.<entity>` | Suite 35's body, for one flow |
| `36-workflows.<entity>` | Suite 36's workflows and hooks, for one entity |

The shared bodies of 35 and 36 move into `harness/status-flow.ts` and `harness/model-workflow.ts`, so the entity files are
thin. New shared suites:
- `24-field-logic`: display, read-only and mandatory logic, both sides of each condition.
- `25-triggers`: pass `compiledTriggers` to the generator. A signed webhook runs its handler; an unsigned or badly signed
  one is refused; a cron trigger is registered and its next firing is claimed once.
- `01b-applications`: every product generated with this project answers and accepts a sign-in: the front end (through its
  `/api` proxy), reporting, chat, phone.

Regeneration removes per-entity files whose entity or flow is gone, and the old single-file 35 and 36.

### 4. The browser, under `bun test`
- `ui/*.spec.ts` becomes `ui/*.test.ts` on **`Bun.WebView`** (built into 1.5.0, drives Chromium), with a small `ui/page.ts`
  (go to, wait for, fill, click by text or test id, screenshot on failure).
- Keep today's cases and add, for **every entity**: the list opens, the New form shows each column the model puts on it,
  and a record opens with its buttons. Create, edit and delete through the form run on entities whose required columns are
  plain inputs or lists; the others are covered by the API suites and listed in the coverage table.
- `Dockerfile.ui`: `oven/bun:1.5.0` with Debian's `chromium` in place of Playwright.
- **First step of the work:** prove sign-in and one form with `Bun.WebView`, since Bun marks it experimental. If it cannot
  do this, Playwright stays only as a library called from `bun test`, and I will tell you.

### 5. The test flag starts and tests the full application
- **`./start.sh --test`** (and `--test-fast`, without the bulk volume): migrate, start the API, front end, reporting, chat
  and phone, run every suite including the browser, stop what it started, and return the suites' exit code.
  - A product that does not start **fails** the run (a normal start only warns). `REPORTING=off`, `CHAT=off`, `MOBILE=off`
    and `UI=off` still leave one out, and the report says so.
  - It uses the front end's production build: the dev server needs about 14 GB beside the others.
  - It sets `THROTTLE_LIMIT`. If the application is already running, it attaches and leaves it running.
- **`./start.sh --docker --test`**: build, start all services, run `e2e` and `e2e-ui`, report, stop. The backend copies its log
  to a shared volume for this run so hooks are checked too.
- **`appwithai generate … --run-tests` / `--run-tests-fast`** call these scripts (the Docker one with `--stack docker`) and exit
  non-zero on failure. With `--run` as well, the application stays up after a pass. `--run-tests` with `--no-setup` becomes
  an error instead of a warning.
- `--no-tests` is accepted for old scripts but ignored with a message: tests are part of every application. The internal
  `skipTests` setting stays for this repository's fast unit tests.

The tests write to the project's own database and leave their rows, as today; `--test` says so before it starts, and
`bun run clean` in `tests/` removes them.

### 6. Repository upkeep
- `ci.yml`: a new job generates `tests/test-data/dance-studio-workflows.eml.mmd` (the model with every behaviour construct,
  extended with a trigger and field logic if absent) using `--run-tests`. The drug-discovery job stays.
- `scripts/release/check-compose-zip.sh`: use the log volume. The generated project's own CI template calls the same scripts.
- Tests: extend `generators/tests/__tests__/` (coverage plan, per-entity files, stale files removed) and update
  `e2e-compose-service.test.ts`. Rebuild the committed bundles that go stale and run all five `--check`s.
- Docs: this design as `docs/plans/generated-e2e-tests.md`; `tests/README.md.hbs`, `project-readme.ts`, `CLAUDE.md`,
  `AGENTS.md`, `website/html/04-generate.html`.

**Not included:** the front end's Vitest component tests (`frontend/test/`). They are unit tests, not end-to-end.

## Order of work
1. WebView check, then section 1. 2. Checklist and silent passes. 3. Entity suites and new suites. 4. Browser layer.
5. `--test` and the CLI. 6. Upkeep and docs. Each step is one commit on `claude/generated-app-e2e-tests-whqkhc`; push at the
end and open a draft pull request.

Application bugs the fuller tests find are fixed in the templates, then regenerated. Faults in an example model are fixed
in that model. Neither is hidden by loosening a test.

## Verification
1. `bun run type-check`, `lint`, `format:check`, `bun run test`; `bun check` in the generated `tests/`.
2. Generate the dance-studio fixture on local PostgreSQL with `--run-tests`: every product starts, all suites pass, coverage has
   no unexplained id, everything is stopped afterwards.
3. The same for `minimal`, `crm`, `drug-discovery` and `shipping-management-system` (53 rule actions, 80 hooks). Run each
   **twice on one database**.
4. Prove the tests can fail. In a generated copy, in turn: remove a rule row, remove a flow edge, disable a hook, drop a
   column from an update, and stop the phone app. Each must fail in the suite named for it.
5. `./start.sh --docker --test` on the fixture, if Docker can run in this container; otherwise through the release workflow's
   pull-request run, and I will say which.
6. `bun run test:wasm`, and the generated suite type-checks and loads on Node in the browser edition.
7. Regenerate the active project named in `CLAUDE.md`, if it exists in this checkout.
