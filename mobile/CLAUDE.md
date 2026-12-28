# CLAUDE.md

Guidance for AI coding agents working in this repository.

## What this is

A local-first mobile AI agent platform. The device runs a real PostgreSQL (PGlite + pgvector),
its own memory, its own knowledge index and the agent runtime; the server stays authoritative and
the phone holds a scoped subset. The agent answers business questions from **live service data**,
procedure questions from **cited knowledge**, and says plainly when it has neither.

TypeScript (strict) monorepo on Bun 1.5.0 (runtime, workspaces and package manager; no Node, npm or pnpm), plus a Kotlin Android shell.
Example domain: shipping/logistics.

## Authority — read this before designing anything

`local_ai_agent_platform_architecture_v3.md` (~6.3k lines) is the **canonical specification**, not
background reading. Resolve every design question in this order and stop at the first answer:

1. Spec **Part 0** — invariants, standards, Definition of Done (lines 19–164). Non-negotiable.
2. Spec **Part III** (scaffolding, line 5141+) and **Part IV** (playbooks, line 6161+). Normative.
3. Spec **Part II** (architecture reference §1–148, line 165+). Reference.
4. `ADR/` records accepted after the spec's date.
5. Pinned upstream docs for the exact installed versions.

Never resolve a decision from model priors or another project's conventions when a source above
answers it. If reality (an installed API, a device limit, a measured result) contradicts the spec:
**stop, write an ADR** (`ADR/NNNN-title.md` from `ADR/0000-template.md`), then implement — this is
protocol **P-7**. Twenty ADRs already record such divergences; read them before assuming the spec's
snippets compile as written:

| ADR | Divergence from the spec |
|-----|--------------------------|
| 0001 | spike results: sync proven against a fake shape server; device measurements still open |
| 0002 | `HeuristicModel` serves turns when no native LLM bridge is present |
| 0003 | ESLint flat config, not the spec's `.eslintrc` |
| 0004 | `AppError.cause` needs an explicit override |
| 0005 | PGlite `dataDir` is always a string |
| 0006 | default embedder is `hashing-384-v1`, not bge-small-en |
| 0007 | `ContextPlanner.plan` takes an explicit third argument, `PlanScope` (I-7/I-8) |
| 0008 | the device UI is React on CopilotKit's headless hooks over a local AG-UI agent, not RN |
| 0009 | Electric Cloud is winding down (Databricks); the Electric sync service is self-hosted (proposed) |
| 0010 | tenant/subject come from a verified JWT: new `packages/auth` adapter (`jose`), `Authenticator` port, no default `AUTH_MODE` |
| 0011 | devices never call Electric: they request shapes by name via an authenticating proxy route in agent-api, which builds the predicate and HMAC-binds handles |
| 0012 | sensitive device columns are sealed (AES-GCM, `FieldCipher` port) under a Keystore-wrapped key; backups closed; sealed columns can never appear in a SQL predicate |
| 0013 | Android sign-in is authorization code + PKCE in the system browser; refresh token Keystore-wrapped, never in JS; tenant read (not verified) from the access token on the device |
| 0014 | AppWithAI app + Enterprise Reporting as dictionary-driven connectors (read-only until 0017 and 0018 added the person's own writes), read as the person via signed delegation by verified e-mail (`MOBILE_BRIDGE_SECRET` app, `CHAT_BRIDGE_SECRET` reporting) |
| 0015 | `AUTH_MODE=appwithai`: the generated app's own session checked at its `/api/me`; one-origin `deploy/` recipe; browser device key; configurable agents |
| 0016 | application answers are A2UI surfaces (CopilotKit 1.91 `@copilotkit/a2ui-renderer`) built from tool results in the Application Dictionary's terms; a button asks the next question, actions are listed never pressed |
| 0017 | a record can be edited from the phone: Edit opens the application's own form, saved as the person through a separate write path (`/api/v1/data/update`, `writes` operations) no tool or model can reach; per-field speech |
| 0018 | the person can press a record's action buttons (confirmed), add a record, choose a reference and open reports from the phone, through ADR-0017's write path; still no tool or model writes, and no delete |
| 0019 | each window, report, chart and dashboard has a switch in its own product deciding whether it is on the phone, off by default; the products enforce it on a session marked as the phone's |
| 0020 | an answer drawn as cards shows no wording; text only where no card layout can be drawn (warnings and failed lookups stay) |
| 0021 | a Pending button beside every list (sent to the person or their role, or in a status they move, with the note), and Send and Mark as done on a record, through ADR-0017's write path |

Code comments cite invariant IDs (`// I-5: …`) and ADR numbers. Keep that habit.

## Commands

```bash
bun install                      # required first; node_modules is not committed

bun run qa                           # all 13 gates, in order — the shippability check (~2 min)
bun run qa --fast                    # 11 gates; skips Robolectric + the browser suite (~25s)

bun run typecheck                    # tsc -p tsconfig.json, zero errors required
bun run lint                         # eslint --max-warnings 0 + scripts/check-deps.ts
bun run test                         # unit tests (fakes only), 28 files / 341 tests
bun run test:int                     # integration: real PGlite; server suites need DATABASE_URL
bun run test:e2e                     # device app in Chromium (builds the bundle itself)
bun run test:android                 # the shell's Kotlin under Robolectric (Gradle, JVM) — ~90s
bun scripts/check-kotlin.ts   # Kotlin type-check gate; no script alias
bun run eval:rag                     # retrieval recall/MRR floor (Part II §108)
bun run eval:agent                   # grounded/scoped/disclosed behavior (Part II §109)

bun run dev:api                      # Agent API + fixture shipping upstream on :8787 (AUTH_MODE defaults to dev here only)
bun run dev:web                      # device app on :5173
bun run dev:gateway                  # service gateway
bun run build                        # = bun run build → apps/web/dist

bun run migrate                      # apply server migrations (needs DATABASE_URL) + parity guard
bun run migrate:check                # parity guard only, no database
bun run gen:migrations               # regenerate the mobile migration bundle
bun run gen:agents                   # regenerate the agent package bundle
bun run seed                         # seed data
```

Server-dependent suites **skip themselves** without `DATABASE_URL`, so the whole sweep runs on a
laptop with nothing installed. To run everything:

```bash
DATABASE_URL=postgres://user:pass@localhost:5432/agent bun run migrate && bun run qa
```

Copy `.env.example` for config; every knob (model runtime, embedding model/dim, timeouts, context
budget) is env-driven through `loadConfig` in `@lap/shared-kernel`.

`.github/workflows/ci.yml` runs the same gates on push and PR, with a `pgvector/pgvector:pg16`
service so the server suites actually execute. Keep the two in step: a gate added to
`scripts/qa.ts` belongs in CI too.

## Layout

```
packages/                 15 packages
  agent-domain/     pure types + ports, ZERO workspace deps, no node: imports. testing/ holds Test* fakes
  shared-kernel/    config, clock, ids, logger, tokens, withTimeout, resilience (retry/circuit)
  agent-runtime/    DefaultAgentRuntime + ConversationStateMachine — orchestration
  context/          ContextPlanner + ContextManager (evidence pack assembly, budget, authority order)
  memory/           DefaultMemoryManager (recall, observe, conflict resolution, enrichment)
  rag/              DefaultRagService, chunker, embedders (Hashing/Remote/Fallback)
  tools/            DefaultToolRegistry + shipping/BusinessDataTool
  policies/         DefaultPolicyEngine + policy packs
  channels/         ChatChannelAdapter, VoiceChannelAdapter — one runtime, one conversation
  local-store/      PGlite adapter: PGliteAgentStore, repositories, live queries, generated migrations
  sync/             Electric adapter: ElectricSyncStore, HttpShapeTransport, HttpSyncPusher, network monitor
  model-runtime/    LanguageModel adapters: llama.cpp / ONNX / Remote / Heuristic / Fallback, prompt + proposal
  speech/           Asr/Tts bridges + energy VAD
  auth/             Authenticator adapters (ADR-0010): JwtAuthenticator (jose + JWKS), DevHeaderAuthenticator,
                    createAuthenticator/loadAuthConfig; testing/ holds TestIssuer for server tests
  agent-core/       COMPOSITION ROOT — buildPlatform(), agent package loader, generated agent bundle
services/           agent-api (+PgServerStore), service-gateway (+connectors), rag/memory/ingestion
apps/web/           the device app: esbuild bundle, PGlite assets copied locally, platform bootstrap,
                    copilot/ (CopilotKit provider + LocalRuntimeAgent, ADR-0008), ui/ (React .tsx)
apps/android/       Kotlin shell (WebView host, bridges); jvm-test/ Robolectric; typecheck/ AndroidX stubs
infrastructure/     postgres/migrations (6), pglite/migrations (6), electric/shapes.ts (7 synced tables)
agents/             agent packages — config only, no code: shipping-information, yard-operations,
                    personal-secretary. Each has agent.yaml + prompts/ + rag/ + policies/;
                    shipping-information also carries tools/ and schemas/
scripts/            qa, check-deps, check-kotlin, check-android-tests, migrate, gen-*, seed
tests/              integration/, eval/, e2e/, support/ (fake Electric shape server)
ADR/                architecture decision records — the only way the spec changes
```

Dependencies point **inward only** and `scripts/check-deps.ts` fails the build otherwise. The rule
table lives in that script — read it before adding an import:

- `agent-domain` imports nothing (no workspace packages, no `node:*`, no SDKs).
- Use-case packages (`agent-runtime`, `context`, `memory`, `rag`, `tools`, `policies`) may import
  `agent-domain` and `shared-kernel` only. `channels` may also import `agent-runtime`.
- Adapters (`local-store`, `sync`, `model-runtime`, `speech`, `auth`, `services/*`) implement ports and may
  import infra SDKs — but **only their own**: `@electric-sql/pglite` → `local-store`,
  `@electric-sql/client` → `sync`, `jose` → `auth`, `pg` → server services (never under `packages/`).
- Only `apps/*` and `agent-core` wire concrete adapters together.

## Invariants (the constitution)

Each has enforcing code; violating one breaks a gate, not just a convention.

| ID | Rule | Enforced by |
|----|------|-------------|
| I-1 | Storage behind ports; SDK types never leak past adapters | `scripts/check-deps.ts` |
| I-2 | Server is authoritative; device writes go to an outbox, never straight to truth | migration parity guard, sync tests |
| I-3 | Memory / Knowledge / Live Data / Context stay separate stores | schema + repositories |
| I-4 | Runtime orchestrates; the model **proposes**, policy + tools **dispose** | `DefaultAgentRuntime`, `DefaultToolRegistry` re-checks permission at execution |
| I-5 | Authority ordering: live > synced cache > knowledge > memory > model priors | context packer drops lowest authority first |
| I-6 | No hallucinated business facts; ungrounded answers are refused | runtime citation check, `eval:agent` |
| I-7 | Every tenant-data query filters `tenant_id`; shape predicates validate UUIDs | repositories, `infrastructure/electric/shapes.ts` |
| I-8 | Memory scoping is explicit (agent/tenant/subject) | memory queries + policy packs |
| I-9 | Every external call has timeout + typed error + fallback; no unbounded awaits | `withTimeout`, `FallbackModel`, circuit breaker, lint rule |
| I-10 | `EMBEDDING_DIM` and `DEFAULT_EMBEDDING_MODEL` single-sourced in `agent-domain/src/constants.ts`; retrieval filters on `model_name` | constants + generated migrations |
| I-11 | Deterministic and versioned: prompts/policies/tools are versioned, migrations append-only | turn records `session.versions` |
| I-12 | No secrets in agent packages | package loader rejects credential-shaped fields |
| I-13 | Offline is a mode, not an error | local RAG + business cache + disclosure |

## Conventions

- **Errors**: never throw strings (lint-enforced). Use `AppError` with a kind from the taxonomy
  (`validation | not_found | unauthorized | policy_denied | timeout | unavailable | conflict |
  internal`) and cite the invariant: `AppError.of("validation", msg, { invariant: "I-7" })`.
  Fallible operations return `Result<T>` at package boundaries; throw only for programmer errors.
- **Async**: wrap every I/O await in `withTimeout(fn, ms, label)`. No floating promises.
- **Types**: `strict`, plus `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`,
  `noImplicitOverride`, `verbatimModuleSyntax`. Optional properties are spread conditionally
  (`...(x === undefined ? {} : { x })`) rather than assigned `undefined`. `any` is an error outside
  scripts/services/tests. Type-only imports must use `import type`.
- **Imports**: ESM everywhere; relative imports carry the `.js` extension. Cross-package imports use
  `@lap/*` (mapped in `tsconfig.json` paths and `vitest.aliases.ts`).
- **SQL**: parameterized only; never interpolate user data. Migrations are append-only and numbered.
  Electric shape predicates are the one place a literal reaches SQL — they validate UUIDs and escape
  text first (`infrastructure/electric/shapes.ts`).
- **Naming**: `snake_case` in SQL, `camelCase` for values, `PascalCase` for types. Ports are nouns
  (`MemoryManager`); adapters are `<Tech><Port>` (`PGliteAgentStore`, `ElectricSyncStore`).
- **TODOs** need an owner tag: `// TODO(agent): … see Playbook P-2`.

## Testing

- Every port ships a `Test<Port>` fake in `packages/agent-domain/testing/` (23 of them: `TestLLM`,
  `TestLocalAgentStore`, `TestPolicyEngine`, `TestRagService`, …) plus factories. Unit tests use
  fakes only and live beside the code: `bun run test` collects `packages/**`, `services/**`,
  `infrastructure/**` and `apps/**` `*.test.ts` — the device app's platform layer and the shape
  catalogue are unit-tested too, not only the packages.
- Integration tests in `tests/integration/` use a real ephemeral PGlite and, when `DATABASE_URL` is
  set, real Postgres + pgvector. They run serially (`pool: "forks"`, no file parallelism).
- A new port is not done without (a) a production adapter, (b) a `Test*` fake, (c) unit tests
  through the fake.
- RAG changes require `bun run eval:rag` (recall@4 must hold a 75% floor over the golden set);
  agent-behavior changes require `bun run eval:agent` (8 scenarios covering grounding, provenance,
  refusal, cross-turn context, authority order and the context budget — all must pass).

## Playbooks (Part IV — follow these, don't improvise)

- **P-1 new agent type** → scaffold `agents/<name>/`, fill `agent.yaml` (no secrets), declare tools,
  add `rag/rag.yaml` + knowledge, run `bun run gen:agents`, prove with `eval:agent`.
- **P-2 new tool** → `packages/tools/src/<domain>/<name>.ts` with `name`/`input`/`permission`/`run`;
  business facts go through `RemoteAgentStore.fetchBusinessData` with `withTimeout` and
  `freshness: "live"` provenance; add the permission to the agent's policy pack; register it; test
  that it cannot run unpermitted.
- **P-3 sync a new table** → add it to **both** migration dirs, add a tenant/subject-scoped
  `SyncShapeDef` to `SHAPES` in `infrastructure/electric/shapes.ts` (never a whole table —
  `SYNCED_TABLES` is derived from it, which is what the parity guard checks), subscribe in the sync
  bootstrap, define the conflict policy.
- **P-4 new migration** → next-numbered `NNNN_<change>.sql` in `infrastructure/postgres/migrations/`,
  mirrored in `infrastructure/pglite/migrations/` if synced; vector columns use `EMBEDDING_DIM`,
  never a literal `384`; run `bun run migrate` (or `migrate:check`) and `bun run gen:migrations`.
- **P-5 new model/speech runtime** → implement the port, select it in `pickModel`/the speech factory
  via config, keep the timeout + fallback, validate the 2 GB footprint.
- **P-6 new channel** → adapter in `packages/channels/`, sharing the same runtime and conversation.
- **P-7 conflict with reality** → stop, write the ADR, update the spec section, comment the site.

## Generated files — never hand-edit

- `packages/local-store/src/migrations.generated.ts` ← `infrastructure/pglite/migrations/*.sql`
  (`bun run gen:migrations`)
- `packages/agent-core/src/agents.generated.ts` ← `agents/*` (`bun run gen:agents`)

Both are committed, and CI (plus the first two `bun run qa` gates) fails if they drift from their
sources. Regenerate in the same commit as the source change.

## Known state and traps

- **Android APK is never assembled here.** The shell type-checks against the real Android 15
  framework (Robolectric's `android-all` from Maven Central) and its bridge/recognizer *run* under
  Robolectric — but Google's Maven is blocked and there is no KVM, so resources/manifest/dex are
  unverified. Don't claim an APK builds.
- **Local LLM weights are not built.** `LLM_RUNTIME` selects a native bridge, but without one the
  deterministic `HeuristicModel` serves turns (ADR-0002). That is by design (I-9, I-13), not a stub
  to rip out.
- **Default embedder is `hashing-384-v1`** (ADR-0006), not bge-small-en. Changing the embedding
  model is a migration, not a config tweak (I-10).
- **The two migration directories are not copies.** Parity is enforced column-by-column over the 7
  `SYNCED_TABLES` only; each side keeps what only it needs (`0005_business_cache.sql` on the server,
  `0005_device_state.sql` on the device). Numbering matching across the two is coincidence, not a
  rule — never renumber one to line up with the other.
- **Sync is proven against a protocol-faithful shape server** (`tests/support/electric-shape-server.ts`),
  not against Electric itself. `ADR/0001-spike-results.md` records this and the outstanding device
  measurements (2 GB RAM budget with DB + model + speech simultaneously).
- **PGlite `dataDir`** must always be a string — a directory, `idb://name` in a WebView, or
  `:memory:` in tests (ADR-0005).
- Web Speech does not exist in the Android WebView; `android.speech` is bridged instead.
- **Authentication has no default mode.** `agent-api` and the gateway exit at startup unless
  `AUTH_MODE` is `oidc`, `appwithai` (ADR-0015) or `dev`, and `dev` (self-asserted `x-tenant-id`) is refused when
  `NODE_ENV=production`. `bun run dev:*` set `AUTH_MODE=dev` for you; nothing else does. Server tests
  pass `DevHeaderAuthenticator` or `TestAuthenticator`, or a `TestIssuer` for real JWT paths.
  **Devices never call Electric** (ADR-0011): `ProxiedShapeTransport` requests a shape *by name*
  from `GET /api/v1/shapes/:name`, and `ShapeProxy` builds the predicate from the verified tenant,
  rejects client `table`/`where`, and HMAC-binds handles (`SHAPE_HANDLE_KEY`, required with
  `AUTH_MODE=oidc`). That only holds if Electric is reachable from agent-api alone. `agent-api`
  imports the shape catalogue through the `@lap/electric-shapes` alias. Shapes declare
  `scope: "tenant" | "agent"`; `planShapeSubscriptions` makes one subscription per agent id.
- **Sealed device columns** (ADR-0012): `agent_memory.value`, `conversation_turn.content`,
  `local_business_cache.payload` and `sync_queue.payload` are AES-GCM envelopes (`enc:v1:…`) when the
  device has a key. **Never put one in a SQL predicate, `ORDER BY` or index**, and any new code that
  reads them directly (not through the repositories) must call `openJson`/`openText`. A new sensitive
  column goes in `protectedColumnAad` and the repository, sync writer and recall path together.
- **Network state is measured, not assumed.** `withReachability` wraps the shared `fetch`: a transport failure or 5xx/429 marks the link `degraded` (live data skipped, sync paused) and `watchRecovery` probes `/health` with backoff to restore it. A new HTTP client must use that `fetchImpl`, or the header will say "Online" while it fails.
- **User-scoped memory** is the verified subject's (I-8): the server fills in or enforces `subjectId` for `scope=user`.
- **Edge limits**: `CORS_ALLOWED_ORIGINS` (allowlist; `*` only with `AUTH_MODE=dev`) and per-identity
  token buckets (`RATE_LIMIT_*`) are in-process and per instance; a shared limiter belongs at the edge.
- **Android sign-in and device key code are not device-verified** (ADR-0012, ADR-0013). Robolectric
  runs them against JCE stand-ins because it has no `AndroidKeyStore`. `bun run qa`'s *android kotlin*
  gate reports ok when the compiler jars are absent (it prints "skipped"): a green gate is not proof
  `MainActivity.kt` compiles. Set `KOTLIN_COMPILER_HOME` to a directory with the jars to make it run.
- **Never run two `bun run qa` sweeps at once.** The Robolectric gate shares one Gradle build directory
  (`apps/android/jvm-test/build`), and concurrent runs fail each other with a spurious
  `compileTestKotlin` error that looks like a real regression.

## Definition of Done (§0.2)

Zero TypeScript errors, zero lint warnings, layering intact, generated bundles current, migrations
in parity, `bun run test` green with new behavior covered, every new port has adapter + fake + tests,
every external call path has a timeout/typed error/fallback, no hard-coded embedding dimension, and
public behavior changes reflected back into the spec and/or a new ADR. In practice: **`bun run qa`
passes** (13 gates). Do not report a task finished otherwise.

Baseline: all 13 gates pass on a clean checkout with no `DATABASE_URL` — if a gate is red before
your change, say so rather than absorbing it into your work.

## gstack (REQUIRED — global install)

**Before doing ANY work, verify gstack is installed:**

```bash
_GS=""
for _D in "${GSTACK_ROOT:-}" "$HOME/.claude/skills/gstack" "$HOME/.codex/skills/gstack" "$HOME/.factory/skills/gstack" "$HOME/.kiro/skills/gstack" "$HOME/.config/opencode/skills/gstack" "$HOME/.slate/skills/gstack" "$HOME/.cursor/skills/gstack" "$HOME/.openclaw/skills/gstack" "$HOME/.hermes/skills/gstack" "$HOME/.gbrain/skills/gstack" "$HOME/.copilot/skills/gstack" "$HOME/.gemini/antigravity-cli/skills/gstack" "$HOME/.gemini/skills/gstack" "$HOME/.gstack/repos/gstack"; do
  [ -z "$_GS" ] && [ -n "$_D" ] && [ -d "$_D/bin" ] && _GS="$_D"
done
[ -n "$_GS" ] && echo "GSTACK_OK: $_GS" || echo "GSTACK_MISSING"
```

If GSTACK_MISSING: STOP. Do not proceed. Tell the user:

> gstack is required for all AI-assisted work in this repo.
> Install it:
> ```bash
> git clone --depth 1 https://github.com/garrytan/gstack.git ~/.claude/skills/gstack
> cd ~/.claude/skills/gstack && ./setup --team
> ```
> Then restart your AI coding tool.

Do not skip skills, ignore gstack errors, or work around missing gstack.

Using gstack skills: After install, skills like /qa, /ship, /review
and /browse are available. Use /browse for all web browsing (Aside first, the bundled gstack browser as fallback).
Use the resolved install path above for gstack file paths
(default: ~/.claude/skills/gstack).

The Skill gate in .claude/settings.json runs .claude/hooks/check-gstack.cjs with
Node.js and blocks when it cannot run. If a skill is blocked with "node: not
found", tell the user to install Node.js (https://nodejs.org); if it is blocked
with "Cannot find module ... check-gstack.cjs", the hook file is missing from
this checkout. Do not work around either block.
