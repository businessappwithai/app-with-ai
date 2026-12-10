# Hospital logic E2E

An end-to-end suite for the generated **hospital management application**. Through the
running application's own API, it creates **106 business rules, 116 workflows and 102 status
flows**. It then proves each one acts on real hospital records: it creates, updates and deletes
records and presses their action buttons. Bun's test runner runs it in parallel
(`bun test --parallel --concurrent`). One run takes about a minute.

The suite is saved here so it can be run again and again. Every run uses its own names and
markers, and it removes what it created when it ends.

The design, and why it is safe to run in parallel, is in [ARCHITECTURE.md](ARCHITECTURE.md).

## Run it

**1. Generate the application.** It is the full NestJS + TanStack stack on a local PostgreSQL;
the database needs `pgvector`.

```bash
bun packages/generator/src/cli/generate.ts generate \
  -i common/language/examples/hospital-management-system.eml.mmd \
  -o ../hospital-app --force -n hospital-management-system \
  --database-url postgresql://hospital:hospital@127.0.0.1:5432/hospital \
  --records-per-entity 25
```

`-o ../hospital-app` (beside the repository) is where the suite looks by default. Anywhere else,
set `HOSPITAL_APP_DIR`. The suite imports that application's own generated test harness
(`tests/harness/`), so it always builds records that fit the model it was generated from.

**2. Start it with its own `start.sh`, with the rate limit raised.** This suite makes thousands
of writes a minute, and the development default of 1000 would make it wait out every window:

```bash
cd ../hospital-app && THROTTLE_LIMIT=1000000 ./start.sh   # ./stop.sh to stop it
```

**3. Run the suite** from the repository root:

```bash
bun run test:e2e:hospital-logic
bun run test:e2e:hospital-logic -- --workers 2 --concurrency 4   # gentler on a small machine
bun run test:e2e:hospital-logic -- -t "status flows"             # other flags go to bun test
bun run test:e2e:hospital-logic:cleanup                          # after an interrupted run
```

One file on its own: `cd tests/hospital-logic-e2e && bun test --timeout=300000 suites/edge-rules.test.ts`.

| Variable | Meaning | Default |
|---|---|---|
| `HOSPITAL_APP_DIR` | The generated application | `../hospital-app` beside the repository |
| `E2E_BASE_URL` | Its backend | `http://localhost:4001` |
| `E2E_WORKERS` / `--workers` | Worker processes | 4 |
| `E2E_CONCURRENCY` / `--concurrency` | Tests in flight per worker | 8 |
| `E2E_KEEP=1` | Leave the rules, workflows and flows in place, to look at them in Admin → Rules & workflows | off |
| `E2E_RUN_TOKEN` | Reuse an earlier run's names and markers | a new one each run |
| `E2E_ROLE_PASSWORD` | Password of the seeded role accounts | `admin123` |

Each run writes `test-results/hospital-logic/<token>/report.md` and `report.json`. They name
every rule, workflow and flow created, and what it did to a record.

## What each file proves

| File | Tests | What it holds the application to |
|---|---|---|
| `catalogue/catalogue.test.ts` | 10 | The catalogues hold at least 100 of each, with unique names, spread over the model; every table, column and state they name exists |
| `suites/rules-refusals.test.ts` | 42 | `prevent` on create, update, delete and any write; two refusals in one answer; first-hit and collect tables |
| `suites/rules-transforms.test.ts` | 14 | `transform` rewrites a field on create and on update, and only for the matching record |
| `suites/rules-graphs.test.ts` | 21 | Expression, function and switch nodes decide a write |
| `suites/rules-lifecycle.test.ts` | 29 | A rule switched off stops refusing; a revised rule refuses by its new condition; a rule on a button press refuses it with 422 `RULE_REFUSED` |
| `suites/workflows-writes.test.ts` | 55 | Workflows started by create, update, delete and any write. They use every step type: update, create, the six formula operations, decision (inline and by rule), and REST (whose failure does not stop the run) |
| `suites/workflows-status.test.ts` | 45 | `ENTER:<state>` and `TRANSITION:<event>` bindings run on the press. A failing one gives the two-transaction answer: 422 `WORKFLOW_FAILED`, typed values saved, version up by one, status kept, the failed run in Run History. Once switched off, the press goes through |
| `suites/workflows-rule-started.test.ts` | 16 | A `trigger-workflow` rule starts a `triggerType: rule` process, only for the marked record and never from the write itself |
| `suites/status-flows-{a..d}.test.ts` | 34 | 102 new flows (branch, fast-track and rework variants over each table's own states). For each: the action buttons are exactly the drawn moves, an undrawn move gets 409, If-Match moves the version and `<state>_at` is stamped. At Final the record is locked (409 `RECORD_FINAL`) and offers only Reopen. Moves can be granted per role (403 `TRANSITION_FORBIDDEN`), and deleting the flow brings the model's back |
| `suites/edge-rules.test.ts` | 13 | Edge cases: who may write a rule, malformed graphs, quotes in values, a rule on a missing table, the dry run |
| `suites/edge-workflows.test.ts` | 10 | Edge cases: only an administrator may write a workflow, bad step syntax, bindings to states and events that do not exist, a guard that never matches |
| `suites/edge-status-flows.test.ts` | 12 | Edge cases: a second flow on a table, a flow that would strand records (409 `LIFECYCLE_STATES_IN_USE`), redraw and switch off, a flow drawn on a table with no status machine switched off, on again and removed (its records back in Final), a missing or malformed If-Match (428, 400), a stale one (409 `VERSION_CONFLICT`), two presses of one version at once, writing the status from a form (403) |

301 tests in all.

## Things worth knowing

- **Text values in rules cannot hold both kinds of quote.** zen's string literals have no
  escape: `'it\'s'` does not parse. `setup/jdm.ts`'s `lit()` puts a value containing `'` in
  double quotes, and refuses one that contains both kinds.
- **The hospital model's `escalateEmergency` transform moves an emergency ENCOUNTER to
  TRIAGED** after the create commits. A record this suite makes gets a non-emergency
  priority (`QUIET_VALUES` in `setup/columns.ts`).
- **`edge-status-flows` runs its tests one after another, by a promise chain.** Under
  `--concurrent`, `describe.serial` alone still let two of them start together on Bun 1.4.5.
- **Bun:** the repository pins 1.4.6, which was not published when this suite was written.
  The suite needs 1.4.5 or later, because `bun test --parallel` arrived in 1.4.5. The runner
  says which Bun ran it.
- Type-check it with `cd tests/hospital-logic-e2e && bun check`. The root config leaves out
  `*.test.ts`; this directory's config includes them.
