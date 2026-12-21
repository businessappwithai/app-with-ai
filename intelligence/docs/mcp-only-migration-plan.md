# Intelligence on MCP only — architecture and migration plan

## Context

`intelligence/` (the chat front door) reaches the two products through hand-written REST clients:
`AppClient` and `ReportClient` in `intelligence/src/server/products.ts`. They call `/api/me`,
`/api/me/permissions`, `/api/sys/app-info`, `/api/sys/tables`, `/api/bus/:e`, `/api/bus/:e/:id`,
`…/actions`, `…/transition`, `PATCH /api/bus/:e/:id`, and on reporting `/api/search`,
`/api/{reports,charts,dashboards}/:id`, `/api/charts/:id/data` and `/api/reports/:id/data`.

Both products already have an MCP 2026-07-28 server that speaks the same envelope:
- the generated application: `POST /api/mcp` (`templates/tanstack-start-nestjs/backend/src/modules/mcp/`);
- Enterprise Reporting: `POST /report/api/mcp` (`reporting/src/lib/mcp/`, `routes/api/mcp.ts`).

**Goal.** Every data call the assistant makes to either product goes through those MCP servers.
That covers tools, identity, switches and writes. The REST clients are deleted in a **hard cutover**.
The assistant's architecture stays as it is: CopilotKit runtime, the 13 tools and their names, the
registry, tickets, actions and confirmation, audit, rate limits, switches, the Buzz and Intelligence
interface, and the OpenBot client.

**Stays HTTP, by decision.** These three calls set up identity or show UI. They carry no data.
1. The browser sign-in proxy to Better Auth (`app.ts`, `/api/auth/*`).
2. The reporting delegated-session exchange (`POST /report/api/chat/delegate`).
3. The framed product pages, reached through `/chat/open/<ticket>`.

### What exploring found: the MCP servers are not ready to be the only path

| Gap | Where | Consequence if we just switched |
|---|---|---|
| **The generated MCP skips `%%rbac`.** `McpController` uses only `SessionAuthGuard`. `EntityAccessGuard` reads `request.params.entity`, and `POST /mcp` has no such parameter | `mcp.controller.ts`, `entity-access.guard.ts.hbs:129` | A Support Agent could read hidden entities through the assistant. This is a security regression and has to be fixed first |
| `tools/list` lists every `bus_` table and ignores the caller | `mcp.service.ts` `listTools` | The model would see record types the person cannot read |
| `list_*` has no `search` and no `awaiting=me`. Filters, field access, `assertQueryable` and ETag live in `BusController` | `bus.controller.ts.hbs:101-140` | `search_records` and `list_my_work` cannot be built |
| There is no "actions for a record" tool | `BusController.actions` → `TransitionService.availableActions` | `get_record_actions` and `propose_move` cannot be built |
| `transition_*` passes `{id, name}` with no `capabilities`, and does not enforce If-Match | `mcp.service.ts` `handleTransition` | The grant check reads the wrong caller. A stale version can be pressed |
| `update_*` makes version optional, and `delete_*` and `create_*` are offered | `mcp.service.ts` | The assistant must never write without the person's confirmation and a version |
| There is no identity, permissions, entity catalogue or app-info tool | — | `me()`, `entities()`, `adminPages()` and `switches()` have no MCP source |
| `MCP_STATE_SECRET` falls back to `BETTER_AUTH_SECRET`, then to a hard-coded dev string | `mcp-state.ts` | Anyone could forge a `requestState` |
| Reporting has no cross-kind search and no "report data" read. `report.export` is a confirmed, long-running write | `reporting/src/lib/agent/capabilities/` | `search_reports` and `run_report` have no MCP equivalent |
| Reporting MCP is off unless `REPORTING_MCP_ENABLED=1` and `MCP_STATE_SECRET` is set. `vendor-assistant.ts` sets neither | `reporting/src/lib/mcp/config.ts`, `generators/tanstack-start-nestjs/vendor-assistant.ts` | The assistant gets a 404 from reporting |

Reporting's MCP already routes every call through `dispatch`, which holds role, ownership and query
access. Its `tools/list` is already per caller. It accepts the delegated session **cookie**, so the
assistant keeps acting as the person. We do not use an `ersk_` agent key, because that is a service
account.

---

## Target architecture

```
browser ──/chat──► intelligence (unchanged: runtime, tools, registry, tickets, actions, audit…)
                        │
                        ├─ src/server/mcp/client.ts      ← NEW: one JSON-RPC 2026-07-28 client
                        ├─ src/server/products.ts        ← AppClient/ReportClient now on McpClient (same public interface)
                        │
     cookie + x-chat-bridge │                    delegated cookie │
                        ▼                                      ▼
        generated app  POST /api/mcp                 reporting  POST /report/api/mcp
        (Session + new EntityAccessPolicy)           (dispatch: role/ownership/query access)
```

**The seam.** `Clients { app, report }` in `registry.ts`, and the method signatures of `AppClient`
and `ReportClient`, are what `tools.ts`, `registry.ts`, `actions.ts` and `app.ts` depend on. They
keep their names and shapes, so `tools.ts`, `registry.ts` and `actions.ts` change little or not at
all. Only the class bodies are replaced by MCP calls.

### New `intelligence/src/server/mcp/client.ts`

- `McpClient(endpoint, headers)` handles the following:
  - **`discover()`**: `server/discover`. It checks `protocolVersion === "2026-07-28"` and caches the
    answer per process.
  - **`listTools()`**: paginated by `cursor`. It is cached **per person** for 60 s, keyed by a hash
    of the cookie.
  - **`call(name, args, {idempotencyKey?})`** sends the call and maps the result:

    | Result | What `call` does |
    |---|---|
    | `resultType` is `complete` | Returns `structuredContent`, or else `content[].data` (the generated app's shape) |
    | `resultType` is `error` | Throws `ProductError` with the status derived from `structuredContent.code`: NOT_FOUND/FORBIDDEN → 404, VERSION_CONFLICT → 409, else 400 |
    | `input_required` | Throws `ProductError(400)`. The assistant never auto-answers, because confirmation is the person's |
    | `task` | Polls `tasks/get` (not needed by the current tools) |
    | JSON-RPC `-32001` | Throws `ProductError(401)` |
    | JSON-RPC `-32002` | Throws `ProductError(429)` |
    | HTTP 5xx | Throws `ProductError(5xx)` |

  - **The confirm leg.** If a tool's `_meta.confirm` is set, `call` sends `confirm: true` on the
    second leg. This is used only from `POST /chat/api/actions/:id/confirm`, which is already the
    person's own press.
- **Headers to the app:** `MCP-Protocol-Version`, `cookie`, `origin`, and `x-chat-bridge` from
  the existing `bridgeStatement`, which moves from `products.ts` into the client.
- **Headers to reporting:** the delegated `cookie` and `origin`.
- **Config** (`config.ts`): `APP_MCP_PATH` (default `/api/mcp`) and `REPORT_MCP_PATH` (default
  `/api/mcp` under `reportBasePath`). There are no other new variables.

### Method → MCP tool map (the contract both sides are built to)

| `products.ts` method | MCP tool | Side |
|---|---|---|
| `AppClient.me()` | `session_me` → `{email,name,roles,isMaster}` | app (new) |
| `switches()` | `app_info` → `{name, chatEnabled, chatOnlyMode}` | app (new) |
| `entities()` | `catalog_entities` → readable `bus_` tables with label and description | app (new, RBAC-filtered) |
| `adminPages()` | `catalog_admin_pages` → admin windows from permissions | app (new) |
| `list(t,{search,awaiting,limit})` | `list_<entity>` + `search`, `awaiting:"me"` | app (extended) |
| `record(t,id)` | `read_<entity>` → record + `version` | app (existing, guarded) |
| `actions(t,id)` | `actions_<entity>` → `[{event,to,label}]` | app (new) |
| `move(t,id,event,v)` | `transition_<entity>` with **required** `version` | app (fixed) |
| `update(t,id,data,v)` | `update_<entity>` with **required** `version` | app (fixed) |
| `ReportClient.search(q)` | `catalog_search` → reports, charts, dashboards, queries | reporting (new) |
| `definition(kind,id)` | `report_get` / `chart_get` / `dashboard_get` | reporting (existing) |
| `chartData(id)` | `chart_show` | reporting (existing) |
| `reportData(id,n)` | `report_preview` → first n rows, read-only, as the caller | reporting (new) |

Where a name does not exist yet, the server side adds it in Phase 1 or Phase 2. Tool names stay
sanitised (`[a-z0-9_]`). Entity tools keep the generated app's `<action>_<entity>` form, where the
entity is the name without `bus_`. `products.ts` maps `bus_account` ↔ `account` in one helper.

---

## Migration plan (phases; each lands green on its own)

### Phase 1: make the generated app's MCP a faithful, guarded surface (templates first)

> **Status: done** (2026-12-21). Verified on a freshly generated CRM: suite `31-app-mcp` 19/19, and the
> full generated suite 2406/0 on a fresh database. The re-run on the same database found suite 31
> writing a constant into a unique column and MCP answering a unique violation as a 500; both are
> fixed (salted values, `mapDatabaseError` in `refusal()`); the two re-runs after the fix on the same
> database were 2425/0 each. Two departures from the text below: the session
> tools are `session_me`, `catalog_entities`, `catalog_admin_pages`, `app_info` as planned, but
> `_meta.confirm` was not added (this server has no confirm leg; the assistant's own card is the
> confirmation), and a missing `MCP_STATE_SECRET` in production makes `/api/mcp` answer 503 rather
> than stop the backend starting. The route also answered HTTP 201 (Nest's POST default); it is 200 now.

All of these are in `packages/generator/templates/tanstack-start-nestjs/backend/src/`.

1. **Extract the guard's decision** into `modules/auth/entity-access.policy.ts.hbs`
   (`EntityAccessPolicy`).
   - It exposes `assert(table, operation, caller, recordId?)` and `readable(caller): Set<string>`.
   - `EntityAccessGuard` becomes a thin adapter over it: the same behaviour, held by suites 06b,
     15, 20 and 26.
   - `McpService` calls the policy for every `tools/call`, and filters `tools/list` with
     `readable()`.
   - A refusal is one neutral `NOT_FOUND`, so "forbidden" and "missing" give the same answer.
2. **Move the controller-only logic into `BusService` or a shared helper**, so REST and MCP run
   the same code.
   - This covers `parseFilters`, `?awaiting=me` (`TransitionService.awaitingStates`),
     `assertQueryable`, field-level read access and `search`.
   - `list_<entity>` gains `search`, `awaiting`, `filter` and `page`.
3. **Add the new tools** in `mcp.service.ts`:
   - `session_me` and `catalog_admin_pages`: the same derivation as `auth.controller.ts.hbs`
     `/me` and `/me/permissions`, factored into a shared function;
   - `app_info`: the same source as `GET /sys/app-info`;
   - `catalog_entities`: `sys_table` filtered by `policy.readable`, under window labels;
   - `actions_<entity>`: `TransitionService.availableActions` with the caller's `capabilities`.
4. **Fix writes.**
   - `transition_<entity>` and `update_<entity>` require `version`. They pass the request's
     `capabilities` and user. They answer `VERSION_CONFLICT` as `structuredContent.code`.
   - Tool annotations are added: `readOnlyHint` and `destructiveHint`, plus `_meta.confirm` on
     writes.
   - Results adopt reporting's `structuredContent` shape, and `content[].data` is kept for older
     clients.
5. **Secret.**
   - `mcp-state.ts` requires `MCP_STATE_SECRET` of 32 or more characters in production, with no
     fallback.
   - `.env.hbs` and `cli/setup-env.ts` generate one. `vendor-assistant.ts` writes it.
6. **Chat-only mode.** `SessionAuthGuard` already reads `x-chat-bridge` on `/mcp`. A suite case
   proves this.
7. **Generator joints.** `mcp.module.ts` imports the auth module for the policy. The new
   `.hbs` files need registering in `nestjs-backend.generator.ts` where copied by name. Rebuild
   `build:fullstack-browser` (stale after any generator change) and `build:wasm-runtime` only if
   the overlay is touched.

### Phase 2: complete reporting's MCP for the assistant (`reporting/`)

> **Status: done** (2026-12-21). `catalog.search` (offered to a role that may view any one of the four
> kinds: `Capability.alsoPermittedBy`) and `report.preview` (at most 50 rows) call `searchCatalog` and
> `reportRows`, the services `GET /api/search` and `GET /api/reports/:id/data` now call too. The chat
> overlay switches on both MCP servers and `install-into.ts` writes `MCP_STATE_SECRET`. Verified: the
> platform's unit tests (287/0), and generated suite `30-reporting-mcp` 8/8 against the platform run
> locally under `/report`, including the two new parity cases through a person's session cookie.

1. **`catalog.search`** (read) in a new `lib/agent/capabilities/catalog.ts`.
   - It wraps the service behind `routes/api/search.ts`.
   - Its permissions match that route's, and it returns only what the caller may view.
2. **`report.preview`** (read, not long-running, not confirmed).
   - It returns the first N rows (at most 50) of `/reports/:id/data`.
   - It goes through `serviceCall` and `decideQueryRun`, so it answers 403 exactly as the REST
     route does.
3. **Register both** in `registry.ts`. Both get schema and description tests, following the
   existing `registry.test.ts`.
4. **Enable it for chat.**
   - `vendor-assistant.ts` writes `REPORTING_MCP_ENABLED=1` and `MCP_STATE_SECRET` into `.env`
     and the `report` service's env.
   - The same goes into `docker-compose.yml.hbs` and the chat overlay
     `intelligence/deploy/docker-compose.chat.yml`.
   - Secrets are never replaced if already set, following the pattern for `CHAT_BRIDGE_SECRET`.
5. **Delegated cookie.** `callerOf` / `auth(request)` already accepts it. A test pins that a
   delegated session is a valid MCP caller.

### Phase 3: hard cutover in `intelligence/`

> **Status: done** (2026-12-21). `src/server/mcp/client.ts` is the one client; `AppClient` and
> `ReportClient` keep their interfaces and call only `session_me`, `app_info`, `catalog_entities`,
> `catalog_admin_pages`, `list_/read_/actions_/transition_/update_<entity>`, `catalog_search`,
> `<kind>_get`, `chart_show` and `report_preview`. The stand-in products in `__tests__/fakes.ts`
> answer only `POST …/api/mcp` and the two handshakes, so every existing assistant test now runs over
> MCP (132 pass). `mcp-client.test.ts` holds the client's headers and answer mapping. Step 6 (an
> `mcp:<tool>` audit target) was **not** done: one assistant tool can make many MCP calls
> (`search_records` lists every readable entity), and the trail stays one row per assistant tool.

1. Add `src/server/mcp/client.ts`, with the behaviour described above.
2. **Rewrite the bodies of `AppClient` and `ReportClient`** in `products.ts` over `McpClient`,
   with the same public interface.
   - Every `fetch` to `/api/bus`, `/api/me`, `/api/sys` and `/report/api/{search,reports,charts}`
     is deleted.
   - `delegateReportSession` stays as it is (HTTP, by decision).
3. `app.ts`:
   - `personFor` uses `AppClient.me()`, now MCP.
   - `/chat/switches` uses `switches()`, now MCP.
   - The auth proxy at about line 228 and the ticket redemption are unchanged.
4. `actions.ts` `execute`: unchanged call sites. `move` and `update` now go through MCP with the
   recorded version, and a `VERSION_CONFLICT` maps to the existing "changed since" outcome.
5. `registry.ts` `resolveIntent`: unchanged. It still proves access by `record()` and
   `definition()`, which now run over MCP.
6. **Audit** (`audit.ts`): record the MCP tool name beside the assistant's tool, as `target`
   gains `mcp:<tool>`. It still never records contents.
7. **Update the docs:**
   - `intelligence/README.md` and `intelligence.md`: rows for "products.ts" and "Reporting".
   - `CLAUDE.md`: the section "The chat assistant's side of a generated application", which should
     now say the assistant reaches both products only through MCP.

### Phase 4: lock it in

> **Status: done** (2026-12-21). `mcp-only.test.ts` reads `src/` and `server.ts` (not `scripts/`,
> which is local tooling: the stand-in model, the gateway, the preview server), and also drives a
> conversation's worth of tools plus a confirmation over the fakes and asserts every request the
> products saw was `POST …/api/mcp` or the delegation.

- Add a static test, `src/server/__tests__/mcp-only.test.ts`.
  - It reads `src/server/**/*.ts`.
  - It fails if any `fetch(` targets a product path other than `/api/mcp`, `/api/auth/` (the sign-in
    proxy) or `/api/chat/delegate`.
  - It keeps no list of files, so a new client added later is caught.

---

## Tests

### Generated application: generator unit tests (`packages/generator/src/**/__tests__`)
- `templates/__tests__/mcp-entity-access.test.ts` checks the rendered templates:
  - `McpService` calls `EntityAccessPolicy` on every path;
  - `EntityAccessGuard` delegates to it;
  - `mcp-state` has no fallback secret;
  - the new tools are present.
- Extend `generators/__tests__/declared-templates.test.ts` for the new `.hbs` files.

### Generated application: new suite `tests/suites/31-app-mcp.test.ts.hbs`
It is run by `run.ts` and by CI's "Generate an application and build it" job, on
`drug-discovery.eml.mmd` and the CRM model. It covers:
- **Protocol.** A wrong or missing `MCP-Protocol-Version` is a 400. `server/discover` answers
  correctly.
- **RBAC parity, per role from `harness/model.ts`.**
  - `tools/list` holds `read_<e>` exactly for the entities `GET /bus/<e>` admits.
  - A hidden entity's `read`, `list` and `actions` answer `NOT_FOUND`, the same as an unknown id.
- **Read parity.**
  - `list_<e>` with `search` returns the same ids as `GET /bus/<e>?search=`.
  - `awaiting:"me"` returns the same as `?awaiting=me`.
  - Field-level access hides the same columns.
- **Actions parity.** `actions_<e>` equals `GET /bus/<e>/:id/actions` for each role.
- **Writes.**
  - Without `version`, the write is refused.
  - A stale version gives `VERSION_CONFLICT`.
  - Two concurrent calls on one version give one success and one conflict.
  - A move the role has no grant for gives `TRANSITION_FORBIDDEN`.
  - A Final record gives `RECORD_FINAL`.
  - A move is logged in `sys_record_transitions` with the caller.
- **Chat-only.** With `CHAT_ONLY_MODE` on, a non-admin's `/mcp` call is refused without
  `x-chat-bridge` and admitted with a valid one.
- **Identity tools.** `session_me`, `catalog_entities` and `app_info` equal `/me`, the scoped
  `/sys/tables` and `/sys/app-info`.
- **Re-run safety.** The suite runs twice on one database, as this file requires.

### Reporting (`reporting/src/lib/agent/__tests__`, `lib/mcp/__tests__`)
- `catalog.test.ts`:
  - search returns only what the caller may view;
  - a role without `report:view` gets no reports.
- `report-preview.test.ts`:
  - it caps at 50 rows;
  - it gives a 403 when the query reads a table the role may not;
  - it is not confirmed and not long-running.
- `protocol.test.ts`:
  - a delegated-session caller is accepted;
  - `tools/list` for a reporting role contains `catalog_search` and `report_preview`.
- Generated suite `30-reporting-mcp` gains the two tools, held to `reporting-pack.json` via
  `harness/reporting.ts`.

### Intelligence unit tests (`intelligence/src/server/__tests__`)
- `mcp-client.test.ts`, against an in-process fake MCP server that extends `fakes.ts`:
  - headers (version, cookie, bridge);
  - pagination of `tools/list`;
  - each `resultType` → `ProductError` mapping (401, 404, 409, 429, 5xx);
  - `input_required` is never auto-answered;
  - the confirm leg is sent only from `execute`.
- Rework `fakes.ts`. The stand-in products now answer **only** `POST /api/mcp`, with the delegate
  and auth endpoints kept. Every REST route is removed from the fakes, so any leftover REST call
  fails loudly.
- The existing `assistant.test.ts`, `actions.test.ts`, `registry.regression-3.test.ts` and
  `skills.test.ts` stay unchanged in their assertions. All 13 tools behave the same over the MCP
  fakes, including:
  - "forbidden" and "missing" give one answer;
  - no address is ever returned;
  - status, identity and audit fields cannot be proposed;
  - a version conflict on confirm is handled.
- `mcp-only.test.ts` (Phase 4): the static guard against REST calls.
- `scripts/preview.ts`: its stand-ins move to MCP too, so the preview keeps working.

### Intelligence end to end (`intelligence/e2e/*.e2e.ts`, against a real generated app and real reporting)
- `generated.e2e.ts`, `generated-roles.e2e.ts`, `generated-reports.e2e.ts`,
  `generated-charts.e2e.ts` and `generated-switches.e2e.ts` run unchanged. That they still pass is
  the parity proof.
- Add `generated-mcp-only.e2e.ts`:
  - it starts the products behind a recording proxy (the `e2e/lib.ts` gateway);
  - it drives a conversation that searches, opens a record, proposes a move, confirms it and
    runs a report;
  - it asserts that every assistant-to-product request was `POST …/mcp`, apart from the delegate
    and the sign-in;
  - it asserts the Support Agent sees 5 of 17 entities, as recorded in `intelligence.md`.

---

## Verification (end to end, locally, as CLAUDE.md requires)

1. Make the template changes.
2. Regenerate, using the command in CLAUDE.md:
   `bun packages/generator/src/cli/generate.ts generate -i common/language/examples/crm.eml.mmd -o /tmp/crm --with-chat --force --database-url $DATABASE_URL --run`
3. `cd /tmp/crm && ./start.sh`, with `REPORTING_MCP_ENABLED=1` in `.env`.
4. Run the generated suite twice:
   `node tests/run.ts --no-server` with `THROTTLE_LIMIT=1000000`. Suites 30 and 31 must be green.
5. Build and start the assistant:
   - `cd assistant && bun run build`;
   - `bun assistant/scripts/run-chat.ts`;
   - open http://localhost:4080/chat/.
6. As the Support Agent:
   - search an account, open it, and propose and confirm a move;
   - check that a hidden entity is refused;
   - run a report.
   - Check the backend log: only `/api/mcp` calls come from the assistant.
7. Run the remaining checks:
   - `cd intelligence && bun run check:all`;
   - `bun intelligence/e2e/…` against the running stack;
   - reporting's `bun test src/lib/mcp src/lib/agent`.
8. Run `ship-checks`, plus the five `--check` bundle comparisons. `build:fullstack-browser` is
   stale after the generator changes.

## Critical files

| Area | Files |
|---|---|
| Generated app | `templates/tanstack-start-nestjs/backend/src/modules/mcp/{mcp.service,mcp.controller,mcp-state,mcp.module}.ts`, `modules/auth/guards/entity-access.guard.ts.hbs`, `modules/auth/entity-access.policy.ts.hbs` (new), `modules/bus/{bus.service,bus.controller}.ts.hbs`, `modules/auth/auth.controller.ts.hbs`, `tests/suites/31-app-mcp.test.ts.hbs` (new), `generators/tanstack-start-nestjs/{nestjs-backend.generator,vendor-assistant}.ts`, `docker-compose.yml.hbs` |
| Reporting | `reporting/src/lib/agent/capabilities/{catalog.ts (new),reports.ts}`, `lib/agent/registry.ts`, `lib/mcp/__tests__/protocol.test.ts` |
| Intelligence | `src/server/mcp/client.ts` (new), `src/server/products.ts`, `src/server/app.ts`, `src/server/config.ts`, `src/server/audit.ts`, `src/server/__tests__/{fakes,mcp-client,mcp-only}.ts`, `e2e/generated-mcp-only.e2e.ts` (new), `deploy/docker-compose.chat.yml`, `scripts/preview.ts` |
