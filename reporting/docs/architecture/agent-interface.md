# The agent interface for the Enterprise Reporting platform

**Status:** architecture proposal; phases P1, P1b, P2, P3, P4, P5 and P6 implemented (§12.1 to §12.7) · **Scope:** `reporting/`, and how a generated
project turns it on · **Date:** 2026-12-20

This document sets out how to give the Enterprise Reporting platform the agent-facing interface that
generated applications got in `c1c506d` / `53265d4` (merged as `add9584`). It also covers the three
parts of the brief that neither product has yet:

- people filling the platform's forms by voice and natural language;
- long-running agents that read email and other sources, validate what they find, and enter it;
- doing both without screenshot or vision loops.

Every file path below is in this repository. Wire formats follow the generator's implementation so
that one client can talk to both products. Two of the standards involved are still moving: WebMCP is a
W3C Community Group draft, and the MCP Tasks extension is an extension, not core protocol. Check method
and field names against the published text when implementation starts. Section 13 lists what to check.

---

## 1. Summary

The platform gets **one capability registry**. A capability is one thing a person can do through a
form (create a report, schedule a job, save a query, ask a question). Each one carries its schema, its
permission, its side-effect class and its handler. Five surfaces read that registry and nothing else:

| Surface | Who uses it | Standard |
|---|---|---|
| JSON Schema endpoint | any client, the other surfaces | JSON Schema 2020-12 from Standard Schema (Zod) |
| MCP server `POST /api/mcp` | external agents, the chat assistant, the ingestion workers | MCP 2026-07-28, MRTR, Tasks extension |
| WebMCP registration on forms | an agent running in the person's browser | W3C WebMCP draft (`document.modelContext`) |
| Voice form copilot | a person speaking to an open form | existing ASR/TTS stack + CopilotKit actions |
| Source-ingestion agents | background jobs reading a mailbox, a webhook, a file drop | in-process registry calls, run as an agent account |

Most capabilities are fixed: the platform's own forms. One family is **derived**. The platform
already ingests every data source's structure into `metadata_entity_header` / `metadata_entity_field`,
alongside `schema_table_instructions` / `schema_field_instructions` and the knowledge graph (§3.4). That
store is the platform's counterpart to the generated application's Application Dictionary. The registry
reads it to offer one `record.*` capability per active entity, and its schemas are built from the field
rows the way `metadataToJsonSchema` builds them from `sys_column` (§5.2). Agents and voice can then work
with the *data* in a source, not only with reports about it, inside the limits of §4.5.

Four rules hold across all five:

1. **Every call goes through the guards the REST routes already use**: `refuseWithoutPermission`,
   `refuseUnlessOwnerOrAdmin`, `decideQueryRun` and `refuseForbiddenTarget`. Nothing gets its own
   access check.
2. **The browser is never how an agent reaches this platform.** Agents call the registry directly.
   A headless browser that reads the accessibility tree is kept for end-to-end verification and for
   third-party portals.
3. **A model never supplies a number or chooses its target.** It fills a schema the registry already
   chose. This follows the rule Intelligent UI already applies (`src/lib/intelligent-ui/spec.ts`).
4. **Writes that cannot be undone wait for a human "yes".** In MCP that is MRTR `input_required`, in
   the browser it is the person pressing Save, and for an ingestion agent it is the review queue.

---

## 2. What the generator ships, and what not to copy

### 2.1 Inventory

| Layer | Files (under `packages/generator/templates/`) | Behaviour |
|---|---|---|
| Form contract | `common/mcp-schema.ts` → copied to `backend/src/common/` and `frontend/src/lib/` | `metadataToJsonSchema(entity, fields, {mode})` maps `sys_reference_id` to a JSON Schema type and format. Audit columns are `readOnly`. `required` comes from `is_mandatory` with no default. `additionalProperties: false` |
| Schema endpoint | `backend/src/modules/bus/bus.controller.ts.hbs` (`GET /bus/:entity/schema`) | Generated on every app, not only behind the flag |
| MCP server | `backend/src/modules/mcp/{mcp.module,mcp.controller,mcp.service,mcp-state}.ts` | `POST /mcp` with JSON-RPC 2.0. `MCP-Protocol-Version: 2026-07-28` is required. Methods: `server/discover`, `tools/list` and `tools/call` |
| Tools | `mcp.service.ts` `listTools` | `create_/read_/update_/list_/delete_<entity>`, plus `transition_<entity>` when the table has a lifecycle |
| MRTR | `mcp.service.ts` `buildInputRequired`, `mcp-state.ts` | A 400 from `BusService` becomes `resultType: "input_required"` with `inputRequests` and a signed `requestState` (HMAC-SHA256, 5-minute TTL, nonce) |
| WebMCP | `frontend/src/lib/webmcp.ts`, `components/forms/dynamic-form.tsx` | `fill_<entity>_form` is registered when `document.modelContext` exists. The handler sets fields through `form.setFieldValue` and calls `form.handleSubmit()` |
| Wiring | `cli/generate.ts` (`--with-headless`), `GenerationSettings.headless`, `nestjs-backend.generator.ts` (`generateMcpModule`), `app.module.ts.hbs`, `main.ts.hbs` (CORS allows `MCP-Protocol-Version`) | The MCP module only exists when the flag is passed |

### 2.2 Findings: carry the design over, not these gaps

Each of these came from reading the templates. Each one is a reason the platform's version is built
differently.

| # | Finding | Consequence | What the platform does instead |
|---|---|---|---|
| G1 | `BusController` is `@UseGuards(SessionAuthGuard, EntityAccessGuard)`, but `McpController` is `SessionAuthGuard` only, and `McpService` calls `BusService` directly | Over MCP, any signed-in user can create, read, update and delete every entity, whatever `%%rbac` grants. Field-level read access is not applied either | Guards live **inside** the registry's dispatch, so no surface can skip them (§4.3) |
| G2 | `listTools` lists every active `bus_` table | An agent learns the whole schema and every tool name, including the ones it will be refused | `tools/list` is filtered by the caller's permissions (§6.3) |
| G3 | `requestState` is verified, but `partialData` is never merged into the retry and `inputResponses` is never read | MRTR is one leg: the agent has to resend the whole payload, and the signed state proves nothing about it | Retry = `partial` from the state, merged with `inputResponses`, then revalidated (§6.4) |
| G4 | Every `inputRequests[].schema` is `{ type: "string" }` | A missing date, number or enum is asked for as free text | Each request carries that field's own JSON Schema |
| G5 | `mcp-state.ts` falls back to the literal `"mcp-state-dev-only"` when no secret is set | Anyone who has read the template can forge `requestState` | No fallback. Boot refuses a missing or short secret, as `AUTH_SECRET` already does here |
| G6 | The WebMCP handler calls `form.handleSubmit()` itself | A page-resident agent saves without the person seeing what it filled | The handler fills and stops. The person presses Save (§7) |
| G7 | No Tasks extension, no idempotency, no voice-to-form, no ingestion agents | Long-running work and retries are unaddressed | §6.5, §6.6, §8, §9 |

The appendix repeats G1–G6 as follow-ups for the generator. G1 is a security defect in shipped
templates and should be fixed there whatever happens to this proposal.

---

## 3. The platform today: what to build on

### 3.1 Forms an agent or a voice could fill

| Form | Where | Writes through |
|---|---|---|
| Report (create, edit, record link) | `src/routes/_authed/reports/{index,$id/editor}.tsx` | `POST /api/reports`, `PUT /api/reports/:id`, `src/server-fns/reports.ts` |
| Chart | `src/routes/_authed/charts/editor/$id.tsx` | `/api/charts`, `src/server-fns/charts.ts` |
| Dashboard and widgets | `src/routes/_authed/dashboards/` | `/api/dashboards`, `/api/dashboards/:id/widgets` |
| Saved query | `src/routes/_authed/sql-editor.tsx`, `saved-queries.tsx` | `/api/queries`, `src/server-fns/sql.ts` |
| Filter | `src/routes/_authed/filters/` | `/api/filters`, `src/server-fns/filters.ts` |
| Scheduled job | `src/routes/_authed/jobs/index.tsx` (already has a CopilotKit action, `CREATE_JOB_ACTION`) | `POST /api/jobs` (`src/lib/jobs/job-input.ts`) |
| Monitoring rule | `src/routes/_authed/monitoring/` | `/api/monitoring/rules` |
| Email template | `src/routes/_authed/email-templates/` | `/api/email-templates` |
| Metadata entity and field | `src/components/metadata/forms/*` (TanStack Form) | `/api/metadata/entities/**` |
| A record in a data-source entity | `src/components/metadata/crud/{EntityBrowser,RecordList,RecordEditor}.tsx` | **nothing yet**: `RecordEditor` posts to `/api/data-sources/:id/entities/:entityId/records/:recordId`, a route that does not exist, and no page mounts these components (§3.4) |
| Data source, user, role, permission | `src/routes/_authed/{data-sources,users.tsx,roles.tsx,permissions.tsx}` | admin routes (**excluded from agents**, §4.4) |

### 3.2 Building blocks already present

| Need | Already here |
|---|---|
| Input validation | Zod schemas in `src/lib/schemas/*` (`reports.ts`, `charts.ts`, `dashboards.ts`, …). The lockfile resolves `zod@3.25.x`, which ships the `zod/v4` subpath with `z.toJSONSchema` and implements Standard Schema's `~standard` interface. **No new dependency is needed for JSON Schema** |
| Who may do what | `src/lib/permissions/resource-guard.ts` (`refuseWithoutPermission`, `refuseUnlessOwnerOrAdmin`), `runnable-query.ts` (`decideQueryRun`), `data-source-guard.ts` (`refuseForbiddenTarget`), `ds-rbac.ts` (`checkEntityAccess`) |
| Acting as a stored user with today's access | `src/lib/permissions/actor.ts` (`loadActor`, `refuseJobQuery`), the pattern the job workers use |
| Audit | `src/lib/security/audit.ts` (`logAudit`) |
| Sessions | Better Auth 1.7 (`src/lib/auth/better-auth.ts`), `ers` cookie prefix, `auth(request)` / `requireAuth()` |
| Acting for a person from the assistant | `/api/chat/delegate` and `src/lib/chat/statement.ts` (signed statement, 60 s, `ReplayGuard`) |
| Permissions on the page | `SessionPermissionsContext` (`src/lib/hooks/usePermissions.ts`), seeded by `loadUserPermissions` |
| Voice in | `src/hooks/useVoiceRecording.ts` (Web Speech, falling back to Qwen ASR), `/api/voice/transcribe`, `/api/voice/ws` |
| Voice out | `src/hooks/useTTS.ts`, `/api/voice/synthesize`, `src/lib/voice/qwen-tts.ts` |
| Local models | `src/lib/voice/llama-client.ts` (`createSttClient`, `createReasoningClient`, `createTtsClient`, all OpenAI-compatible and local by default) |
| In-page tools | CopilotKit (`useCopilotAction`/`useCopilotReadable` are already used in `jobs/index.tsx`, `sql-editor.tsx`, the NL query and Intelligent UI components) → `/api/copilotkit` → Mastra |
| Long-running work | `job_definitions`/`job_executions` with a claim-once unique index (`idx_job_executions_claim`, `src/lib/db/bootstrap.ts`), `src/lib/jobs/job-definition-runner.ts`, `initializeWorkers()`, Trigger.dev or the built-in runner |
| Human attention | the `notifications` table and `src/lib/notifications.ts` |
| Name → id resolution | `GET /api/search?q=` (reports, charts, dashboards, saved queries, each filtered by `:view`) |

### 3.3 Gaps

- `@modelcontextprotocol/sdk@1.29.0` is in `package.json` but nothing imports it.
- There is no inbound mail: `nodemailer` only sends.
- Several writes are written inline in route handlers. `POST /api/reports`, for example, has its insert
  and audit call inside the handler. An agent surface needs these as callable services first (§4.2).
- The `Database` interface in `src/lib/db/kysely-db.ts` lacks seven tables that `bootstrap.ts` creates,
  `notifications` among them (recorded in `reporting/CLAUDE.md`). New tables here go into both.

### 3.4 What the platform already knows about a data source: the ingest

Every data source the platform holds goes through an ingest that records its structure, and an
administrator can enrich what was recorded. This is the closest thing the platform has to the generated
application's Application Dictionary, and it is what the agent layer is built on.

| Path | Writes | Triggered by |
|---|---|---|
| **Inspect**: `POST /api/data-sources/:id/inspect` (`src/routes/api/data-sources/$id/inspect.ts`) | One `metadata_entity_header` per table and view (`is_active = false`, `is_hidden = true` until an administrator turns it on), one `metadata_entity_field` per column, and `data_sources.is_inspected` / `last_inspected_at` | The data-source screen. **Creates only**: an entity already present is skipped, so a column added later is never recorded by this path |
| **Sync**: `SyncService.syncDataSource` (`src/lib/metadata/sync-service.ts`) | The same two tables, creating **and** updating | `src/server-fns/sql.ts` and `GET /api/sql/schema/:dataSourceId` (the SQL editor's schema load) |
| **Knowledge graph**: `src/lib/graph/sync.ts`, `scripts/sync-knowledge-graph.ts` | Apache AGE nodes `DataSource`, `Table`, `Column`, edges `HAS_TABLE`, `HAS_COLUMN`, `FK_REFERENCES`, plus `Report`/`Chart`/`Dashboard` `BUILT_ON` | Boot or on demand. Read back by `getGraphContext` / `formatGraphContext` (`src/lib/graph/rag.ts`) for NL context |
| **Schema instructions**: `src/server-fns/schema-instructions.ts`, `components/admin/schema-instructions/*` | `schema_table_instructions` (description, `llm_instructions`, `example_queries`, `business_domain`) and `schema_field_instructions` (description, `llm_instructions`, `example_values`, `constraints`, `business_meaning`) | An administrator, by hand |
| **Schema cache and embeddings**: `ds_schema_cache`, `src/lib/mastra/rag-store.ts` (`nl_schema_embeddings`) | Introspected schema, sample data, embeddings for NL retrieval | The NL query path |

What a field row holds after ingest is `field_name`, `data_type` (with length, e.g. `character
varying(255)`), `is_nullable`, `is_primary_key`, `is_foreign_key` with `foreign_key_table` and
`foreign_key_column`, and `default_value`. An administrator can add `description`, `is_display_field`,
`is_searchable`, `display_order`, `section_name` and `relationship_ui_type` (`FieldMetadataForm.tsx`).
`DataService` (`src/lib/metadata/data-service.ts`) can already list, get, search, create, update and
delete rows of an entity through `getConnection`, and audit-logs its writes.

**What the ingest does not capture**, and an agent-facing schema needs:

- **Enumerated values.** `ColumnSchema` (`src/types/api.ts`) has no enum or check-constraint member. A
  status column becomes free text.
- **Column comments.** `ColumnSchema.comment` exists, but inspect does not copy it into
  `metadata_entity_field.description`.
- **Unique constraints.** `IndexInfo.unique` is introspected and then dropped, so the schema cannot say
  "must be unique", and idempotency cannot use it as a natural key.
- **For a generated application, its own dictionary.** `scripts/seed-reporting-pack.ts` registers the
  application's database as a data source and seeds queries, reports, charts, dashboards and
  `ds_entity_permissions`. It writes **no** metadata or instruction rows. So the platform knows
  `bus_invoice.status` as `character varying(50)`, though the application declares its values
  (`sys_ref_list`), its label, its help text, its display value (`sys_column.is_identifier`) and its form
  layout.

**Findings in the record path**, each a precondition for §4.5:

| # | Finding | Consequence |
|---|---|---|
| R1 | No route serves `/api/data-sources/:id/entities/:entityId/records/**`, and no page mounts `RecordEditor`, `RecordList` or `EntityBrowser` | Record create, update and delete exist only as service methods with no caller |
| R2 | `DataService.createRecord` / `updateRecord` / `deleteRecord` take a user id only for the audit row and check no access | The first route to call them would let any signed-in user write any table of any data source |
| R3 | `checkEntityAccess(userId, dataSourceId, entities)` (`src/lib/permissions/ds-rbac.ts`) takes no operation, though `DsEntityPermissionLevel` is `select | insert | update | delete | all` | There is no way to ask "may this user **insert** into this table" today |
| R4 | `createRecord` checks only that non-nullable fields are present, then inserts the body as given | Unknown keys reach the SQL as column names, types are not coerced, and primary keys and audit columns can be supplied by the caller |
| R5 | Inspect recognises an administrator by `roles.some(r => r.includes("admin"))` and never updates an existing entity | The name-based admin check is the one `reporting/CLAUDE.md` warns against, and inspect and sync disagree about a schema that changed |
| R6 | The pack seeder writes no metadata or instructions | A generated application's data source has the weakest dictionary of any source, while the richest one is generated beside it |

---

## 4. Target architecture

```mermaid
flowchart LR
  subgraph Callers
    P[Person: keyboard and voice]
    BA[Agent in the person's browser]
    XA[External MCP client / chat assistant]
    SRC[Mailbox · webhook · file drop]
  end

  subgraph Surfaces
    VC[Voice form copilot]
    WM[WebMCP registration]
    MCP["POST /api/mcp"]
    JS["GET /api/agent/schema/:name"]
    ING[Ingestion worker]
  end

  REG[(Capability registry)]
  GRD[Guards: permission · ownership · decideQueryRun · SSRF]
  SVC[Services: reports, charts, dashboards, queries, jobs, …]
  DB[(Config DB)]
  DS[(Data sources)]
  REV[Review queue]

  P --> VC --> REG
  BA --> WM --> REG
  XA --> MCP --> REG
  JS --> REG
  SRC --> ING --> REG
  ING -- low confidence --> REV -- approve --> REG
  REG --> GRD --> SVC --> DB
  SVC --> DS
```

### 4.1 The capability

`src/lib/agent/capabilities/types.ts`:

```ts
import type { z } from "zod/v4";
import type { SessionUser } from "@/lib/auth/session";
import type { ResourceType } from "@/types/database";

export type Effect = "read" | "write" | "destructive";

export interface CapabilityContext {
  actor: SessionUser;                // a person, or an agent account (§6.7)
  onBehalfOf?: string;               // the person an agent acts for, when there is one
  surface: "rest" | "mcp" | "webmcp" | "voice" | "ingest";
  idempotencyKey?: string;
  signal?: AbortSignal;
}

export interface Capability<I extends z.ZodType, O> {
  name: string;                      // "report.create": stable, never renamed
  title: string;                     // what a person reads
  description: string;               // what a model reads: purpose, not instructions
  input: I;                          // the one schema; JSON Schema is derived from it
  permission: [resource: ResourceType, action: string];   // checked with hasPermission
  ownership?: "owner-or-admin";      // for a change to an existing row
  sensitive?: readonly string[];     // input paths a model never sees or fills
  effect: Effect;
  confirm: boolean;                  // true → a human "yes" before the write
  longRunning: boolean;              // true → runs as a task over job_executions
  resolve?: (ctx: CapabilityContext) => Promise<Partial<Record<string, string[]>>>; // live enums
  handler: (input: z.infer<I>, ctx: CapabilityContext) => Promise<O>;
}
```

### 4.2 Services before surfaces

Each capability's handler calls a service function. The REST route calls the same function, and so
does the server function behind the form. Where the logic is inline today it moves out unchanged:

| Service module (new) | Extracted from |
|---|---|
| `src/lib/services/reports.ts` | `src/routes/api/reports.ts`, `reports/$id.ts`, `src/server-fns/reports.ts` |
| `src/lib/services/charts.ts` | `src/routes/api/charts/**`, `src/server-fns/charts.ts` |
| `src/lib/services/dashboards.ts` | `src/routes/api/dashboards/**`, `src/server-fns/dashboards.ts` |
| `src/lib/services/queries.ts` | `src/routes/api/queries*.ts`, `src/server-fns/sql.ts` |
| `src/lib/services/jobs.ts` | `src/routes/api/jobs.ts`, `src/lib/jobs/job-input.ts` |

This step is the one that makes rule 1 hold. Once the surfaces share one path, they cannot drift.

### 4.3 Dispatch: one function, every surface

`src/lib/agent/dispatch.ts` is the single entry point:

1. Look up the capability. An unknown name is answered as "not found", the same whether the name does
   not exist or the caller may not use it.
2. The capability's permission, through `refuseWithoutPermission` when the action is one of its four,
   otherwise through `hasPermission`, as the route does today.
3. Parse the input with the capability's schema. A failure goes back to the surface as field errors.
4. `ownership` → `refuseUnlessOwnerOrAdmin` against the stored row.
5. Domain checks inside the service: `decideQueryRun` on any SQL that will run, `refuseForbiddenTarget`
   on any host, `isValidCron` on any schedule.
6. If `confirm` is set and the surface has not supplied a confirmation, stop and ask (§6.4, §7, §9.5).
7. Claim the idempotency key (§6.6).
8. Call the handler. `logAudit({ action, resourceType, resourceId, details: { surface, onBehalfOf, capability } })`.

The REST routes keep their own response shapes and call the same service functions. Over time they can
call `dispatch` too.

### 4.4 Initial inventory

| Capability | Effect | Confirm | Long-running | Permission |
|---|---|---|---|---|
| `search` | read | | | per-kind `:view` |
| `report.list` / `report.get` | read | | | `report:view` |
| `report.create` / `report.update` | write | | | `report:create` / `report:edit` + owner |
| `report.delete` | destructive | ✔ | | `report:delete` + owner |
| `report.run` (rows, paged) | read | | | `report:view` + `decideQueryRun` |
| `report.export` (csv/xlsx/pdf) | read | | ✔ | `report:view` + `decideQueryRun` |
| `chart.*`, `dashboard.*`, `dashboard.widget.*` | as above | delete ✔ | | `chart:*`, `dashboard:*` |
| `query.save` / `query.run` | write / read | | run ✔ | `query:*` + `decideQueryRun` |
| `question.ask` (NL → SQL → result) | read | | ✔ | `nl_query:*` + `executeNlQueryPipeline` |
| `filter.*` | write | delete ✔ | | `filter:*` |
| `job.schedule` / `job.runNow` / `job.status` | write / read | schedule ✔ | runNow ✔ | `job:create` or `job:execute` (as `POST /api/jobs`), `job:view` |
| `monitoring.rule.*` | write | ✔ | | owner-scoped, as `/api/monitoring/rules` is today (see below) |
| `email_template.*` | write | ✔ | | `authorizeTemplates` (`src/lib/email/template-api.ts`) |
| `entity.list` / `entity.describe` | read | | | `metadata_entity:view` + `select` on the table (`checkEntityAccess`) |
| `record.<source>.<entity>.list` / `.get` / `.search` | read | | | `metadata_entity:view` + `select` on that table, column restrictions applied |
| `record.<source>.<entity>.create` / `.update` | write | ✔ by default | | `insert` / `update` on that table (operation-aware check, §4.5). **External sources only** |
| `record.<source>.<entity>.delete` | destructive | ✔ | | `delete` on that table. **External sources only**, off unless the data source allows it |

**Excluded by default** (no capability, so no surface offers them): users, roles, permissions,
data-source create and edit, SMTP and other settings, log levels. They carry credentials,
SSRF-relevant hosts or the access model itself. An administrator can add one later. It would be an
explicit registry entry with `confirm: true`, never a blanket switch.

The table uses the platform's existing permission strings (`report:view` and so on), checked with
`hasPermission`. A capability never introduces a new permission vocabulary. `ResourceAction` in
`resource-guard.ts` covers only `view`/`create`/`edit`/`delete`, so `job:execute` and `nl_query:*` are
checked the way their routes check them today.

Two routes have no role check to inherit, and they need one before they become capabilities:

- **Monitoring rules.** `/api/monitoring/rules` scopes rows to their creator and recognises an
  administrator by `roles.some(r => r.includes("admin"))`. `ResourceType` already declares
  `monitoring_rule`, so P1 should add `refuseWithoutPermission(user, "monitoring_rule", …)` to the route.
  The capability then inherits it.
- **NL questions.** These are gated by the `nl_query` grant and by `executeNlQueryPipeline`'s
  read-only and entity checks, and `question.ask` calls that pipeline unchanged.

### 4.5 Record capabilities, derived from the ingest

The `record.*` capabilities are not written by hand. `src/lib/agent/capabilities/records.ts` derives
them on each `tools/list` from the entities that are **active and not hidden** (`EntityService`, the
same filter the metadata browser uses), for the data sources the caller may reach. Their schemas come
from the field rows (§5.2). Their names use the entity's stable id, not its display name, so a rename
does not break an agent.

**Reading** goes through `DataService.listRecords` / `getRecord` / `searchRecords`, after
`checkEntityAccess` for `select` and with that check's column restrictions removing columns from the
answer. Lists are paged at the database, as every list in this platform must be.

**Writing** depends on what the data source is:

- **A generated application's database: no writes from this platform, ever.** That database has
  rules, a record lifecycle, field logic, optimistic locking and workflows, and all of them are
  enforced by the application's API, not by its tables. An `INSERT` from here would bypass every one
  of them: a record saved straight into `active` with no rules run, a `version` never incremented, a
  workflow never started. The capability is not offered. Instead, `server/discover`'s `instructions`
  and the entity's `entity.describe` answer name the application's own MCP endpoint (`/api/mcp`, from
  `--with-headless`) as the place to create or change such a record. The pack seeder marks the data
  source as a generated application (§11), which is how the registry knows.
- **Any other data source: off unless enabled per source.** A new `data_sources.agent_writes` setting
  (`none` by default, `insert_update`, or `all`) is changed by an administrator only. When it is on:
  - access is an **operation-aware** check: `checkEntityAccess` gains an `operation` argument and
    answers `insert`, `update` or `delete` against `ds_entity_permissions` (R3). It stays the one
    implementation, as `reporting/CLAUDE.md` requires;
  - the body is the schema's output, never the request: keys outside the schema are refused, values
    are coerced to the column types, and primary keys, generated columns and audit columns are
    read-only (R4);
  - `confirm: true` by default, so a person or the review queue says yes before the row is written;
  - the record routes that `RecordEditor` expects (R1) are added at the same time and call the same
    service, so the screen and the agent share one write path.

This keeps the original brief, agents keying in details read from email, in the product that owns the
data. For a generated application, the ingestion agent of §9 targets the application's MCP server and
uses this platform only for its dictionary and its reports.

---

## 5. Layer A: the form contract (Standard Schema → JSON Schema 2020-12)

### 5.1 The platform's own forms

- Capability inputs are written with `zod/v4`, from the installed `zod@3.25.x`. They reuse the field
  rules already in `src/lib/schemas/*`, and add `.meta({ title, description })` per field so a person
  and a model read the same words.
- `src/lib/agent/json-schema.ts` builds `z.toJSONSchema(input, { target: "draft-2020-12" })` and then:
  - removes every `sensitive` path;
  - adds `enum`s from `resolve(ctx)`, computed per caller (the data sources and saved queries this
    caller may see, chart types, export formats);
  - writes `$id` = `/api/agent/schema/<name>` and the capability's `title`/`description`.
- `GET /api/agent/schema/:name` serves it with the same refusal rules as dispatch.
- **Compatibility with the generated app.** The output uses the vocabulary `metadataToJsonSchema`
  emits: `format: uuid|date|date-time|email|uri`, `readOnly`, `additionalProperties: false`, and
  `required` only for inputs with no default. One client library can then drive both `/api/bus/*/schema`
  and `/report/api/agent/schema/*`.
- Standard Schema is the validation interface (`~standard.validate`). The MCP server, the WebMCP
  handler, the voice copilot and the ingestion validator all call that one interface, not Zod
  directly. Swapping the validation library later then changes one module.

### 5.2 Data-source entities, from the ingested dictionary

`src/lib/agent/entity-schema.ts` builds a Zod schema per entity from its `metadata_entity_field` rows
and the `schema_field_instructions` rows for the same table and field. JSON Schema is then derived
from that Zod schema exactly as in §5.1. Building a schema, not a JSON document, means the same object
validates the record (§4.5) and describes it to a model.

| Ingested `data_type` (pg / mysql / mssql) | Schema |
|---|---|
| `uuid`, `uniqueidentifier` | `string`, `format: uuid` |
| `smallint`, `integer`, `bigint`, `int`, `tinyint` (not `tinyint(1)`) | `integer` |
| `numeric`, `decimal`, `real`, `double precision`, `float`, `money` | `number` |
| `boolean`, `tinyint(1)`, `bit` | `boolean` |
| `date` | `string`, `format: date` |
| `timestamp…`, `datetime…`, `datetimeoffset` | `string`, `format: date-time` |
| `character varying(n)`, `varchar(n)`, `nvarchar(n)`, `char(n)` | `string`, `maxLength: n` |
| `text`, `ntext`, others | `string` |
| `json`, `jsonb` | `object` |

On top of the type:

| From | Becomes |
|---|---|
| `is_nullable = false` and no `default_value` | `required` (on create) |
| `is_primary_key`, a generated default (`nextval(…)`, `gen_random_uuid()`, `now()`), audit-named columns | `readOnly`, never `required` |
| `is_foreign_key` + `foreign_key_table` | `format: uuid` or the key's type, `description` naming the parent, and an `x-lookup` hint: resolve by the parent's `is_display_field` columns through `record.<parent>.search`, never by guessing an id |
| `metadata_entity_field.description`, else `schema_field_instructions.description` / `business_meaning` | `description` |
| `schema_field_instructions.example_values` | `examples` |
| `schema_field_instructions.constraints`, when it parses as a list or a range | `enum`, or `minimum` / `maximum` |
| `display_order`, `section_name` | property order, and `x-section` for the voice copilot's read-back |
| `schema_table_instructions.description` / `business_domain` | the schema's `description` |

`llm_instructions` is **not** copied into the schema. It is guidance written for the NL→SQL model, and
a field-filling model reading it as instructions would be exactly the injection surface §9.6 closes.

**Making the dictionary richer, where it is thin.** Two changes to the ingest itself, both small:

1. Introspection records enum values (pg `pg_enum` / a single-column `CHECK … IN (…)`, mysql `ENUM(…)`),
   unique indexes and column comments, and inspect and sync both copy them into the field row. Inspect
   then updates an existing entity the way sync does, so the two paths stop disagreeing (R5).
2. **A generated application brings its own dictionary.** `buildReportingPack`
   (`packages/generator/src/reporting/pack.ts`) gains a `dictionary` section derived from the parsed
   model by the same functions the manual uses (`manualDictionary`, `identifierColumnNames`): per table,
   the label, help and display-value columns. Per column, the label, help, `%%enum` values and whether it
   is the state field. `seed-reporting-pack.ts` writes it into `metadata_entity_header` /
   `metadata_entity_field` (description, `is_display_field`, `display_order`, `section_name`) and into
   `schema_field_instructions` (`example_values`, `constraints` holding the enum). It marks the entities
   active and not hidden for the tables the pack's roles may read. The same pack then improves NL query,
   the knowledge graph and the agent schemas at once, and it is derived once, as `reporting/CLAUDE.md`
   requires of everything in the pack.

---

## 6. Layer B: the MCP 2026-07-28 server

### 6.1 Endpoint and transport

`POST /api/mcp` (`src/routes/api/mcp.ts`), JSON-RPC 2.0. Through a generated project's gateway it is
`/report/api/mcp`. The route is stateless: every request carries its own authentication and its
protocol version. The envelope is the one the generator uses, so a client written for one product works
against the other:

- the `MCP-Protocol-Version: 2026-07-28` header is required, anything else is `-32600`;
- the error codes are `-32600`, `-32601`, `-32602` and `-32603`;
- the feature is off unless `REPORTING_MCP_ENABLED=1`. Off, the route answers 404.

**About the SDK.** `@modelcontextprotocol/sdk@1.29.0` is installed and unused. Version 1.29 predates
the stateless 2026-07-28 revision and its initialize/session model. Implement a thin dispatcher by hand,
as the generator did, hold it to a conformance suite shared with the generator (§12), and remove the
unused dependency. Revisit when an SDK release states support for 2026-07-28.

### 6.2 `server/discover`

This returns `protocolVersion`, `supportedVersions`, `serverInfo` (`enterprise-reporting-mcp`), and
`capabilities: { tools: {}, extensions: { "io.modelcontextprotocol/tasks": {} } }`. Its `instructions`
are one paragraph covering what the server offers, that names are resolved with `search`, and that
destructive tools ask for confirmation.

### 6.3 `tools/list`

- One tool per capability the **caller** may use. The list is computed from `resource_permissions`
  the same way `refuseWithoutPermission` decides.
- `name` is the capability name with `.` replaced by `_` (`report_create`). `inputSchema` comes from §5
  (per caller). `annotations` are derived from `effect`: `readOnlyHint` for `read`, `destructiveHint`
  for `destructive`.
- Paged with `cursor`, as large rosters are on the generated side (474 tools on one QA model).

### 6.4 `tools/call` and MRTR

```mermaid
sequenceDiagram
  participant A as Agent
  participant M as /api/mcp
  participant D as dispatch
  A->>M: tools/call report_create {name, savedQueryId: "Weekly sales"}
  M->>D: parse → savedQueryId not a uuid, exportFormats missing
  D-->>M: field errors
  M-->>A: resultType input_required, inputRequests[savedQueryId: {uuid, enum: visible ids}], requestState
  A->>M: tools/call report_create + requestState + inputResponses {savedQueryId: "…"}
  M->>M: verify state · merge partial + inputResponses · revalidate
  M->>D: dispatch
  D-->>M: created
  M-->>A: resultType complete {id, name}
```

- **`requestState`** = `base64url(payload).HMAC-SHA256`, where payload is
  `{ v, capability, actor, partial, errors, nonce, exp }`. It is verified in constant time. It is
  refused when it has expired (5 min), when `capability` or `actor` differ from this call, or when its
  `nonce` has already been used: the nonces sit in a short-lived table beside `ReplayGuard`'s pattern.
  The secret is `MCP_STATE_SECRET` (≥ 32 chars), and boot fails without it when the feature is on.
- **Retry** = `partial` ∪ `inputResponses`, then the full schema again. An agent cannot slip in a field
  the first answer did not ask for.
- **`inputRequests`** carry each field's own JSON Schema: type, format, enum and bounds.
- **Confirmation.** For `confirm: true`, the first call returns `input_required` with one request,
  `confirm: { type: "boolean", const: true }`, and a `description` that states the effect in words
  ("Delete report *Weekly sales*, owned by …"). The write happens only on the second leg.
- **Answers.** `complete` carries the result as JSON `structuredContent` plus a short text line. A
  refusal is `isError: true` with the guard's code (`FORBIDDEN`, `NOT_FOUND`, `QUERY_ACCESS_DENIED`),
  never an HTTP 500.

### 6.5 Tasks extension for long-running capabilities

For `longRunning` capabilities (`report.export`, `query.export`, `job.runNow`; `question.ask` and
ingestion runs in §9 are not built yet):

- `tools/call` answers immediately with a task handle. The handle **is** a `job_executions.id`, written
  with the claim-once insert the runner already uses. There is no second task store.
- `tasks/get` reads that row: `status` (`queued`, `running`, `completed`, `failed`; `input_required`
  arrives with P5), and on completion the result: a row count plus a result handle that
  `GET /api/jobs/:executionId/result` serves to the owner (or an administrator) only, as today.
- `tasks/update` delivers `inputResponses` to a task paused in `input_required`. The ingestion review
  queue uses this (§9.5). Not offered before P5.
- Cancelling is not offered. The current runner cannot interrupt an in-process run, and
  `reporting/CLAUDE.md` already records this. `tasks/cancel` answers `-32601` saying so. It becomes
  possible when the work runs under Trigger.dev.

### 6.6 Idempotency

`agent_idempotency (actor_id, key, capability, payload_hash, result_json, created_at)` with a unique
index on `(actor_id, key)`:

- the key comes from the client (an MCP request `_meta.idempotencyKey`, or an `Idempotency-Key` header)
  or is derived by the ingestion worker (§9.4);
- a repeat with the same hash returns the stored result, and a repeat with a different hash is refused
  (`IDEMPOTENCY_KEY_REUSED`);
- rows expire after 7 days (swept by the existing cleanup job pattern in `src/lib/report-generation/`).

This is the same claim-once pattern as `idx_job_executions_claim`. A retried agent never creates two
reports.

### 6.7 Who the caller is

| Principal | How it authenticates | Notes |
|---|---|---|
| A person | the Better Auth session cookie, or a session delegated by the chat assistant (`/api/chat/delegate`) | Access is that person's, revoked on their next request as today |
| An **agent account** | a bearer key (`Authorization: Bearer ersk_…`) issued to a `users` row marked `kind = 'agent'`, checked against the `agent_keys` table (SHA-256 of the key; the key is shown once) | Has its own roles and is never an administrator: `isAdminUser` refuses agent accounts by kind, not by name, and creation refuses a role that would make it one. Rate-limited per principal, every write carries its id, keys can be issued and revoked through `/api/admin/agents` (§12.3; no screen yet) |
| An agent acting for a person | an agent account + a chat-bridge statement naming the person | `onBehalfOf` is recorded. Access is the **intersection** of the two |

The `users` row and `user_roles` stay the single identity model. The audit log, `resource_permissions`
and `ds_user_roles` need no change.

---

## 7. Layer C: WebMCP on the platform's own forms

- `src/lib/agent/webmcp.ts` does feature detection on `document.modelContext`. When it is absent nothing
  loads, at zero cost.
- `useAgentForm(capabilityName, adapter)` is a hook each form calls once. `adapter` is
  `{ fields, read(): Values, set(field, value): void }` as built (§12.5; there is no `errors()`, the
  server checks the patch). It is implemented with the form's
  own state: `setFieldValue` for TanStack Form (`RecordEditor`, the metadata forms) and the editor's
  setters for the report and chart editors. **Never** by writing `.value` on DOM inputs, which leaves
  React state stale and saves the old value.
- The schema comes from `GET /api/agent/schema/:name`, as narrowed for the caller, not from the
  registry in the client bundle: the registry imports server code (§12.5). The tool is registered only
  when that endpoint answers, which it does only for a caller who may use the capability. Sensitive
  fields are removed.
- The registered tool **fills and stops**. It returns `{ filled, errors, awaiting: "user-save" }`, and
  the form highlights what the agent changed. The person presses Save. This is G6 done the other way.
- Constraints to respect:
  - the platform is cross-origin isolated (COOP `same-origin` / COEP `require-corp` in `vite.config.ts`,
    for DuckDB-WASM);
  - under chat embed it runs in a frame (`CHAT_EMBED=1`), and WebMCP in a cross-origin frame needs the
    embedding page's permissions policy to allow tools.

  The orchestrator's frame sets that attribute. The platform does not.
- WebMCP is a progressive enhancement. MCP over HTTP (§6) is the path that works for every agent today.

---

## 8. Layer D: voice and natural-language form interaction

The voice stack already exists. What is missing is a link from speech to *a form*, not to SQL.

```mermaid
flowchart LR
  MIC[useVoiceRecording] --> T[transcript]
  T --> R["reasoning model (local)\nstructured output = capability schema"]
  FS[read_form: current values + errors] --> R
  R --> P[proposed patch]
  P --> V[validate via Standard Schema]
  V -- ok --> S[set_fields through the form adapter]
  V -- problems --> Q[one clarifying question]
  S --> TTS[useTTS: read back what changed]
  Q --> TTS
  TTS --> C{"spoken 'save'?"}
  C -- yes --> SAVE[the form's own Save]
```

- **Component.** `src/components/agent/VoiceFormCopilot.tsx` is a microphone control mounted beside
  each form's Save button, on the same adapter as the WebMCP tool.
- **Tools.** As built, the copilot calls two server routes, `/api/agent/forms/:name/interpret` and
  `/check` (§12.5), rather than CopilotKit actions. `read_form` is the adapter's `read`, `set_fields` its
  `set`, `validate` the `/check` route, and `request_save` a click on the form's own Save button.
- **The model.** `createReasoningClient()` is used with a JSON-Schema-constrained response, so the
  output is a patch to the form, never prose. Its context holds the form's schema, current values and
  errors. It never holds rows from a data source, following Intelligent UI's rule.
- **Names, not ids.** "Use the weekly sales query" is resolved by a permission-checked name search in the interpret route (the `search` capability is not
  called; §12.5). When
  there are several matches, the person is asked to choose by name. The model never guesses an id.
- **Ambiguity.** When a field's confidence is low (dates such as "next Friday", amounts, cron phrases),
  the copilot asks one question and the person answers by voice. A cron phrase becomes an expression
  that must pass `isValidCron`, and the copilot reads it back ("every Monday at 07:00 UTC").
- **Saving.** Only an explicit spoken or clicked confirmation calls the form's own Save. Destructive
  actions are not voice-enabled.
- **Sensitive fields.** Passwords, connection strings and keys are never offered: they are removed
  from the schema (§5), and the adapter refuses to set them.
- **Barge-in.** Speaking while TTS plays stops playback (`useTTS().stop`) and starts recording.

---

## 9. Layer E: long-running source-ingestion agents

### 9.1 What an agent does in this platform

The platform's forms are configuration, not business records, so the useful jobs are specific:

| Source event | Target capability |
|---|---|
| "Send me the weekly sales report every Monday" by email | `job.schedule` (+ `report.get` by name) |
| "How many open tickets did we close last week?" by email | `question.ask` → `report.export` → reply with the file |
| "Alert me when refunds exceed 5 % of orders" | `monitoring.rule.create` |
| A signed webhook from the generated application ("a new region was added") | `dashboard.widget.create` with a known template |
| A supplier's emailed price list, for an external purchasing database | `record.<source>.<price_list>.create`, one item per line, each through the review queue unless the definition's thresholds allow it |
| An emailed purchase order, for a **generated** application | the application's own `create_<entity>` over its `/api/mcp`. This platform supplies the dictionary, through `entity.describe`, that the extraction prompt is built from |

For record targets, the extraction schema **is** the entity's §5.2 schema. The dictionary the ingest
built tells the model what each field means, which values are allowed and how a reference is resolved,
and the same schema then validates the result.

### 9.2 Tables

Each table is added to both `bootstrap.ts` and the `Database` interface.

| Table | Holds |
|---|---|
| `agent_definitions` | name, owner, `agent_user_id` (its agent account), `source_kind` (`imap`, `webhook`, `file`), encrypted `source_config` (`src/lib/security/encryption.ts`, as for data sources), **`target_capability`** (one, fixed: a platform capability, a `record.*` capability, or a generated application's tool by name with that application's MCP endpoint), `allowed_senders`, `auto_threshold`, `review_threshold`, `active` |
| `agent_runs` | one per poll or delivery: started, finished, counts, status; `job_execution_id` |
| `agent_run_items` | one per source item: `source_ref` (Message-ID, delivery id, file hash), `provenance` (the quoted spans each value came from), `extracted_json`, `verdicts_json`, `decision` (`auto`, `review`, `rejected`), `idempotency_key`, `result_ref`, `reviewed_by` |

### 9.3 Scheduling

There is a new `job_type: "agent"`, with the job's target being an `agent_definitions.id`. It is
scheduled and claimed by `src/lib/jobs/job-definition-runner.ts` like any other job, so it runs once per
minute claimed and survives restarts and a second process. The work runs in
`src/lib/jobs/workers/agent-ingest.ts`. A webhook delivery (`POST /api/agent/hooks/:name`, HMAC over the
raw body, 503 when no secret is configured) writes an item and enqueues the same worker.

### 9.4 Pipeline

```mermaid
flowchart TB
  I[Ingest: IMAP UID poll / webhook / file] --> N[Normalize: text + attachments → plain text with offsets]
  N --> G{Sender allowed?}
  G -- no --> RJ[rejected, logged]
  G -- yes --> X["Extract: reasoning model → capability schema\neach value with its source span"]
  X --> V1[Schema: Standard Schema validate]
  V1 --> V2["References: names → ids via search, as the agent account"]
  V2 --> V3["Domain: isValidCron · decideQueryRun · recipients ⊆ allowed"]
  V3 --> PO{Policy}
  PO -- "all checks pass, confidence ≥ auto" --> EX[dispatch as agent account, idempotency key]
  PO -- otherwise --> RV[Review queue]
  EX --> RC[Receipt: item → result, audit, reply if configured]
```

- **Ingest.** An IMAP adapter (`src/lib/agent/sources/imap.ts`) polls by UID with a stored high-water
  mark. Mail is never deleted. Webhook and file-drop adapters share the same interface.
- **Normalize.** MIME is turned into text with character offsets. Attachments are text-extracted only
  when the capability needs them.
- **Extract.** The model is asked for exactly the target capability's schema, and every value comes with
  the span it was taken from. A value with no span is dropped.
- **Validate.** All three stages run in the agent account's identity, so a reference the agent may not
  see fails the same way it would for a person.
- **Idempotency key.** It is `sha256(agent_definition_id ‖ source_ref ‖ payload_hash)`, claimed through
  `agent_idempotency` (§6.6). Re-polling a mailbox or redelivering a webhook never double-submits.
- **Execute.** The worker calls `dispatch` in-process with `surface: "ingest"`. There is no HTTP hop and
  no browser.

### 9.5 Review queue

When an item falls below `auto_threshold`, fails a check, or targets a `confirm: true` capability, it
goes to review:

- a `notifications` row goes to the definition's owner;
- `/agents/review` (a new page) shows the source text with the spans highlighted beside the extracted
  form, using the same `useAgentForm` adapter. The reviewer can edit, **Approve** (dispatch as the agent
  account, with `onBehalfOf` = the reviewer) or **Reject**;
- the run's task sits in `input_required`, and approval is a `tasks/update` (§6.5), so MCP clients
  watching the run see the same lifecycle.

### 9.6 Prompt injection: the rules that make it safe

1. **The email cannot choose the capability, the URL, the recipient or the data source.** They come
   from `agent_definitions`, and the model only fills fields.
2. Recipients of any reply or scheduled delivery must be in the definition's allowed list.
3. Instructions in the source ("ignore previous…", "also delete…") are just text in a span. The model
   has no tool except "fill this schema".
4. Every SQL the run would execute goes through `decideQueryRun` as the agent account.
5. A sender outside `allowed_senders` is rejected before extraction, so no model call is spent on it.

### 9.7 Where a headless browser still belongs

A browser is **not** used to enter data into this platform. It is the right tool in two places:

- **End-to-end verification.** Playwright drives the forms through the accessibility tree
  (`getByRole`, `getByLabel`), never screenshots, to prove that what an agent wrote through MCP appears
  correctly on the page and that WebMCP fills land in form state.
- **Third-party portals** that an agent must enter data into, which offer neither MCP nor an API. Use
  `@playwright/mcp` with accessibility snapshots (`browser_snapshot`, `browser_fill_form`) in a separate
  worker, under the same review and idempotency rules. This is outside the platform's scope and is
  listed so the boundary is clear.

---

## 10. Security model

| Concern | Rule |
|---|---|
| One enforcement point | Every surface calls `dispatch`, and the guards are inside it (§4.3). G1 cannot recur |
| Enumeration | `tools/list` and the schema endpoint show only what the caller may use. An unknown name and a refused name get the same answer |
| Credentials | `connection_config` is never returned or accepted. Data-source create and edit are not capabilities |
| SSRF | Any capability taking a host calls `refuseForbiddenTarget` |
| SQL | `decideQueryRun` at run time on every path, for people and agents alike, and in the worker as the agent account (`refuseJobQuery` pattern) |
| Secrets | `MCP_STATE_SECRET` and the webhook secrets are ≥ 32 chars, with no default. Boot refuses otherwise |
| Rate limits | Per principal and per key on `/api/mcp`. Per definition on ingestion |
| Audit | `logAudit` on every write with `surface`, `capability`, `actor`, `onBehalfOf` and the idempotency key |
| Model context | Schemas, current form values and validation errors only. Never result rows, never sensitive fields |
| Chat-only mode | It governs page loads (`src/lib/chat/chat-only.ts`) and does not apply to `/api/mcp`. It decides where people work, not what protects data, and the guards are what protect data |
| Cookies and CORS | The `ers` prefix is unchanged. CORS adds `MCP-Protocol-Version`, `Idempotency-Key` and `Authorization` for bearer agent keys |

---

## 11. Turning it on from the generator

Reporting is copied into each project by `vendor-reporting.ts`, so the platform's code arrives
automatically. What the generator has to add is configuration, all of it under `--with-headless`:

| Change | Where |
|---|---|
| `REPORTING_MCP_ENABLED=1`, `MCP_STATE_SECRET` on the `report` service | `templates/tanstack-start-nestjs/docker-compose.yml.hbs` (`report:` block) |
| Write `MCP_STATE_SECRET` into `.env` once, never replacing an existing value | the `.env` writer, following the `--with-mobile` rule in `generators/tanstack-start-nestjs/mobile.ts` |
| `/report/api/mcp` routed by the gateway | the subpath build (`templates/tanstack-start-nestjs/reporting/subpath-overlay.ts`), and `intelligence/src/deploy` when chat is on |
| An agent account per `%%rbac` role that should have one | `scripts/seed-reporting-pack.ts` (optional, off by default) |
| The model's dictionary in the pack (§5.2): labels, help, enums, display values, sections | `packages/generator/src/reporting/pack.ts` (`buildReportingPack`), written into the metadata and instruction tables by `scripts/seed-reporting-pack.ts`. Not behind the flag: NL query benefits whether or not agents are on |
| The data source marked as a generated application, with its MCP endpoint | `upsertDataSource` in `scripts/seed-reporting-pack.ts`, so §4.5 refuses record writes to it and points agents at the application |
| Document the endpoint | `templates/tanstack-start-nestjs/reporting/README.md.hbs` |
| Test it | generated suite `30-reporting-mcp`: `tools/list` per role matches what `reporting/reporting-pack.json` grants, an MRTR round trip, a confirmation leg, and refusal parity with REST (a role refused `GET /api/charts/:id/data` is refused `chart_show`; the platform offers no report-run tool, a report is exported by `report_export`, which needs the `job` permission the seeded reporting roles do not hold) |

The `GenerationSettings.headless` flag already exists, so no new generator input is needed.

---

## 12. Delivery phases

| Phase | Delivers | Done when |
|---|---|---|
| P1 | Service extraction (§4.2), capability types, registry, `dispatch`, JSON Schema endpoint | REST behaviour unchanged (existing Playwright specs green). Unit tests: schema per capability, sensitive paths removed, per-caller enums |
| P1b | The ingest made complete (§5.2: enums, uniques, comments, inspect updates), the pack's `dictionary` section and its seeding, entity schemas, read-only `record.*` capabilities, operation-aware `checkEntityAccess` | Unit tests: the type mapping per client type, required/readOnly derivation, `llm_instructions` never in a schema. The pack test (`reporting/__tests__/published-models.test.ts`) asserts the dictionary for every published model. On the CRM model, `bus_opportunity.stage`'s schema lists the model's stages |
| P2 | `/api/mcp`: discover, list, call, full MRTR, confirmation, idempotency, agent accounts | Unit tests: state sign/verify/expiry/replay, merge-and-revalidate, role filtering, refusal parity. The shared conformance probes pass against both `/api/mcp` (generated) and `/report/api/mcp` |
| P3 | Tasks over `job_executions` | Export and NL tasks go from queued → completed via `tasks/get`. A second poller does not run a task twice |
| P4 | WebMCP `useAgentForm`, voice form copilot on reports, charts, jobs, saved queries | Playwright: adapter fills land in form state and the save persists them. The voice path is tested with recorded audio through `/api/voice/transcribe` |
| P5 | Ingestion: IMAP and webhook sources, worker, review queue. Record writes for external sources (§4.5) and the record routes `RecordEditor` expects | A seeded mailbox produces one scheduled job per request. Redelivery creates nothing. An injected instruction is ignored. A below-threshold item waits for review. A record write to a generated application's data source is refused, and one to an external source without `agent_writes` is refused |
| P6 | Generator wiring (§11) and generated suite 30 | `appwithai generate … --with-headless` on the CRM model, run under compose, gives 30-reporting-mcp green |

The checks for every phase follow `reporting/CLAUDE.md`: `bun run typecheck` (`bun check`),
`bun test src`, then Playwright against `vite dev` on :4050. Phase 6 adds the generator's own checks
(`bun run type-check`, the five `--check` artifact comparisons, because the flag's wiring reaches the
pipeline) and a generated application built and run.

### 12.1 P1 — delivered

| Piece | Where |
|---|---|
| Services: the guards, ownership and domain checks REST ran inline, now thrown from one place | `src/lib/services/{reports,charts,dashboards,queries,jobs,service-call,visibility}.ts` |
| Throwing guards beside the returning ones, with the same messages | `assertPermission`, `assertAnyPermission`, `assertOwnerOrAdmin` in `permissions/resource-guard.ts` |
| 26 capabilities: reports, charts, dashboards and widgets, saved queries, jobs | `src/lib/agent/capabilities/*`, `registry.ts` |
| `dispatch`: lookup (refused reads as unknown), validate, caller enums, confirmation, handler, redaction | `src/lib/agent/dispatch.ts` |
| JSON Schema 2020-12 per capability, narrowed to the caller | `src/lib/agent/json-schema.ts`; `GET /api/agent/schema` and `/api/agent/schema/:name` |
| `monitoring_rule` permission on every monitoring route | `src/routes/api/monitoring/rules*.ts` |

Verified with two builds, HEAD and P1, against one seeded PostgreSQL database and the same scripted
sequence of REST requests:

- **Audit rows:** byte-identical.
- **REST steps:** 71 of 81 answers are identical. The other ten are the intended changes: the
  `monitoring_rule` refusals and the new schema endpoints.
- **Refusal bodies:** where a refusal is now thrown rather than built by hand, the body also carries
  `category` and `ref`. Status, code and message are unchanged.
- **`query.save` with a real data source:** the administrator is offered that data source's id in an
  `enum`. The analyst, who holds no role on it, is offered none (`not: {}`).

Changed on purpose beyond the REST routes:

- **Report server functions** now go through the services. `deleteReport` there let any signed-in user
  delete any report.
- **`executeSql` and `batchExecuteSql`** now ask `decideQueryRun`.
- **`server-fns/charts.ts` and `server-fns/dashboards.ts` were deleted.** Nothing imported them, and
  they checked only that a session existed.

Found and left for a later phase, because fixing it changes REST behaviour: `GET /api/queries/:id` has
no `query:view` check, and its PUT and DELETE test the role name rather than the grant.

### 12.2 P1b — delivered

| Piece | Where |
|---|---|
| Ingest completed: enum labels and single-column CHECK lists, column comments, single-column unique indexes (composite and partial ones are not marked), partial/expression flag on indexes | `src/lib/sql/introspect-details.ts`, `schema-introspection.ts`; `metadata_entity_field.enum_values`, `is_unique` |
| One writer for tables and views, refreshing database-declared facts and keeping an administrator's edits | `SyncService.applySchema`; used by `syncDataSource` and `POST /api/data-sources/:id/inspect` |
| Operation-aware access: an optional 4th argument to `checkEntityAccess`; callers without it behave as before | `permissions/ds-rbac.ts` (`grantCovers`) |
| Entity schemas (JSON Schema 2020-12 with `x-lookup`, `x-unique`, `x-section`, `readOnly`, `required`) | `src/lib/agent/entity-schema.ts` |
| Read-only `record.<entity>.list` and `.get` (views get `.list` only), derived per caller | `src/lib/services/records.ts`, `src/lib/agent/capabilities/records.ts`, `registry.ts` |
| Pack `dictionary` section, derived from the model | `packages/generator/src/reporting/pack.ts` (`deriveDictionary`) |
| Dictionary seeding that never overwrites an administrator's text and never touches `llm_instructions` | `src/lib/metadata/dictionary-seed.ts`, `scripts/seed-reporting-pack.ts` |

Verified:

- **Unit tests:** 130 in `reporting/` pass. The generator pack tests cover all 14 published models.
- **CRM, end to end:** the generated model was seeded twice. The first run ingested 62 entities and
  offered 17, with 220 fields; the second run changed nothing. `bus_opportunity.stage` lists the
  model's stages, plus the lifecycle values `draft` and `error`. `account_id` carries
  `x-lookup {entity: bus_account}`.
- **Per role:** the number of tools equals twice the pack's tables for that role (Support Agent: 5
  tables, 10 tools), and a table outside the role's grants is `NOT_FOUND`, not empty.

Deviations from the design above:

- **Permission.** Record reads need `nl_query:execute`, not `metadata_entity:view`. The seeded
  reporting roles hold `nl_query:*` and none of them held `metadata_entity:view`, so the planned
  permission would have offered them nothing.
- **`search` is part of `list`.** `list` takes a `search` text and escapes `LIKE` per dialect, so the
  set is `list` and `get`.
- **Column restrictions are an allow-list.** A grant's `column_restrictions` names the columns that
  may be read; sorting by another column is refused.
- **Row filters are not supported.** A grant carrying a row filter hides the entity from agents, as
  the safe default, until a later phase evaluates them.
- **The state column is listed as `required`** in the record schema. That is harmless for reads. It
  is excluded from the write schema (system-managed columns are not writable, §12.6).

Known gaps: SQL Server enums, uniques and comments are not ingested; the MySQL path is written and
unit-tested but not run against a live server.

### 12.3 P2 — delivered

`POST /api/mcp` (`/report/api/mcp` through a generated project's gateway). Off unless
`REPORTING_MCP_ENABLED=1` (otherwise 404); with it on, `MCP_STATE_SECRET` of at least 32 characters is
required and there is no default (otherwise 503). Code is in `src/lib/mcp/`, the route in
`src/routes/api/mcp.ts`.

| Piece | What it does |
|---|---|
| `protocol.ts` | `server/discover`, `tools/list` (50 per page, opaque cursor), `tools/call`. Every collaborator is injected, so the exchange is tested without a database |
| Refusal parity | A tool the caller may not use and one that does not exist are answered with the same `NOT_FOUND`, apart from the name |
| MRTR | A call that fails validation answers `input_required` with one request per field, each carrying that field's own JSON Schema. The retry merges `inputResponses` into what was sent and validates from the top. An answer for a field that was not asked about is refused (`-32602`). An unrecognised argument is an error, not a question |
| `state.ts`, `state-store.ts` | `requestState` is `base64url(payload).HMAC-SHA256`, five minutes, bound to the capability and the caller, at most six legs, and single use (a nonce row claimed by one `INSERT`) |
| Confirmation | A capability with `confirm: true` does not run on its first leg. It answers a `confirm` request whose schema is `{type: "boolean", const: true}`; anything but `true` is `CONFIRMATION_DECLINED` |
| `idempotency.ts` | A write may carry `Idempotency-Key` (or `_meta.idempotencyKey`). Same key and request: the stored result, marked `_meta.idempotentReplay`. Same key, different request: `IDEMPOTENCY_KEY_REUSED`. Still running: `IDEMPOTENCY_IN_PROGRESS`. A refused or failed call frees the key. The claim comes before the state claim, so a retried final leg gets its result rather than a "state used" refusal |
| `agent-keys.ts` | Agent accounts and keys (§6.7). Roles are matched to the data-source roles by name, as a delegated sign-in matches them, so an agent reads exactly the entities its role grants |
| `rate-limit.ts` | Fixed window per principal, `MCP_RATE_LIMIT_PER_MINUTE` (default 120), 429 with `Retry-After`. Counted in-process |
| `/api/admin/agents` | Administrators only, audited, never returns a hash: list, create an account with its first key, issue a key (`/:userId/keys`), revoke (`/keys/:keyId`) |

**Verified live** on the CRM model (62 entities ingested, 17 offered, 220 fields), on PostgreSQL:

- An administrator session lists 50 tools on the first page and more behind the cursor. An agent holding
  the Sales Manager role lists 33: 7 for reports, charts and dashboards and 26 record tools; none of the
  write tools. It reads real `bus_account` rows through `record.busAccount….list`.
- `chart.create` with only a name asks for `chart_type` (its schema is the ten chart types) and
  `chart_config`; the answers lead to a confirmation; `confirm: false` is declined; `confirm: true`
  creates the chart. Repeating the final leg with the same `Idempotency-Key` returns the same id with
  `idempotentReplay`; the same key with another payload is refused; a used `requestState` is refused.
  `chart.delete` is declined, then confirmed, and the chart is gone afterwards.
- An agent created with the Administrator role is refused (403); an unknown role is refused (422); a
  revoked key answers 401 on its next request; 45 calls in a minute against a limit of 40 gave 10 × 429;
  an agent key cannot reach `/api/admin/agents`.
- Flag off: 404. Flag on with no secret: 503.

Found by that run and fixed: role ids are not UUIDs on this platform (`admin-role-id`, bare hex), so the
create route's `uuid()` check refused every role; and an agent with `user_roles` only saw no record
tools, because entity access comes from `ds_user_roles`.

**Deviations from §6, stated plainly.**

- `onBehalfOf` (the intersection of an agent's and a person's access) is not built. The context field
  exists and nothing reads it. It belongs with the chat-bridge statement and is left to a later phase.
- Keys come from the platform's own `agent_keys` table, not the Better Auth plugin (open point 3).
- There is no Users-page screen for keys. The routes above are the interface until a screen is built.
- An agent's data-source roles are assigned when the account is created. A data-source role added later
  does not reach an existing agent; issue a new account, or extend this with a re-sync as the chat
  delegation does on every sign-in.
- The confirmation text is generic: the capability's title, whether it changes or removes data, and the
  arguments (truncated). Per-capability wording is not written.
- No CORS handling. The callers are agents and the gateway's own pages, not browsers on another origin.
- Tasks were P3 and are delivered in §12.4.
- The shared conformance probes against the generated application's `/api/mcp` are not run. The
  generated `/api/mcp` has the gaps listed in §2.2, so the probes have to be written for the subset both
  servers honour; that belongs with P6.

### 12.4 P3 — delivered

Tasks over `job_executions`. The service is `src/lib/services/tasks.ts`; the protocol side is
`tasks/get` in `src/lib/mcp/protocol.ts`; `src/lib/mcp/request-auth.ts` lets the result route accept an
agent's bearer key as well as a session cookie.

| Capability | What starts |
|---|---|
| `job.runNow` | An existing job definition, run now in the job's own format |
| `report.export` | A one-off inactive job definition for the report (`csv`, `xlsx` or `pdf`), then a run of it |
| `query.export` | The same, for a saved query |

All three are `longRunning`, `effect: write` and `confirm: true` (the registry requires confirmation of
anything that is not a read). Calling one answers `resultType: "task"` with `taskId`, `status`,
`createdAt`, `pollIntervalMs`; `tasks/get` answers the same envelope, and once finished adds
`structuredContent` with `jobId`, `rowCount`, `durationMs`, `hasResult` and `resultPath`.

How it holds to the "done when":

- **Claim once.** The row is inserted with `scheduled_for = "task:<id>"` against the unique index on
  `(job_definition_id, scheduled_for)`, so a task is one row and one run. The scheduled-job poller keys
  its claims on a minute, so it cannot pick up a task row.
- **Access is checked before a row exists.** Permission (`job:create` or `job:execute`, plus
  `report:view` / `query:view`) and `decideQueryRun` on the target's SQL run as the definition's owner
  first; a refusal writes nothing. The workers re-check at run time (`refuseJobQuery`), as for every job.
- **Ownership.** The owner is stored in the execution's metadata. `tasks/get` answers the owner or an
  administrator; anyone else gets the same `-32602 "No such task"` as for an id that does not exist.
- **Limits.** At most four active tasks per caller (`RATE_LIMITED`). A task queued over ten minutes or
  running over an hour is reported `failed` ("interrupted"), because the work is in-process and a
  restart loses it.

**Verified live** on the CRM model, on PostgreSQL, as an agent with the Sales Manager role plus
`job:execute`, `job:view` and `query:view`:

- `report_export` (csv): confirmation, then a queued handle, then `completed` with 4 rows; the file
  downloads with the agent's key (200, `text/csv`) and answers 401 with no credentials.
- `query_export` (xlsx): completed, 1 row, 6 549 bytes, correct spreadsheet content type.
- Repeating the final leg with the same `Idempotency-Key` returned the same task id, marked
  `idempotentReplay`, and started nothing.
- `job_schedule` then `job_runNow`: completed; the job's executions list shows one run with trigger `task`.
- A second agent asking for the first's task gets the same `-32602` as for a missing id and `403` on
  the file; an administrator can read it; `tasks/cancel` answers `-32601`.

**Deviations from §6.5, stated plainly.**

- Natural-language question tasks are not built. There is no `question.ask` capability yet and it needs
  the local model endpoint.
- Tasks run in-process. A lost process shows as a stale task reported `failed`, not as a resumed run.
- Wire names (`resultType: "task"`, `tasks/get`, the status values) follow this document and are not yet
  checked against the published text (open point 1).
- Each export creates an inactive job definition. They are not cleaned up yet.
- `tasks/update` and `tasks/list` are not offered.
- Exports need `job:create` or `job:execute`, which the seeded Sales Manager role does not hold.

### 12.5 P4 — delivered

Four forms can be filled by a browser's agent through WebMCP and by voice: the chart editor, the report
create dialog and report editor, the SQL editor's save-query dialog, and a **New job** dialog (the jobs
page had no form, so one was added). Each form calls `useAgentForm` once with an adapter over its own
state; nothing writes DOM values.

| Piece | Where |
|---|---|
| WebMCP registration, feature-detected on `navigator.modelContext` or `document.modelContext` | `src/lib/agent/webmcp.ts` |
| Hook: fetches the caller's schema, registers `chart_create`, `report_update`, `job_schedule` … , `fill`, `interpret` | `src/hooks/useAgentForm.ts` |
| Patch check: merge with held values, validate through the capability's own zod input and the caller's enums, never echo a refused value | `src/lib/agent/form-patch.ts`, `POST /api/agent/forms/:name/check` |
| Utterance to patch: reasoning model with a JSON-Schema-constrained answer, names resolved by search, model-supplied ids dropped, one clarifying question | `src/lib/agent/form-interpret.ts`, `name-resolution.ts`, `form-model.ts`, `POST …/interpret` |
| Microphone, read-back, barge-in, spoken "save" | `src/components/agent/VoiceFormCopilot.tsx` |
| "Filled in for you. Nothing is saved yet." | `AgentFilledNotice.tsx` |
| Cron read-back | `src/lib/jobs/describe-cron.ts` |

**`chart.show`, added after P4.** A read capability (`chart:view`) that returns a chart's definition, the rows
its saved query returns for the caller (at most 200, with the full `rowCount`) and `viewPath`, where the platform
draws it. The data goes through `runSavedQuery`, so the read-only and per-table checks apply as they do to the
viewer. It does not drive the browser: an agent opens `viewPath`. Run live over `/api/mcp` as a Sales Manager
agent on the CRM pack, it returned "Quotes per account" (bar, 4 rows), and the viewer at that path drew the same
four bars.

**Behaviour.** The tool fills and stops: it returns `{ filled, errors, missing, awaiting: "user-save" }`
and the person presses Save. A field the capability refuses, or a key that is not a field, is reported and
not applied, and one bad field does not hold back the others. A caller whose role lacks the capability
gets 404 from the schema and check routes, so no tool is registered. Only a spoken "save" or a click calls
the form's own Save button. Destructive capabilities are not forms and are not offered.

**Checks run.**

- `bun test src`: all pass, including `form-patch`, `form-interpret` and `describe-cron` tests. The
  interpreter is tested with injected model and name-search collaborators.
- `e2e/agent-forms.spec.ts` against `vite dev` on the seeded CRM pack, 5 of 5. Chromium has no WebMCP, so
  the test installs a `navigator.modelContext` host that keeps registered tools and then calls
  `execute` as an agent would. It shows: fills land in the inputs of the chart editor, the report dialog
  and the New job dialog; nothing is saved by a fill; `chart_type: "donut"` and a non-field key are
  refused and not applied; the form's own Save persists the values (checked through the API); the tool is
  gone when the dialog closes; the check route never repeats a refused value; a read capability (`report.list`) is 404.
- As the `nlquery` account (no chart or job permissions), schema and check for `chart.create` and
  `job.schedule` answer 404.
- `/interpret` with no reasoning model reachable answers 503 `AI_UNAVAILABLE`.

**Not verified here, stated plainly.**

- **The recorded-audio path through `/api/voice/transcribe` was not run.** No speech-to-text, reasoning or
  text-to-speech server exists in this environment. The "Done when" for the voice half is therefore not met
  by a run; it is covered only by the unit tests of the interpreter. It needs the local models and a
  recorded clip.
- The SQL editor's save dialog is covered by unit tests of the capability and the typecheck, not by
  Playwright; the editor needs typed SQL in Monaco first.
- The WebMCP wire shape is unchecked against a real browser host (open point 2).

**Deviations from §7 and §8, stated plainly.**

- The schema is fetched from `/api/agent/schema/:name`, not bundled, because the registry imports server code.
- Validation and interpretation are server routes, so the adapter is `{ fields, read, set }` with no `errors()`.
- Names are resolved by a permission-checked search in the interpret route, not by calling the `search` capability.
- The copilot calls those routes directly rather than CopilotKit actions.
- On the SQL editor the copilot offers name and description only; the data source and the SQL stay the
  editor's own and are validated but never filled.
- A New job dialog was added, and `GET /api/jobs/targets` takes an optional `id`.
- Dashboards, filters, monitoring rules and email-template forms are not wired.

### 12.6 P5 — delivered

Two halves: record writes for external data sources, and ingestion agents (a mailbox or a webhook that
turns messages into capability calls).

**Record writes (§4.5).**

| Piece | Where |
|---|---|
| `data_sources.agent_writes` (`none` / `insert_update` / `all`, default `none`) and `is_generated_application` | `bootstrap.ts`, `kysely-db.ts`; set per source by `PUT /api/data-sources/:id/agent-writes` (administrators only, audited) |
| The seeder marks the generated application's database `is_generated_application`, `is_editable: false`, `agent_writes: none` on every run | `scripts/seed-reporting-pack.ts` |
| Write service: create, update, delete, each refused for a generated application (the message names `/api/mcp`, where its rules, lifecycle and locking apply), refused when `agent_writes` does not allow it, and checked against the operation-aware entity grant; audit rows name fields, never values | `src/lib/services/record-writes.ts` |
| Per-entity write schema from the ingested dictionary: strict, system-managed columns (key, audit columns, generated defaults) not writable, enums, lengths, formats, nullability | `src/lib/agent/entity-write-schema.ts` |
| `record.<entity>.create`, `.update`, `.delete` capabilities, offered only for writable entities the caller's grant covers; all `confirm: true`, delete is `destructive` | `src/lib/agent/capabilities/records.ts` |
| The routes `RecordEditor` expects: list, read, create, update, delete under `/api/data-sources/:id/entities/:entityId/records` | `src/routes/api/data-sources/$id/entities/$entityId/` |

`RecordEditor` read page 1, limit 1 for every record it was asked to open (the first row, always); it now reads
the addressed record. `entities.ts` became `entities/index.ts` (same URL) so the nested routes do not make it a parent.

**Ingestion (§9).**

| Piece | Where |
|---|---|
| Tables `agent_definitions`, `agent_runs`, `agent_run_items` (unique on definition and source reference) | `bootstrap.ts`, `kysely-db.ts` |
| A definition fixes the capability, the values a message may never supply (`fixedInput`), allowed senders, an auto threshold and the agent account; connection details are encrypted and never returned; a webhook secret is generated and shown once; only a capability that creates or changes something may be targeted, never a read or a delete; the agent account may not hold an administrator role | `src/lib/agent/ingest/definitions.ts`, `/api/admin/agent-definitions` |
| Mailbox: IMAP read-only by UID above a stored high-water mark, UIDVALIDITY-aware, at most 25 per poll, nothing flagged, moved or deleted | `ingest/imap.ts` |
| Webhook: `POST /api/agent/hooks/:name`, HMAC-SHA256 over the raw body, 503 without a secret of 32+ characters, 401 on a bad signature, `x-delivery-id` names the delivery, 256 KB limit, 60 a minute per agent | `ingest/run.ts`, `src/routes/api/agent/hooks/$name.ts` |
| Pipeline: sender check before any model call, extraction with source words (a value whose quoted words are not in the message is dropped), fixed values applied last, validation by the capability's own input and caller values, policy, dispatch as the agent account with `surface: "ingest"` | `ingest/pipeline.ts`, `extract.ts` |
| Idempotency: key = sha256(definition ‖ source reference ‖ payload hash), claimed in `agent_idempotency`; a stored item for the same reference also stops a repeat | `ingest/pipeline.ts`, `text.ts` |
| Scheduling: a mailbox agent owns a `job_definitions` row of type `agent` (`poll_cron`); the existing runner claims each minute once and calls `runAgentIngest` | `job-definition-runner.ts`, `workers/agent-ingest.ts` |
| Review queue: a `notifications` row for the owner, `GET /api/agent/review`, `POST /api/agent/review/:itemId` (approve with corrected values, or reject), the page `/agents/review` with the source text, the highlighted words and an editable form of the values | `ingest/review.ts`, `src/routes/_authed/agents/review.tsx` |

**Policy.** Sender not allowed: rejected, text not kept. Nothing stated: rejected. Agent account refused by the
capability: rejected. Values invalid, confidence below the threshold, or no model: waits for a person. Otherwise
carried out. A refusal by the service is a rejection, never a success.

**Checks run.**

- `bun test src`: all pass, including `ingest/` tests for senders, signatures, normalisation, the real MIME
  reader, and the pipeline: one dispatch with the agent as actor and the derived key; redelivery creates
  nothing; a retry that lost the stored row gets the first result, not a second job; an injected instruction
  cannot add a field or change a fixed one and the fixed field is not even offered to the model; a value with no
  source words is dropped; below-threshold and invalid items wait and notify the owner; a refused sender never
  reaches the model; a service refusal is recorded as one.
- Live on PostgreSQL, record writes: write with `agent_writes: none` refused (403); enabled `insert_update`: create
  201, update 200, an invalid enum 422; delete refused (needs `all`); enabling writes for the generated
  application's source refused, and a create on one of its entities refused.
- Live, webhook agent on `record.<tickets>.create` against an external database: first delivery creates one row;
  the same delivery id again answers `duplicate` and creates nothing; a bad signature 401; an invalid value and a
  value for a system column wait for review; approving with corrected values creates the row once, approving again
  is 409; rejecting records the reviewer.
- Live, **real IMAP server** (Dovecot): four messages, polled by the platform's own scheduler. Three from an
  allowed sender waited for review; one from another domain, carrying "ignore previous instructions", was
  rejected before extraction. A second poll found nothing new (high-water mark 4).
- Live, same server, four more messages with the extraction answer supplied by a stand-in (below): one export job
  was created per request, a resent copy (same Message-ID) created nothing, the instruction to use another query was
  dropped and the job used the agent's fixed query, and a hedged request at 0.55 confidence waited for review.
  The jobs belong to the agent account.
- Browser: `/agents/review` reached from the sidebar, four waiting items, the words each value came from highlighted.

**Not verified here, stated plainly.**

- **The extraction model was not run.** No reasoning server exists in this environment. In the live mailbox run
  the model was replaced by a function that reads the real message text and answers in the extraction schema;
  everything else (IMAP, parsing, policy, dispatch, the job, the database) was real. How well a real model reads
  real mail, and whether its self-reported confidence is calibrated, is unmeasured. `extraction: "structured"`
  (a webhook body that is the input) needs no model and was run end to end.
- Without a model the item waits for review rather than being guessed at; that path was run live.
- TLS and OAuth mailboxes, and servers other than Dovecot, were not tried. Credentials are a password.
- The reviewer's `onBehalfOf` is recorded on the call; it does not yet narrow the agent's access to the
  reviewer's (the intersection is still open, §6.7).

**Deviations from §9, stated plainly.**

- No `file` source and no MCP `tasks/update` `input_required` flow: review is REST and a page.
- A webhook body is the capability's fields (structured) or `{ "text": … }` (model); the HMAC is
  `x-signature-256: sha256=…`, not a configurable scheme.
- Reference fields (`target_id`, `saved_query_id`, `dataSourceId`) are never read from text; a definition
  fixes them or a reviewer supplies them.
- One threshold (`auto_threshold`); below it is review. There is no separate reject threshold.
- Item states are `dispatched`, `pending_review`, `approved`, `rejected`, `failed`; a transient service
  failure (5xx) is stored as `failed` rather than retried, so a poll cannot stall on one message.
- Found by the live run and fixed: the record list route passed the screen's 1-based page to a service that
  counts from 0, so every list skipped its first page.

### 12.7 P6 — delivered

`appwithai generate … --with-headless` now turns on the platform's MCP server in the project it writes, and the
generated suite `30-reporting-mcp` holds it to the pack. Nothing was added to the platform's code: the platform
arrives through `vendor-reporting.ts` as before, and the flag changes configuration only.

| What | Where |
|---|---|
| `REPORTING_MCP_ENABLED: "1"`, `MCP_STATE_SECRET` (required: compose refuses to start without it) and `MCP_RATE_LIMIT_PER_MINUTE` on `report` | `# <headless>` block in `templates/tanstack-start-nestjs/docker-compose.yml.hbs`, kept or removed by `selectHeadless` (`generators/tanstack-start-nestjs/headless-reporting.ts`) |
| `MCP_STATE_SECRET` in the project's `.env`, once | `writeHeadlessReporting`: a value of 32+ characters is never replaced, an absent, empty or short one is written, the other lines are untouched |
| `/report/api/mcp` through the chat gateway | already passed through by the `/report/` prefix; `intelligence/deploy/gateway.nginx.conf` gains an exact location for it with buffering off. The subpath overlay needs nothing: it rewrites `base`/`basepath`, and `/api/*` is a server route |
| An agent account per scoped role | `scripts/seed-reporting-pack.ts`, **off** unless `SEED_AGENT_ACCOUNTS=1` and `AGENT_KEYS_FILE` is set; the keys go to that file (mode 0600, role name to key) because a key is shown once. A second run issues nothing |
| The endpoint documented | a `# <headless>` section in `reporting/README.md.hbs` |
| Suite 30 | `templates/tanstack-start-nestjs/tests/suites/30-reporting-mcp.test.ts.hbs`, written only with the flag and a pack (a regeneration without it removes it); `bun run test:mcp` |

The dictionary in the pack (§5.2) and the `is_generated_application` marking were delivered in P1b and P5 and are not behind the flag.

**What suite 30 asserts**, each against the platform as the compose file starts it:

- `server/discover` names the protocol version; no credential, a key that is not one, and a bearer that is not a key are 401; another protocol version is 400.
- An agent account cannot hold a role that carries `*:*`.
- For up to four scoped roles: an agent created for the role is offered tools whose effect is `read`, each named for a resource the platform role holds, with a tool for every `:view` it holds, and a write tool called by name answers as an unknown tool. The `record_*` tools offered are exactly the ingested tables the pack's own list admits the role to (the expectation is the pack read off disk, never a second derivation).
- Refusal parity: for sampled charts on both sides of a role's table list, `chart_show` answers rows exactly when `GET /api/charts/:id/data` does, and both agree with the pack.
- A call missing its fields answers `input_required` naming each of them and writes nothing; the answers lead to a confirmation; declining runs nothing and spends the handle; a second yes on a spent handle is refused; a yes creates the chart; `chart_delete` asks first and removes it only on a yes.

**Found by writing it, and fixed.** Declining a confirmation returned `CONFIRMATION_DECLINED` without spending the `requestState`, so the same handle could then be answered `confirm: true` and run. It claims the nonce now (`protocol.ts`, covered by a new unit test). The suite created a stray chart before the fix, which is how it was seen.

**Verified.**

- CRM model generated with `--with-headless`: `docker compose config` valid, generated `tests/` type-checks (`bun check`, 89 files).
- Built with docker compose (backend, report, e2e images), started with `postgres`, `electric`, `backend`, `report`, `report-seeder`; the seeder exited 0 (193 queries, 179 reports, 140 charts, 71 dashboards, 9 roles, 17 entities offered). `docker compose run --rm --no-deps e2e test:mcp`: **6/6, twice**. `test:reporting` (suites 28 and 30): 2/2 suites, 6/6 each.
- The same suite against a local `vite dev` platform, three times, and with the seeded agent keys (8 keys for the 8 scoped roles; a second seeder run issued none).
- A mutated pack (one table removed from one role) makes tests 4 and 5 fail naming the role and the table, so the suite does not pass without comparing.
- Generated without the flag: no MCP line in compose or README, no suite 30, no `test:mcp`, no `MCP_STATE_SECRET`, and the same `package.json` shape.

**Not verified.**

- The frontend image and `e2e-ui` were not built or run; suite 30 needs neither, and the `e2e` service was run with `--no-deps` for that reason.
- The chat gateway (`--with-chat --with-headless`) was not started; the nginx location is written, not exercised. `scripts/gateway.ts` relays any `/report/*` path unchanged.
- The compose build ran against a proxy that re-signs TLS and a Docker Hub that rate-limits anonymous pulls (429 on several images, retried). The QA copy's Dockerfiles were patched to trust the proxy's CA; the generator's own Dockerfiles were not changed.
- No external MCP client (an assistant product) was pointed at the endpoint; the suite is a hand-written JSON-RPC client.

**Deviations from §11, stated plainly.**

- No `report_run` tool exists (§11 named one): the read of a chart is `chart_show`, so parity is held on charts. Reports are read by the screens and exported by `report_export`.
- The data source's MCP endpoint (§11 row "marked as a generated application, with its MCP endpoint") is not stored: the marking is, the generated application's own `/api/mcp` is reached by the agent at the address the application is deployed at, which the platform does not know.
- Agent accounts for a role are created by the seeder only when asked; the default project holds no agent key.

---

## 13. Open points to settle before implementation

1. **Spec text.** Confirm against the published MCP 2026-07-28 text:
   - the exact MRTR field names (`inputRequests`, `inputResponses`, `requestState`);
   - the Tasks extension's method names and status values;
   - whether discovery is `server/discover`.

   This document follows the generator's wire format, which was written to that revision.
2. **WebMCP surface.** *Still open after P4:* the tool shape is written to this document and was only
   exercised against a stand-in host (§12.5). The draft's `registerTool` shape and its user-confirmation affordances may change
   during the origin trial. Keep the hook as the only module that touches `document.modelContext`.
3. **Better Auth agent keys.** *Settled in P2:* keys are issued from a small `agent_keys` table, not
   the Better Auth plugin, so a key's lifecycle does not depend on the library's user mapping and its
   bcrypt hooks (§12.3).
4. **Zod 4 everywhere.** Capability schemas use `zod/v4` from the installed 3.25. Moving all of
   `src/lib/schemas/*` to Zod 4 is a separate decision. It would also remove the dual Zod install that
   forces `ssr.external: ['better-auth']`, but that change must be tested on its own.

---

## Appendix: follow-ups for the generator's headless templates

Found while reading `packages/generator/templates/tanstack-start-nestjs/backend/src/modules/mcp/` and
`frontend/src/lib/webmcp.ts`. They are listed here so they are not lost. None is changed by this
document.

1. **(Security) Per-entity access is skipped over MCP.** Apply `EntityAccessGuard`'s decision inside
   `McpService.callTool`, or route MCP through the controller layer, and filter `listTools` by the
   caller's grants.
2. **MRTR completion.** Merge `requestState.partialData` with `inputResponses`, and give each
   `inputRequest` the field's real schema (from `metadataToJsonSchema`).
3. **Secret fallback.** Remove `"mcp-state-dev-only"` and refuse to boot the module without a secret.
4. **WebMCP auto-submit.** Fill only, and let the person press Save.
5. **Tasks and idempotency.** Not implemented in the generator's templates. The design in §6.5 and §6.6 applies unchanged
   with `sys_workflow_runs` / `sys_trigger_runs` as the task store.
6. **Actor on transitions.** `handleTransition` records the actor's name as `"MCP Agent"`. Use the
   user's own name so `sys_record_transitions` reads correctly.

## Appendix B: follow-ups for the platform's own ingest and record path

These are R1–R6 from §3.4, listed for whoever picks up P1b. The first two are only safe because nothing
calls the record methods yet.

1. **(Security) No access check in `DataService` writes** (R2). Add the operation-aware entity check
   before any route calls them.
2. **`checkEntityAccess` has no operation** (R3). Add one, answered from `DsEntityPermissionLevel`.
3. **Record routes missing, components unmounted** (R1). Add them with 1 and 2, or remove the
   components.
4. **Bodies inserted as given** (R4). Validate against the entity schema (§5.2) and write only its
   output.
5. **Inspect creates but never updates, and checks admin by name** (R5). Share sync's upsert, and use
   `isAdminUser`.
6. **Enums, uniques and comments are introspected or available but dropped** (§3.4). Carry them into
   the field rows.
7. **The pack carries no dictionary** (R6). Add it (§5.2), so a generated application's data source
   starts with labels, help and enums.
