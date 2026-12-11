# Findings log — hospital management application, 2026-12-11

A running log of everything found while testing the generated hospital application. It covers what
was seen, how it was confirmed, what was done, and what is left. It is written so a later session can
pick up any open item without repeating the investigation.

- **Model:** `common/language/examples/hospital-management-system.eml.mmd` (88 entities)
- **Stack:** NestJS + TanStack Start on a local PostgreSQL 16 with pgvector, started with the app's
  own `start.sh`. Not WASM, and not docker compose in this pass.
- **Generated with:**
  `bun packages/generator/src/cli/generate.ts generate -i common/language/examples/hospital-management-system.eml.mmd -o ../hospital-app --force -n hospital-management-system --database-url postgresql://hospital:hospital@127.0.0.1:5432/hospital --records-per-entity 25`
- **Machine:** 4 cores, 15 GB RAM, Linux container.

Status key: **FIXED** (template changed, app regenerated, retested) · **OPEN** (not fixed; the
notes say why and where to start) · **NOT A BUG** (recorded so nobody chases it again).

---

## Toolchain

| # | Finding | Status |
|---|---|---|
| T1 | **Bun 1.4.6 is not published.** `bun.sh/install` for `bun-v1.4.6` answers 404, and npm's newest is `1.4.5` (`dist-tags.latest`). Everything here ran on 1.4.5. `scripts/require-bun.ts` refuses it, so `bun run type-check` / `lint` cannot run as scripts; `bun check` was run directly. The four `Bun.build` bundle `--check`s cannot be judged here (CI builds on 1.4.6). The 2026-12-10 report says the same. | OPEN (environment) |

## Findings

### F1 — The frontend dev server was killed for lack of memory on every start · FIXED

- **Seen:** `./start.sh` failed on all three attempts: `error: The service was stopped` from esbuild,
  and the kernel log showed `Killed process (esbuild) … anon-rss:13060880kB`. The 2026-12-10 report
  had it as #11 ("a retry started it"). Here a retry never helped.
- **Cause:** `app.config.ts` put `optimizeDeps` under the shared `vite` key. TanStack Start 1.97
  merges that key into **all four** vinxi routers (`client`, `ssr`, `server`, `api`), so the browser
  dependency optimiser ran four times at once in one esbuild process. Each run pre-bundled Monaco, the
  GoRules editor and the rest of the include list. `DEBUG=vite:deps` showed four concurrent
  `scanning for dependencies…` passes, one per router cache dir.
- **Measured** (peak esbuild RSS, fresh cache; the run was stopped at 9 GB):

  | Experiment | Peak |
  |---|---|
  | As generated | > 9 GB at 18 s, still rising (13 GB when killed) |
  | Scan only `client.tsx` (not every route) | > 9 GB, so the route scan is not the cause |
  | No Monaco workers in `include` | > 9 GB, so the workers are not it either |
  | `noDiscovery`, empty `include` | 46 MB, so it is the optimiser |
  | **`optimizeDeps` under `routers.client.vite` (the fix)** | **3.3 GB** |

- **Fix:** `templates/tanstack-start-nestjs/frontend/app.config.ts.hbs` moves `optimizeDeps` to
  `routers.client.vite`. Unchanged: the entries, the include list and the zen-wasm exclude.
- **Verified:** after regenerating, `start.sh` came up first time. Sign-in, the dashboard, an entity
  list and Admin → Business Rules all render, with no reload loop and no console errors.

### F2 — The process environment lost to `.env`, so shell settings were silently ignored · FIXED

- **Seen:** a second backend started with `PORT=4011 bun run start` failed with
  `Failed to start server. Is port 4001 in use?`.
- **Cause:** `src/lib/better-auth.ts`, `src/migrate.ts` and `src/seed.ts` loaded `.env` and then
  `.env.local`, both with `override: true`. Once `better-auth.ts` was imported, every variable also
  in `.env` was replaced by the file's value. `main.ts` had already read `PORT` correctly; the auth
  module then changed it. The generated `.env` holds `PORT`, `DATABASE_URL`, `CORS_ORIGIN`,
  `LOG_LEVEL` and all seven `CACHE_TTL_*`. So `CACHE_TTL_LIFECYCLE_MS=0 ./start.sh` or
  `LOG_LEVEL=debug ./start.sh` did nothing, which contradicts `start.sh`'s own header ("Variables set
  in the calling shell win"). Docker was unaffected: `.dockerignore` keeps `.env` out of the image.
- **Fix:** in all four files, the process environment wins, then `.env.local`, then `.env`. dotenv
  never overwrites a set variable, so `.env.local` is loaded first. The override was also the only
  thing protecting the generator's own setup, whose environment carries the modelling tool's
  `DATABASE_URL`. So `cli/generate.ts` `runSetup` now gives `migrate` and `seed` the application's
  `backend/.env` over the inherited environment (`readEnvFile` in the new `cli/setup-env.ts`).
  `start.sh` prints the database it will use, with the password masked, and warns when a shell
  `DATABASE_URL` differs from `backend/.env`.
- **Verified:** after regenerating, `PORT=4011 PGAPPNAME=sqlprofile bun run start` in `backend/`
  bound 4011. `start.sh` printed `database: postgresql://hospital:***@127.0.0.1:5432/hospital`. The
  warning branch was exercised in a shell harness (4 cases). Test:
  `packages/generator/src/cli/__tests__/setup-env.test.ts`.

### F3 — `createdb` ran as the shell user against the wrong database · FIXED (was #12 on 2026-12-10)

- **Seen:** `createdb: … FATAL: role "root" does not exist` on every generation.
- **Cause:** `runSetup` ran `createdb <project name>` with no connection settings. So it used the
  local socket as the OS user, and named `hospital_management_system`, a database the application
  never uses; the URL ends in `/hospital`.
- **Fix:** `createDbTarget` (in `cli/setup-env.ts`) takes the name, host, port and user from
  `DATABASE_URL`, and passes the password in `PGPASSWORD`, never as an argument.
- **Verified:** regeneration logged `Creating database "hospital"… ✓ already exists`.

### F4 — Seed data put the same code into every `*_number` column · FIXED

- **Seen:** each patient's medical record number, ABHA number, policy number, contact number and
  emergency contact number were all `PAT-0001`.
- **Cause:** `seedValue` (`templates/loader.ts`) gave every column ending `_number`/`_no`/`_id` the
  entity's code `<3 letters>-<serial>`. Phone columns are named `contact_number`, so they fell into
  it too. The `room_number` branch sat below the catch-all and could never run.
- **Fix:** phone-like columns (`phone`, `mobile`, `fax`, `telephone`, `*contact_number`) get
  `555-NNNN`, offset by the column's name so two on one row differ. Codes carry the column's initials
  (`PAT-MRN-0001`, `PAT-AN-0001`, `PAT-PN-0001`). `room_number` is checked first.
- **Verified:** regenerated rows read `PAT-MRN-0001 | PAT-AN-0001 | 555-4832 | 555-3966 | PAT-PN-0001`.
  Test: `templates/__tests__/seed-distinct-codes.test.ts`.

### F5 — Business Rules showed "Active 25" beside "Total 91" when all 91 were active · FIXED

- **Cause:** `routes/admin/rules-list.tsx` counted `isActive` over the 25 rows of the current page.
- **Fix:** the card reads the server's total for `GET /rules?isActive=true&limit=1` (the entity filter
  is kept).
- **Verified:** after suite run 1 the page reads Total 441, Active 91, which matches
  `sys_rule_definitions` (the suites deactivate their rules on teardown).

### F6 — Every top-level window asked for `/api/bus//fields/form` and `/fields/grid` · FIXED

- **Seen:** two `400 Bad Request` console errors on every list page. The recorded API calls showed
  `GET /api/bus//fields/form` and `GET /api/bus//fields/grid`.
- **Cause:** `bus-entity-page.tsx` and `bus-entity-detail-page.tsx` call
  `useBusEntityLevel(parentEntityName ?? "")`, which is `""` for a window with no parent, and the
  hook fetched the field lists for it. `useFormFields`/`useGridFields` had the same gap.
- **Fix:** the queries are `enabled` only with an entity name, and an unresolved name counts as
  loading (the pages already guard `parentLevel` behind `parentEntityName`).
- **Verified:** 117 recorded calls, 0 to `/bus//`, and no console errors.

### F7 — A list fetched the first 500 rows of every referenced table, and mislabelled rows past them · FIXED

- **Seen:** opening Admissions sent `GET /api/bus/{patient,encounter,facility,department,doctor,
  employee,admission}?limit=500`, besides the page itself.
- **Cause:** `components/tables/dynamic-table.tsx` worked out the referenced ids on screen
  (`uniqueIds`) and then ignored them. It asked for `limit: 500` of each referenced table and built
  labels from that. So each page cost a full list per referenced table. Worse, a row whose parent was
  not among the first 500 rows of its table showed no label: the bulk-seed suite writes 1000 records
  per entity, and `bus_employee` reached 355 in this run alone.
- **Fix:** the API takes `filter.<column>=in:a,b,c` (at most 500 values; `bus.controller.ts.hbs`
  `parseFilters`, served by the `in` the database service already had). The grid asks each referenced
  table for exactly the ids on the page, one request per table, keyed by those ids. An endpoint that
  is not a `/bus` list keeps the old request.
- **Verified:** Admissions now sends `…/patient?filter.id=in:<ids>` and so on. Labels render
  (screenshot: patient, encounter, facility, department and doctor names, no uuids).

### F8 — Foreign-key metadata was read with two queries per referenced table (N+1) · FIXED

See "SQL: what the backend sends" below for the measurement.

- **Cause:** `bus.service.ts.hbs` resolved each referenced table on its own: `resolveRefLabelFields`
  (its `sys_table` row, then its identifier columns), and the cascading-lookup detection (its
  `sys_table` row, then its reference columns), once per reference column. That runs whenever the
  metadata or identifier cache is cold, and the default TTL is 6 s.
- **Fix:** `refLabelFieldsFor(tables)` reads every table's identifier columns in one query joining
  `sys_column` to `sys_table`, and returns its answer, so it works with the cache off. Cascade
  detection is one join over all referenced tables. `buildLabels` fetches every parent's columns
  before its loop.
- **Verified:** cold `fields/form` on Admission went from 34 queries to 8, and the cold Admission list
  from 40 to 14. Same answers: the generated suites passed (see below).

### F9 — The same column name points at one table for the whole application · OPEN (generator design)

- **Seen:** `bus_department.manager_id` holds **doctor** ids, and Department's Manager column is
  labelled from `bus_doctor`. The model says `EMPLOYEE ||--o{ DEPARTMENT` and `DEPARTMENT ||--o{
  DEPARTMENT` (`parent_id`).
- **Cause:** `buildFkOverrides` (`nestjs-backend.generator.ts`, mirrored in `wasm/sample-data.ts`,
  `tests/bun-e2e.generator.ts`) writes **one** `column → table` map for the whole application
  (`COLUMN_TABLE_ALIASES` in `bus.service`, `FK_COLUMN_TABLE_MAP` in the seed and the harness). For a
  column not named after a table, it takes the first relationship into the entity whose source table
  no other column claims. The first entity that uses a column name fixes the target for every entity.
  In the generated hospital map: `parent_id → bus_doctor`, `manager_id → bus_doctor` (also used for
  `EMPLOYEE.manager_id`, which is `EMPLOYEE ||--o{ EMPLOYEE`), `diagnosed_by_id →
  bus_medical_record`, `log_id → bus_employee`, `record_id → bus_employee`. None of these columns
  has a database foreign key, so nothing refuses the wrong ids. The seed, the labels and the lookups
  all agree with each other and disagree with the model.
- **Not fixed here because** the map is read in five places (the backend service, the NestJS seed,
  the test harness, the browser stack's sample data and its `model.json`). A per-table key is a
  coordinated change across all five, plus the relationship-matching rule itself.
- **Where to start:** key the map by `table.column`. Match a column to a relationship by the
  relationship's source name appearing in the column (`head_doctor_id` → DOCTOR) before falling back
  to order. A self-relationship claims `parent_id`. A person-role column (`*_by_id`, `manager_id`)
  goes to the person entity only when no relationship names a better one. The checker could report an
  ambiguous FK as info, the way `EML165` reports a guessed display value.

### F10 — Electric sync answers 503 when it is not configured, and the console shows each as an error · OPEN (cosmetic)

- Eight `Failed to load resource: 503` console errors on the dashboard, one per sys collection shape.
  The app handles it correctly: `[dictionary] Electric sync unavailable … reading the dictionary over
  HTTP`. But a browser always logs a failed resource. **Where to start:** have the front end ask once
  (`x-electric-sync: unconfigured` is already sent) before opening the shapes.

### F11 — The generated backend ships `eslint.config.mjs` · OPEN (policy)

- `nestjs-backend.generator.ts` copies `eslint.config.mjs` into every generated backend, while
  CLAUDE.md says no repository carries ESLint and the static check is `bun check`. Nothing runs it.
  Remove the file and its entry, or record why it stays.

### Not a bug — recorded so nobody chases it again

- **N1 — Each table has 4 rows, not 25.** `--records-per-entity` sizes the bulk-seed **test suite**
  (04), per its help text. The sample data is fixed at `SAMPLE_COUNT = 4` (`business-data.ts.hbs`).
- **N2 — Regeneration empties the business tables.** By design (CLAUDE.md): `bus_*` tables are
  recreated, `sys_*` (rules, workflows, runs) are kept.
- **N3 — The suites leave inactive rules behind** (441 rules, 91 active after run 1). By design: the
  suites leave their rows, and teardown deactivates rules rather than deleting them.

---

## SQL: what the backend sends

**Method.** PostgreSQL logged every statement (`ALTER SYSTEM SET log_statement='all'` and
`log_line_prefix='%m [%p] %u@%d %a '`, then reload). Two tools, both committed:

- `scripts/qa/sql-log-analyse.ts <log>`: statement shapes (literals and `IN` lists collapsed), the
  busiest shapes, same-shape bursts on one connection, and transactions by first write.
- `scripts/qa/sql-profile-requests.ts`: runs requests one at a time against a **second backend
  started with `PGAPPNAME=sqlprofile`** (the log's `%a`), so its statements separate from everything
  else. It counts statements per request, and with `SCALE` compares a small and a large page of the
  same list. If the count grows with the rows, that is N+1. `--trace` prints a request's statements.

**Whole-run picture** (suite run 1, the first 88k queries; 554 distinct shapes):

| Count | Shape | Note |
|---|---|---|
| 17,546 | `insert into audit_log …` | 3 per write (see W3) |
| 11,571 | `select * from sys_rule_definitions where entity_name=? and operation in (…) and is_active` | 2–3 per write (W2) |
| 9,351 | `select * from sys_table where table_name=? and is_active` | 2 per request (W4) |
| 5,720 + 2,957 | two `sys_workflow_definitions` lookups on `replace(lower(entity_name),'_','') in (…)` | same table, near-identical filter, every write (W5) |
| 1,487 + 1,475 | `select * from bus_employee where id=?` / `select status from bus_employee where id=?` | the same row, read repeatedly inside one write (W1) |
| 711 | `select id, full_name from bus_employee where id in (…)` | display values, **batched**: one per page, not per row |

### N+1 verdict

| Endpoint | Small page → queries | Large page → queries | N+1? |
|---|---|---|---|
| `/api/bus/admission` | 5 rows → 40 (cold) | 29 rows → 3 | no |
| `/api/bus/encounter` | 5 → 23 | 29 → 3 | no |
| `/api/bus/employee` | 5 → 21 | 29 → 3 | no |
| `/api/bus/invoice_line` | 5 → 25 | 29 → 7 | no |
| `/api/bus/patient` | 5 → 11 | 34 → 3 | no |

**No endpoint's query count grows with the rows it returns.** Display values are resolved with one
`where id in (…)` per referenced table per page. There were two N+1 shapes **over referenced tables**
rather than rows, and both are fixed: F8 on the server, F7 in the browser.

| Request, cold cache | Before | After |
|---|---|---|
| `GET /bus/admission/fields/form` | 34 | **8** |
| `GET /bus/admission` | 40 | **14** |
| `GET /bus/invoice_line` | 25 | **14** |
| `GET /bus/encounter` | 23 | **11** |
| `GET /bus/employee` | 21 | **11** |

The remaining repeat on invoice lines (`bus_invoice_line where id in (…)` twice, `bus_invoice` twice)
is the label builder following two hops through a self-reference. It is bounded, not per row.

### Write path: repeated reads, and what could be joined or merged · OPEN

Statements per request (profiling backend, warm cache):

| Request | Queries |
|---|---|
| Create | 24–49 (cold metadata included; the F8 share is now gone) |
| Read one | 2 |
| Update (`PUT` with If-Match) | 15–23 |
| Button press (`/transition`) | 11 |
| Delete | 12–16 |

The trace of one employee update (`--trace PUT`), in order: `select status` → `sys_table` →
`select *` → `sys_table` → `select *` → rules → `select * … for update` → `update` → audit insert →
rules → workflow names → workflow definitions → run insert → run update → `update status/doc_status`
→ `select status` → `update doc_status` → `select status` → audit insert → `select *` → audit insert.

| # | Repeat | Recommendation |
|---|---|---|
| W1 | The record is read **4 times before the write** (`status`, `select *` ×2, then `for update`) and 3 more after | Read it once under `FOR UPDATE` at the start of the transaction and pass it down; the guard, the field-logic check and the rule input all need the same row |
| W2 | The rule definitions for the entity are read twice per write (validate, then side effects after commit), 3× on an update | Read once per request; or cache with the existing `ttl-cache` and drop the cache when `rules.service` writes (the `pg_notify` pattern `CapabilityService` uses) |
| W3 | 3 `audit_log` inserts per write (the write, the draft, the promotion) | One multi-row `insert … values (…), (…), (…)` at the end of the request |
| W4 | `select * from sys_table where table_name=?` twice per request (`verifyEntity` and the metadata) | Read through the metadata cache that already exists |
| W5 | Two lookups on `sys_workflow_definitions` with near-identical filters, on an expression (`replace(lower(entity_name),'_','')`) no index can serve | One query selecting both columns. Store a normalised entity name (or an expression index) so the filter is indexable |

None of these is N+1 (none grows with data), and none of them is a join opportunity between
different tables. They are the same row or table read again within one request. They touch the
transaction and locking order of the save path, so they are recorded rather than changed in this pass.

---

## Skills changed

At the user's request ("never use wasm, only local and then docker compose, unless specified"):

| Skill | Change |
|---|---|
| `generate-and-run-app` | Rewritten as three sections in order: **1. Local** (the default: generator CLI, `pgvector`, `start.sh`/`stop.sh`), **2. docker compose** (`up --build`, `--profile test run --rm e2e`, `e2e-ui`), **3. WASM, only when the user asks**. The description says the same |
| `qa-lifecycle-workflows` | "Before you start" generated with `bun run wasm generate`; it now generates locally on PostgreSQL and starts with `THROTTLE_LIMIT=1000000 ./start.sh`. Phase 6 was the WASM stack; it is now docker compose, with WASM as an optional sub-step only on request. The report template says so |
| `qa-app-with-ai` | A "Where it runs" note: local first, then compose, never WASM unless named |

---

## Test results

| What | Result |
|---|---|
| Root `bun check` / `bun check -p tsconfig.language.json` | ✓ 395 files / ✓ 27 files |
| Unit tests (`bun --filter @appwithai/web test`), before the changes | 1,753 passed, 12 skipped, 0 failed (178 files) |
| New and related unit tests after the changes (`seed-distinct-codes`, `setup-env`, `seed-enum-values`, `model-table-names`, `chat-bridge`) | 28 / 28 |
| Generated backend and frontend `bun check` after regeneration | ✓ both |
| Generated suites, run 1 (app before the fixes) | 14,178 / 14,178 |
| Generated suites, run 2A (regenerated app) | 14,178 / 14,178 |
| Generated suites, run 2B (same database, second pass) | 14,178 / 14,178. Suites 01–17 in one run; it was stopped by the 30-minute background limit inside 18, and 18–29 were run again with `--only` (864 / 864) |
| Hospital logic suite (`bun run test:e2e:hospital-logic`), twice on one database | 301 / 301 both times (106 rules, 116 workflows, 102 status flows, 65 tables) |
| `build:wasm-runtime -- --check` | ✓ up to date |
| `build:fullstack-browser --check` | **Not judgeable here** (T1: this machine runs Bun 1.4.5). The generator source and templates changed, so this bundle is probably stale. Rebuild it where CI builds: `docker run --rm -v "$PWD":/w -w /w oven/bun:1.4.6 sh -c 'bun install --frozen-lockfile && bun run build:fullstack-browser'` |
| Full unit suite after the changes | Not re-run in this pass |
| docker compose | Not run in this pass (local first, by the skills' order) |

**Reproduce the SQL profile:** set `log_statement='all'` and
`log_line_prefix='%m [%p] %u@%d %a '`, then reload PostgreSQL. Start a second backend from the
generated `backend/` with `PORT=4011 PGAPPNAME=sqlprofile THROTTLE_LIMIT=1000000 bun run start`, then run
`bun scripts/qa/sql-profile-requests.ts --base http://localhost:4011 --log /var/log/postgresql/postgresql-16-main.log --requests <file>`
(one request per line; `SCALE /api/bus/<e> 5 29` for the N+1 check). Afterwards run
`ALTER SYSTEM RESET log_statement` and reload.
