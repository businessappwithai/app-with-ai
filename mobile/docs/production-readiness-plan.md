# Production-readiness plan

Date: 2026-11-30 · Status: proposed · Evidence: codebase audit + [research study](research/mobile-business-ai-landscape.md)

## Where we are
MobileAI passes all 13 QA gates and the architecture is sound: ports and adapters (I-1),
propose/dispose (I-4), authority order (I-5), grounded refusal (I-6), offline mode (I-13), and
CI-gated evals. That is the **code-quality** Definition of Done (spec §0.2). It is not an
**operational** one. Today the platform:

- **authenticates nobody.** The tenant comes from the `x-tenant-id` header, checked only for UUID
  shape (`services/agent-api/src/server.ts:165`). Anyone can read any tenant.
- **has never run where it ships.** No APK has been built, no real 2 GB device has been measured,
  and no real Electric server has been used (ADR-0001 gates 1–4).
- **cannot be deployed.** There are no containers, no IaC, no CD and no release signing.
- **is blind in production.** Logs carry no trace ID, and there are no metrics, tracing or crash
  reporting (spec §104/§105 unimplemented).
- **trusts input.** *(Closed for agent-api and the gateway: bodies are validated, CORS is an
  allowlist, requests are rate limited. Security headers are still open.)*
- **stores data in plain text on the device.** *(Sensitive columns are now sealed, ADR-0012; the Keystore path is untested on a device.)*
- **overwrites silently.** Device writes use a blind upsert, and the outbox has no dead-letter
  queue (`packages/sync/src/ElectricSyncStore.ts`).

An external change adds urgency: **Electric Cloud is winding down** after Electric joined
Databricks. See [ADR-0009](../ADR/0009-electric-cloud-shutdown.md).

## Production-ready means (§0.2 plus operational criteria)
1. `bun run qa` green (unchanged).
2. Every request is authenticated, and tenant/subject come from verified claims (I-7/I-8).
3. OWASP MASVS L1 passes, the app supports MDM managed config and remote wipe, and device data is
   encrypted at rest.
4. ADR-0001 gates 1–4 are measured on the target device and recorded in that ADR.
5. A signed release artefact is built by CI and promoted staging → production by pipeline.
6. Every interaction has a trace ID; SLOs are defined, dashboarded and alerting.
7. Sync conflicts are deterministic per table, and the user can see unsynced or rejected writes.
8. Backup/restore and on-call runbooks have been rehearsed at least once.

---

## Phase 0: fix what's broken (days)
| Item | Where | Exit | Status |
|---|---|---|---|
| `bun run dev:gateway` points at a missing `services/service-gateway/src/main.ts` | `services/service-gateway/src/{server,main}.ts` | the gateway serves `/health` and `POST /api/v1/services/call`; tested | **Done.** Binds `127.0.0.1` by default: tenant is still a self-asserted header until Phase 1 |
| `.env.example` lacks `SHIPPING_BASE_URL`, `SHIPPING_API_KEY`, `PORT` (read in `services/agent-api/src/main.ts`) | `.env.example`, `packages/shared-kernel/src/env-docs.test.ts` | every env var read by code is documented | **Done**, with a test that fails when a read is undocumented. Scans `config.ts` and `services/*/src/main.ts` only |
| `loadConfig` defaults `embeddingModel` to `bge-small-en`, contradicting ADR-0006 and I-10 | `packages/shared-kernel/src/config.ts` | default comes from `DEFAULT_EMBEDDING_MODEL` (single source, I-10) | **Done.** Unset `EMBEDDING_MODEL` now selects the on-device embedder directly instead of calling agent-api first |
| `memory-`, `rag-`, `ingestion-service` | `services/*` | tested, and their status stated | **Done.** They are real library classes (restricted-key rule, server retrieval, checksum re-ingest), not placeholders, but nothing imports them yet and they had no tests; now 16 tests. Wiring them into agent-api belongs with Phase 1 auth and validation |
| **Found during Phase 0:** `DefaultServiceRegistry.call` counts every thrown error as an upstream failure, including `validation` errors from bad client input | `services/service-gateway/src/ServiceRegistry.ts` (`catch` → `breaker.onFailure()`) | only upstream faults (`unavailable`, `timeout`) trip the breaker; test that N invalid requests leave the circuit closed | **Done.** Was: three requests with a malformed `containerNo` returned 400, then the next valid call returned 503 `circuit is open` for the 30 s cooldown (agent-api too). Now only `isTransient` errors (`unavailable`, `timeout`) count; 9 registry tests + 1 HTTP-level regression test, 7 of which fail without the fix |

## Phase 1: security and identity (release blocker)

**Slice 2 status: Electric shape access is authenticated** ([ADR-0011](../ADR/0011-electric-shape-proxy.md)).
Devices no longer talk to Electric. They request a shape by name from `GET /api/v1/shapes/:name`
on agent-api, which builds the predicate from the verified tenant, rejects any client-supplied
`table`/`where`, binds handles to the caller with an HMAC, and marks responses `private, no-store`.
Electric must be reachable from agent-api only (see Phase 6). Verified with a stub Electric and
`bun run dev:api`, and by 50 proxy tests plus an end-to-end device sync test; **not** verified against
a real Electric, so its parameter names (notably `secret`) and `electric-*` headers stay on the
ADR-0001 gate 3 list.

**Slice 1 status: server-side authentication is done** ([ADR-0010](../ADR/0010-authentication-adapter.md)).
agent-api and the gateway now require an `Authenticator`; tenant and subject come from a verified
JWT (`packages/auth`, `jose`, JWKS, ES256/RS256 allow-list). `AUTH_MODE` has no default, and
`dev` (the old `x-tenant-id`) is refused under `NODE_ENV=production`. An unreachable issuer is a
503, not a 401. The device HTTP clients send a bearer token from an `AccessTokenProvider`. Still
open in this phase: everything below that is not marked done, plus the gaps listed under
"Authentication follow-ups".

- **Authentication.** *(Slice 1 done, see above.)* Add OIDC/JWT verification at the agent-api edge
  (and the gateway, per spec §L1610–1623). Take `tenantId`/`subjectId` from verified claims and
  drop `x-tenant-id` as an authority (I-7/I-8). Test that a forged or absent token is rejected and
  that cross-tenant reads fail.
- **Authentication follow-ups** (found while building slice 1):
  - ~~**Electric shape access is still client-asserted.**~~ **Done in slice 2** (ADR-0011). What
    remains of it: (a) network-isolate Electric so the proxy cannot be bypassed (Phase 6);
    (b) rate-limit the shape route, since every device holds one long poll per shape (edge
    hardening); (c) confirm against a real Electric (gate 3).
  - ~~**Agent-scoped shapes probably sync nothing.**~~ **Fixed.** `startSync` passed `agentId: tenantId`;
    shapes now declare `scope: "tenant" | "agent"`, one subscription per agent id
    (`planShapeSubscriptions`, keyed `name:agentId`), and a refetch deletes only that agent's rows.
    Covered by the shape-proxy integration test (each agent gets only its own memory; a tenant naming
    another tenant's agent gets nothing).
  - **Android login flow.** *(Built; device- and issuer-unverified. ADR-0013.)* PKCE in the system
    browser, refresh token wrapped by the Keystore and never in JS, `AccessTokenProvider` via the
    bridge, a sign-in screen before the app opens, tenant and database chosen from the token. 19
    Robolectric tests against a scripted issuer, 14 unit tests, and an e2e of the sign-in screen with a
    scripted bridge (it found a real UX bug: "Try again" needed a second press). Sign-out is wired to the wipe. **Open:** run on a
    device against a real issuer; a verified https App Link redirect (needs a domain and `assetlinks.json`).
  - **Choose and operate an issuer.** *(Guide written: [identity-issuer.md](identity-issuer.md).)* No
    issuer is chosen or running; that is a product and operations decision this repository cannot make.
    The verifier is issuer-agnostic; the tenant claim name and token lifetime are the integration points.
  - ~~**Use `subjectId`.**~~ **Done for what it can mean.** The `user` memory scope now belongs to the verified subject: a write or query that names someone else is a 403, an omitted subject is filled in from the token, other users' facts are filtered out of unscoped reads, and the audit actor is the pusher. The `caller`/`customer` scopes name people the user talks about, not the user, so they stay tenant-shared by design; per-user visibility of those is a product decision. (Original note:) It is verified now but unused: memory routes still trust a body-supplied
    `subjectId` (I-8), and `audit_event.actor` is hard-coded to `device`.
  - **Per-route scope enforcement**, and **sender-constrained tokens** (DPoP or mTLS) so a stolen
    access token is useless off the original device.
  - **Gateway to agent-api** is in-process today. If the gateway runs separately, it needs a
    service-to-service credential of its own.
- **Input validation.** *(Done.)* `services/agent-api/src/schemas.ts` holds a zod schema per route and every
  `as unknown as` cast in `server.ts` is gone. Invalid input is a typed 400 naming the field; unknown
  fields are stripped; ids in URLs must be UUIDs; sync-push rows are validated before they reach the
  store; sizes are bounded (64 KB values, 4000-char text, embeddings exactly `EMBEDDING_DIM`). 57 tests.
- **Edge hardening.** *(Done, except a shared limiter. Security headers now set on both servers: `nosniff`, `no-referrer`, a deny-all CSP, HSTS, `no-store`.)* `CORS_ALLOWED_ORIGINS`
  is an allowlist (unset = none; `*` only with `AUTH_MODE=dev`, refused with oidc; no credentials, since
  tokens travel in a header); a preflight from an unlisted origin is a 403. Token-bucket limits per
  verified `tenant:subject` (`RATE_LIMIT_PER_MINUTE`/`_BURST`) answer 429 with `Retry-After`, which the
  device treats as an outage (the outbox keeps the write). Failed authentications are limited per source
  address and refused before the token is verified. `/health` is never limited; the 1 MB body cap stays.
  **Limits:** buckets live in process, so with N instances the effective cap is N times the setting, and
  behind a load balancer every client shares one source address: a shared or edge limiter is the
  production answer. Security headers (HSTS, `nosniff`) belong on the edge too. 27 tests.
- **Audit.** `audit_event` is written (`PgServerStore.ts:186`), but there is no retention. Add a
  365-day retention job (spec L3504) and record policy decisions and tool calls **without
  payloads** (research §5).
- **Device data protection.** *(Built; device-unverified. ADR-0012.)* Memory values, conversation
  text, the business cache and the outbox are sealed with AES-256-GCM under a Keystore-wrapped key;
  backups are closed; `wipeDeviceData` destroys the key then the database. 14 integration and 7 unit tests
  plus 7 Robolectric tests against a JCE stand-in. **Open:** run on a device (Keystore, hardware
  backing, lock-screen invalidation), measure the cost, add a bulk re-seal for pre-existing rows,
  and wire a wipe trigger (MDM or sign-out).
- **Enterprise mobile.** Read managed configuration (API base URL, tenant, feature flags) from
  MDM; support remote wipe (drop the PGlite data dir and Keystore keys); work through the MASVS L1
  checklist and file findings as issues; audit permissions (microphone, call screening) so that
  each is justified or removed.
- **Secrets.** Load server secrets from a secret manager in deployed environments; keep
  `.env` for local development only. I-12 already keeps secrets out of agent packages.

## Phase 2: prove it on real hardware and infra (ADR-0001 gates)
- Build the APK in a CI runner that can reach Google Maven (GitHub-hosted is fine). Upload a debug
  APK as an artefact, then a signed release (a `signingConfig` from CI secrets in
  `apps/android/app/build.gradle.kts`).
- On the 2 GB target, run gates 1–4: cold boot and peak RSS; DB + model + speech surviving the
  low-memory killer; one round-trip against **self-hosted** Electric including `must-refetch`;
  force-kill mid-write recovery. Record the numbers **in ADR-0001**, as that ADR requires.
- Add a real-device smoke test (Firebase Test Lab or a device farm) as a nightly, non-blocking
  CI job.

## Phase 3: sync hardening
- **Conflict policy per synced table** (P-3 requires one): add a `version`/`updated_at` column
  and field-level last-write-wins for low-risk fields; for fields where an overwrite is a business
  error, flag the conflict as a semantic conflict instead (research §3.2). Server rejects return
  a typed `conflict` error.
- **Outbox:** exponential backoff with a cap, a dead-letter table once retries run out, and a UI
  badge that shows "unsynced" and "rejected" writes (an I-13 disclosure).
- **Electric:** run the self-hosted sync service in every environment (ADR-0009). Revisit
  PowerSync only if self-hosting fails Phase 2 gate 3 or proves too costly to operate.

## Phase 4: model runtime
- Write a P-5 ADR for a tiered `pickModel` chain (`packages/agent-core/src/platform.ts`):
  **Gemini Nano via AICore/ML Kit Prompt API → llama.cpp bridge (Qwen3-0.6B) → `RemoteModel` →
  `HeuristicModel`**. Every step is timeout-bounded behind `FallbackModel` (I-9). On devices that
  have Nano, the model weights leave our 2 GB budget.
- Build the missing `lapllm` native library for `NativeModelRuntime.kt`, or replace it with the
  AICore bridge on supported devices.
- Run `eval:agent` against each real model tier (nightly), not only `HeuristicModel`. I-6
  grounding must hold for every tier.

## Phase 5: observability and operations
- **Trace ID per interaction** (spec §105): generate it at the channel and thread it through the
  runtime, tools, sync and HTTP headers. `packages/shared-kernel/src/logger.ts` emits it on every
  line and redacts PII fields.
- **OpenTelemetry**: one span per turn, model call, tool call and policy decision. Keep the
  GenAI attribute names in one module, because the conventions are unstable (research §5).
  Export from the server directly; from the device, batch and send when online.
- **Metrics** (spec §104) plus **SLOs**: turn latency p95 on-device and remote, grounded-answer
  rate, refusal rate, tool error rate, sync lag, outbox depth, crash-free sessions.
- **Crash reporting** for the Android shell and the WebView JS, both stripped of PII.
- Write runbooks for the sync backlog, a model tier outage, and a tenant data request.

## Phase 6: deploy and release
- **Electric must not be publicly reachable** (ADR-0011): it listens on a private network and
  accepts connections from agent-api only, with `ELECTRIC_SECRET` set. Otherwise the shape proxy
  can be bypassed.
- Dockerfiles for agent-api, service-gateway and Electric sync; IaC for the spec §112 topology
  (load balancer → API gateway → agent service + service gateway → Postgres/pgvector; Electric →
  Postgres).
- CD: build → staging (migrations via `bun run migrate` with the parity guard) → smoke and evals →
  production. Android goes through the Play internal → closed → production tracks.
- Load tests (k6) on agent-api turn and data endpoints, run before every release.
- Managed Postgres with PITR, plus a quarterly restore drill.

## UI design review (done, 2026-12-02)
The device web app was audited with gstack's `design-review` in Chromium and 16 findings were fixed, one commit each (`style(design): FINDING-001..016`), with two new e2e checks and `bun run qa` 13/13. Highlights: a modal sheet that now owns keyboard focus, dark-mode and status-chip contrast to WCAG AA, a failed lookup explained once in words with a Try again button, 44 px touch targets, pinch-zoom allowed, reduced-motion respected, drawn icons, and a centred column on wide screens.
**Design plan review of PR #8 (2026-12-03, `plan-design-review`, 7/10 before fixes):** three findings fixed: sign-in gained a "Start over" button while waiting for the browser (it was a dead end if the redirect never arrived); the erase confirmation now says how many changes are unsynced and moves focus to Cancel; the sign-in title names the organisation when the shell sets `AUTH_ORGANISATION_NAME` in `__LAP_ENV__`. **`DESIGN.md`** now records the system as it stands, including its known gaps. **Open, not decided:** the placeholder glyph and "Local AI Agent" title remain. No mockups were generated (the designer has no image API key here).

**Not verified:** a real Android WebView or device, TalkBack, iOS, performance (LCP/CLS), forced-colors, RTL. **Deferred:** the header says "Online" when the shipping system is unreachable (needs a degraded network state from the platform), raw memory keys in the memory sheet, and the deliberate system-font choice. The full report and baseline live in the gstack design-audit folder.

## Phase 7: product improvements (from the research)
Each one fits an existing playbook, so none of them needs a new architecture:
1. **Human-confirmed write actions** (the Truckstop AVA pattern): tools with side effects return a
   proposal and run only after explicit user confirmation. This is I-4 made visible.
2. **Hands-free driver mode:** a voice-first session on `packages/channels/src/VoiceChannelAdapter.ts`
   with barge-in, short answers and TTS-friendly citations.
3. **Proactive briefings** (the DispatchTrack pattern): a per-stop summary built from the synced
   cache and knowledge, spoken before arrival.
4. **SMS/WhatsApp channel** (P-6) for drivers without the app; the runtime and conversation are
   shared.
5. **Voice-to-form capture** (the Salesforce pattern): speech → structured record → outbox (I-2).
6. **Map and route context** as a cited knowledge source.

---

## First 30 / 60 / 90 days
| Window | Deliver | Proves |
|---|---|---|
| **30** | Phase 0; OIDC + claim-derived tenancy; zod validation; CORS/rate limits; APK built and signed in CI; ADR-0009 accepted | no unauthenticated access; there is an installable artefact |
| **60** | ADR-0001 gates 1–4 measured; self-hosted Electric in staging; conflict policy + dead-letter queue; trace IDs + OTel + crash reporting; encryption-at-rest ADR implemented | the architecture holds on the real device; we can see failures |
| **90** | Containers + IaC + CD to production; MDM + remote wipe; MASVS L1 closed; SLO dashboards and alerts; AICore model tier; human-confirmed actions + driver voice mode | production-ready per the criteria above, plus the first differentiating features |

Each phase ends with `bun run qa` green. Every spec divergence goes through an ADR first (P-7).
