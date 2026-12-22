# QA Report: Hospital — generated phone app (MobileAI on a generated AppWithAI backend)

| Field | Value |
|-------|-------|
| **Date** | 2026-12-03 |
| **URL** | http://localhost:4090 (application backend http://127.0.0.1:4001) |
| **Branch** | `ccr-84ec6d29-ek965o` in MobileAI and app-with-ai |
| **Commit** | MobileAI 6b55662, app-with-ai 313f220 |
| **PR** | — |
| **Tier** | Standard (Full, browser) |
| **Scope** | The phone app: sign-in, records, actions, reports, how-to, per-role access, offline mode, sign-out |
| **Probe budget** | 900 s |
| **Screenshots** | 13 + verify/ |
| **Framework** | React SPA (CopilotKit headless + A2UI), local agent, PGlite |
| **Phones** | Chromium at 390×844; a real device is still needed (WebView, Keystore) |

## Health Score: 83 → 90 after fixes (provisional: Links and Accessibility not tested)

| Category | Baseline | After fixes |
|----------|----------|-------------|
| Console | 70 | 70 (the reporting 404: no reporting platform runs locally) |
| Links | not scored | not scored |
| Visual | 100 | 100 |
| Functional | 69 | 92 |
| UX | 92 | 92 |
| Performance | 100 | 100 |
| Content | 86 | 94 |
| Accessibility | not scored | not scored |

## Top 3 Things to Fix (remaining)

1. **ISSUE-005**: "How do I discharge an admission?" retrieves the field list, not the lifecycle. The cause is the hashing embedder's ranking.
2. **ISSUE-004**: suggestions are not per role. The Cashier is offered "Show me admissions", which it is refused.
3. **ISSUE-006**: offline sources show an internal cache key.

## Console Health

| Error | Count | Where |
|-------|-------|-------|
| 404 on `POST /api/v1/data/fetch` (reporting) | 1 per reports question | No reporting platform runs locally. The answer now says so in plain words. |
| 401 before sign-in | expected | `/api/me` with no session |

## Summary

| Severity | Found | Fixed |
|----------|-------|-------|
| High | 1 | 1 |
| Medium | 4 | 2 |
| Low | 2 | 0 |
| **Total** | **7** | **3** |

## Issues

### ISSUE-001: a move never recorded when the record got there (generator) — High, functional — FIXED
The hospital model writes its states in capitals (`AUTHORIZED`). Every `<state>_at` lookup used the state as written, but Postgres folds column names to lower case. As a result:
- pressing **Admitted** left `admitted_at` empty;
- the seed did not see those columns as move facts and filled all of them, so a seeded AUTHORIZED admission showed a Discharged At on its card.

**Fix:** app-with-ai 313f220 lower-cases the state in all five places (the seed, `transition.service`, `workflow.service`, `bus.routes.js`, `sagas.js`).
- **Regression test:** `upper-case-move-facts.test.ts` (5 tests, red before the fix).
- **Verified live:** after pressing Admitted, `admitted_at` is stamped.

### ISSUE-002: "Which reports can I see?" answered "no connector registered for reporting" — Medium, functional — FIXED (wording)
Evidence: 006-reports.png.
- **Fix:** MobileAI e5650cb. The person now reads "it is not connected on this deployment", and the log keeps the service id.
- **Regression test:** `ServiceRegistry.test.ts`.
- **Verified:** verify/015-reports.
- **Remaining:** the cause is environmental (no reporting platform in a local run). The 404 stays.

### ISSUE-003: answers dumped key: value pairs — Medium, content — FIXED
"name: ADMISSION, description: Operational Admission record…" and "label: Admitted, to: ADMITTED". Evidence: 005-records.png.
- **Fix:** MobileAI 6b55662. A listed item is named by its label or name.
- **Regression test:** `describe.test.ts`. The existing expectation that froze the dump was corrected.
- **Verified:** verify/014-records.

### ISSUE-004: suggestions are the same for every role — Medium, UX — deferred
The Cashier is offered "Show me admissions" and is refused it. Evidence: 009-cashier-admissions.png. Suggestions come from the generated `agent.yaml`, one per application. Making them per role needs the role in the device's agent selection.

### ISSUE-005: how-to retrieval misses the lifecycle page — Medium, functional — deferred
Evidence: 008-howto.png. Under the hashing-384 embedder (ADR-0006), the field list outranks the buttons section.

### ISSUE-006: offline sources show "appwithai:search:admissions:::|subject:device-user" — Low, content — deferred
Evidence: 011-offline-ask.png.

### ISSUE-007: seeded person names repeat across entities — Low, content — deferred (generator seed)
For example, a medical record titled "Mary Johnson · Mary Johnson".

## Passed probes
- A wrong password is refused.
- Sign-in is ready in about 10–14 s.
- Admissions show as A2UI cards.
- Open shows the form sections and "What you can do next".
- The Cashier is refused admissions and sees only its 5 record types.
- Offline shows the header and a disclosure.
- Sign-out clears the session and the IndexedDB.

## Gates
- MobileAI `pnpm qa`: 12/13 in the sweep. The android gate hit HTTP 429 from Maven Central; on its own re-run it passed, so all 13 gates have passed.
- app-with-ai: vitest suites for the changed code pass. The Bun 1.4.6 bundle checks were **not run** (Bun 1.4.6 unavailable). `runtime-assets.generated.ts` and the browser bundles are stale after 313f220.

## Round 3 — editing records from the phone (ADR-0017), 2026-12-03

Run on the real generated hospital application (NestJS on :4001, local Postgres) through the phone
app on :4090, MobileAI at `00357ff`. Screenshots in `screenshots/edit/`.

| # | Scenario (role) | Result |
|---|---|---|
| 201–202 | Doctor opens patient PAT-0003 → **Edit** | 16 fields by dictionary label, with help; text, long text, date, choice, yes/no; Save off until something changes |
| 203–204 | Speak into Address ("near the bus station"); type Emergency Contact; pick Blood Group; Save | Spoken words appended to Address only; saved as the Doctor (If-Match); record reopened with the new values (v4 → v5) |
| — | Speak "female" into Gender | Picked FEMALE from the options; a phrase matching no option leaves the field alone |
| 205 | Empty Full Name, Save | Application refusal in its words: "Field 'Full Name' is required"; nothing saved |
| 206 | Someone else saves while the form is open | "This record was changed by someone else after you opened it." — their change kept |
| 207–210 | Doctor edits admission ADM-0002 | Saved; Status and the move-stamped times listed under "Not changed here" (fixed in this round) |
| 211 | Cashier asks for a patient | "no record type called patient that you can see" — RBAC holds on the phone |
| 212–214 | Cashier edits invoice INV-0003 due date | Saved as the Cashier |
| 215 | Cashier edits a WRITTEN_OFF invoice (end state) | "This record is final and can no longer be changed." (409 RECORD_FINAL); unchanged |
| 216–218 | Find patient Mary Johnson; admissions that are transfer pending; what records can I see | Correct, live |

### Fixed in this round
- **ISSUE-011** (high): the edit form offered the `<state>_at` times the action buttons stamp (Admitted At,
  Authorized At, …) — rewriting a record's history. The connector now reads the lifecycle from
  `GET /api/bus/:table/meta` (the form's field list leaves the status off) and never offers or saves
  them. Commits `915d56a`, `7b885c7`.
- **ISSUE-012** (low): status shown raw (`PARTIALLY_PAID`) and times in ISO on the form — now named and
  formatted as the record card does. `2d4390b`, `4f4db10`.
- **ISSUE-013** (medium): a final record's lock told the person to reopen it "to see their changes" —
  now a refusal (`policy_denied`), not a conflict. `00357ff`.

### Open
- **ISSUE-014** (low): "Show invoices that are WRITTEN_OFF" (the stored value, with an underscore) is
  not understood; "written off" is.
- **ISSUE-015** (generator, for decision): the generated application's **own** form also offers the
  move-stamped `<state>_at` columns (`is_updateable = true` in `sys_column`, though the model's help says
  "nobody types it"). The phone now refuses them; making them read-only in the generated dictionary is a
  language-level change (older models move a record by typing that date — EML512) and is not made here.
- Voice was verified with a stand-in recogniser (headless Chromium has none); not on a device.
