# Local AI Agent Platform

A local-first mobile AI agent platform, built to the canonical specification in
[`local_ai_agent_platform_architecture_v3.md`](local_ai_agent_platform_architecture_v3.md).

The device holds a real PostgreSQL database (PGlite + pgvector), its own memory, its own knowledge
index, and the agent runtime. The server stays authoritative; the phone holds a scoped subset. The
agent answers business questions from **live service data**, procedure questions from **cited
knowledge**, and says so plainly when it has neither.

```
apps/web ─────────► the device app: React + CopilotKit chat UI, whole platform in the WebView
apps/android ─────► Kotlin shell: lifecycle, permissions, telecom, native model/speech
packages/ ────────► domain ports, runtime, context, memory, RAG, tools, policies, adapters
services/ ────────► Agent API, service gateway, RAG/memory/ingestion
infrastructure/ ──► server + mobile migrations, Electric shape catalogue
agents/ ──────────► agent packages (config + prompts + knowledge, no secrets)
```

## Quick start

```bash
bun install
bun run build      # build the device app
bun run dev:api                      # Agent API + fixture shipping upstream on :8787
bun run dev:web                      # device app on :5173
```

Open <http://localhost:5173> and ask *"Where is MSCU1234567?"* The first boot creates the device
database, installs the three agent packages and embeds their knowledge locally — after that the
app works with the API stopped.

## What runs today

| Capability | State |
|---|---|
| PGlite + pgvector on device, persisted | working (Node and browser/IndexedDB) |
| Local RAG over agent-package knowledge | working, gated by `bun run eval:rag` |
| Persistent scoped memory, conflict resolution, server outbox | working |
| Live business data with freshness disclosure and offline cache | working (fixture upstream) |
| Chat + voice on one runtime, one conversation | working |
| Speech-to-text / text-to-speech | working — Web Speech in a browser, `android.speech` in the WebView (which has no Web Speech API) |
| Server: PostgreSQL 16 + pgvector | working — migrations, HNSW indexes, server-side vector search, `PgServerStore` |
| Sync round-trip (Postgres → PGlite over HTTP) | working against a protocol-faithful shape server; **not yet against Electric itself** |
| Device write → server (outbox) | working — the queue clears only on server acceptance, and the write is audited |
| Local LLM (Qwen3-0.6B class) | bridge + prompt/decoding path ready; **native library not built** — the deterministic fallback (ADR-0002) serves turns meanwhile |
| Android shell | type-checks against the real Android 15 framework, and its bridge/recognizer **run** under Robolectric (13 tests); the **APK is never assembled** — Google's Maven is blocked here and the container has no KVM for an emulator |

The gaps that matter are recorded in [`ADR/0001-spike-results.md`](ADR/0001-spike-results.md):
the platform has not run on a 2 GB Android device, the RAM budget question — database plus model
plus speech, simultaneously — is still open, and the sync client has been proven against the
shape *protocol* rather than against Electric itself.

## Quality gates

```bash
bun run qa            # every gate below, in order
bun run qa --fast     # skip the browser suite
```

| Gate | What it protects |
|---|---|
| `typecheck`, `lint` | §0.2 — zero errors, zero warnings |
| `check-deps` | §0.5 — dependencies point inward; PGlite/Electric SDKs cannot leak past their adapters (I-1) |
| `migrate --check-only` | I-2 — every synced table exists on both sides with matching columns |
| `test` | §0.8 — every port exercised through its `Test*` fake |
| `check-kotlin` | the Android shell type-checks against the Android framework (self-testing twice: malformed input *and* a type error must both fail) |
| `test:android` | the shell's Kotlin runs under Robolectric — probes, event payloads, error translation |
| `test:int` | §0.8 — real PGlite + pgvector, and with `DATABASE_URL` set, real Postgres: server schema, sync round-trip, outbox |
| `eval:rag` | Part II §108 — retrieval recall/MRR above a floor |
| `eval:agent` | Part II §109 — grounded, scoped, disclosed behavior |
| `test:e2e` | the device app in a real mobile-sized browser, including the microphone path |

Current: **13/13 gates**, 232 unit tests, 50 integration tests (32 device-only, 18 requiring
Postgres), 13 Android behavior tests under Robolectric, 13 browser checks, retrieval recall@4
75% / MRR 0.75, agent eval 8/8.

The server suites skip themselves without `DATABASE_URL`, so the whole sweep runs on a laptop
with nothing installed; point it at a Postgres with pgvector to run everything:

```bash
DATABASE_URL=postgres://user:pass@localhost:5432/agent bun run migrate && bun run qa
```

## The rules the code actually enforces

The specification's invariants are not comments here; each has code that fails without it.

- **I-1** `check-deps` fails the build if `@electric-sql/pglite` appears outside `local-store`.
- **I-2** device writes go to an outbox, never straight to truth; the parity guard blocks a synced
  table that exists on only one side.
- **I-4** the model proposes; `DefaultPolicyEngine` disposes; `DefaultToolRegistry` re-checks the
  permission at execution time even if the decision said yes.
- **I-5** the context packer orders by authority and drops the *lowest* authority first, so a
  flood of knowledge chunks cannot push live data out of the prompt.
- **I-6** a business answer with no citation into this turn's evidence pack is refused, and the
  agent says it has nothing verified.
- **I-7** every repository method validates the tenant; shape predicates reject a non-UUID rather
  than interpolating it.
- **I-10** the embedding *model* is single-sourced with the dimension, and retrieval filters on
  `model_name` so vectors from two models can never be compared.
- **I-12** an agent package that declares a credential-shaped field fails to load.
- **I-13** offline is a mode, not an error: local RAG, cached business data, and a disclosure that
  says which.

## Working on this

Follow the playbooks in Part IV of the specification — they are accurate to this repository.
Changes to the architecture go through `ADR/`, and the ADRs already there record every divergence
found while building against the pinned toolchain.

```bash
bun run gen:migrations   # regenerate the mobile migration bundle from infrastructure/pglite
bun run gen:agents       # regenerate the agent package bundle from agents/
```

Both bundles are committed and CI fails if they drift from their sources.
