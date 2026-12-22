# ADR-0001: First technical spike — results
Date: 2026-08-12
Status: accepted (partial — device measurements outstanding)

## Context
Appendix F requires a spike before broad implementation: validate PGlite's WASM embedding and
persistence, pgvector search on-device, an Electric sync round-trip, and the combined RAM cost of
the database, the LLM and the speech stack **on the actual 2 GB target device**.

This ADR records what was actually measured while building the platform, and — just as
importantly — what was not. The distinction matters: Part II §4.1 flags Android PGlite as an
engineering validation item, and a spike that quietly substitutes a workstation for the target
device answers a different question than the one Appendix F asks.

## What was measured

**PGlite + pgvector, Node 22 (x86-64):**

| Item | Result |
|---|---|
| Engine | PostgreSQL 17.5 on WebAssembly (`@electric-sql/pglite@0.3.11`) |
| `CREATE EXTENSION vector` | works, with the caveat in ADR-0005 |
| Cosine search (`<=>`) over `vector(384)` | correct ordering; exact search, no ANN index on mobile |
| Full mobile migration set (6 files, 17 tables) | applies in a transaction; re-open is a no-op |
| Live queries (`live.query`) | fire on local writes, ~300 ms end to end |
| Integration suite (32 tests) | ~6 s wall clock against a `memory://` database |

**PGlite in a browser (Chromium, mobile viewport 390×844, IndexedDB):**

| Item | Result |
|---|---|
| Cold boot: open database, apply migrations, seed 3 agents + 5 documents + 19 chunks | 6–13 s |
| Persistence across reload | conversations and memory survive; `idb://` origin required |
| Retrieval + answer latency after boot | 0.6–0.9 s per turn |
| Bundle | 849 KB JS + 8.9 MB `pglite.wasm` + 4.9 MB `pglite.data` |
| End-to-end suite (11 checks incl. voice) | passes |

**PostgreSQL 16.13 + pgvector 0.6.0 (server side):**

| Item | Result |
|---|---|
| All 6 server migrations | apply cleanly, including the HNSW indexes on both embedding tables |
| `vector(384)` columns | present at `EMBEDDING_DIM`; cosine search returns the planted row |
| Live schema vs mobile migrations | every synced table matches, checked by introspection |
| Device write → Agent API → Postgres | the outbox clears only after the server accepts; the write is audited |
| Untenanted or cross-tenant access | refused at the store, not just at the API |

**Sync round-trip:** exercised end to end over HTTP — initial snapshot, incremental changes,
in-place updates, offset persistence, `must-refetch`, and cross-tenant rejection — from real
PostgreSQL into real PGlite, against a **protocol-faithful stand-in** for Electric's shape
endpoint (`tests/support/electric-shape-server.ts`), not against Electric itself. That stand-in
serves the documented `GET /v1/shape` contract from a trigger-maintained change log. Electric's
own implementation, storage and ordering guarantees remain unexercised.

This round-trip found a real defect that the scripted-transport unit tests could not: `jsonb`
columns were bound as raw values, so every synced memory row failed with *invalid input syntax
for type json*. The sync applier now reads column types from the device schema and binds JSON
columns as text.

## What was NOT measured
- **Anything running on Android.** No device, and no emulator either: the container has no
  `/dev/kvm` and the CPU exposes no virtualization flags, so there is nothing to accelerate an
  emulator even if the system images were reachable — and they are not, since `dl.google.com`
  answers 403 at CONNECT under the environment's network policy. The Android Gradle Plugin lives
  on the same host, so `apps/android` has never been assembled, installed or launched.

  What *is* verified is narrower and worth stating precisely, because "compiles" and "works" are
  different claims and the gap between them is where this module lives:

  | Tier | What it covers | Strength |
  |---|---|---|
  | Executed | `AgentBridge`, `PlatformSpeechRecognizer`, `SpeechRuntime`, `CallerContext` running under Robolectric against the real framework (13 tests, `apps/android/jvm-test`) | behavior: probe answers, the JSON that reaches the WebView, error translation, hand-over semantics |
  | Compiler-verified | every `android.*` call in all 7 Kotlin sources, resolved against the real Android 15 framework (`org.robolectric:android-all`, on Maven Central) | signatures, overrides, constants and argument types are correct |
  | Documentation-verified | the AndroidX surface `MainActivity` uses, declared by stubs in `apps/android/typecheck/` transcribed from the official reference | our call shapes match the documented ones; says nothing about the library |
  | Unverified | resources, manifest merging, Gradle, lint, dex, real audio, real WebView JS, and the RAM budget | open |

  The executed tier was checked for vacuity the only way that means anything: four deliberate
  mutations to the shipped Kotlin — dropping `EXTRA_PREFER_OFFLINE`, mistranslating
  `ERROR_INSUFFICIENT_PERMISSIONS`, never delivering the final transcript, and letting
  `pendingCaller()` hand the same caller over twice. Each was caught by exactly one test, and the
  suite went green again on revert.

  Running it also surfaced a constraint worth recording: `View.post` on a **detached** view queues
  the runnable until attachment, so a bridge callback fired before `setContentView` would never
  reach JS. The tests attach the WebView the way `MainActivity` does, because testing the detached
  arrangement would be testing something that never ships.

  The gate (`scripts/check-kotlin.ts`) self-tests twice per run: malformed Kotlin must be
  rejected, *and* a deliberate type error against a real framework class must be rejected. The
  second test is what distinguishes a gate that type-checks from one that merely parses while the
  classpath quietly fails — the failure mode this gate shipped with the first time.

  Still open on the device: boot time, RAM headroom, WebView storage quotas, background eviction,
  and database-corruption recovery.

  Reading that module as carefully as a compiler cannot found four defects, since fixed, that no
  test in this repository could have caught — every one of them a case where the browser and the
  WebView differ, which is exactly where a suite that runs in Chromium is blind:

  1. **Voice was dead on the device.** The WebView does not implement the Web Speech API, so the
     microphone button reached the end of its fallback chain and told the user their browser could
     not listen. Recognition now goes through `android.speech.SpeechRecognizer`, on-device where
     the platform offers it.
  2. **The injected configuration was discarded.** `evaluateJavascript` ran before `loadUrl`, so
     the assignment landed in the WebView's empty starting document and the navigation replaced
     it. The device would have fallen back to `loadConfig`'s localhost defaults — reaching no
     Agent API and no Electric, while looking healthy. It is now a document-start script.
  3. **`speechAvailable()` meant "the microphone permission was granted"**, which the JS side read
     as "native speech works". A device with no ASR model was promised transcription it could not
     do. The probes are now per-direction.
  4. **`AgentBridge.shutdown()` was never called**, leaking the TTS engine and the model
     executor across activity destruction.

  All four now compile against the real framework, and the three that carry logic also *run*
  under Robolectric. That retires the worry that they used an API which does not exist, and the
  worry that the probes or the event payloads were wrong in the obvious ways. It does not make
  them work on a phone:
  whether `addDocumentStartJavaScript` actually lands before the bundle's own scripts, whether the
  platform recognizer produces usable partials on a 2 GB phone, and whether on-device recognition
  is available at all on the target hardware are runtime questions, and they stay on this list
  until the module runs.
- **The LLM and speech runtimes alongside PGlite.** The native runtimes are stubs behind their
  bridges; the RAM-budget question Appendix F actually asks — database + model + speech
  simultaneously — is untouched. The 13.8 MB WASM payload plus a Qwen3-0.6B quantised model plus a
  speech model against 2 GB is the number that decides whether this architecture holds, and it is
  still unknown.
- **A live Electric round-trip** (see above). The protocol is exercised; the product is not.

## Decision
Proceed with PGlite + pgvector as the local data plane. The evidence supports it everywhere it
was gathered: the schema, the vector search, the migrations and the retrieval path all behave as
the specification assumes, and the browser numbers are a reasonable proxy for the WebView the
Android shell hosts, since it is the same engine and the same bundle.

Treat the device measurements as the remaining gate before committing to a production rollout.
Specifically, before Phase 6 (voice) begins:

1. Build and install `apps/android` on the 2 GB target; record cold-boot time and peak RSS.
2. Load the quantised model and the speech models with the database open; record whether the
   process survives Android's low-memory killer under normal multitasking.
3. Run one shape round-trip against a real Electric deployment, including `must-refetch`. The
   client is already proven against the protocol, so this is a compatibility check, not a build.
4. Force-kill the app mid-write and confirm the database reopens (corruption/recovery).

Update this ADR with those numbers rather than opening a new one — Appendix F asks a single
question, and it deserves a single answer.

## Invariants affected
None amended. I-1 is what makes the outstanding risk survivable: if PGlite proves unviable on the
target device, `LocalAgentStore` has one adapter to replace and the runtime does not change.

## Consequences
The platform is buildable and testable today, and its behavior is gated by CI. The 2 GB-device
question is deferred, not answered, and anyone reading Appendix F should read this section rather
than assume the spike is closed.
