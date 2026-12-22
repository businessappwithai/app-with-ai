# ADR-0018: using an application from the phone — action buttons, new records, references, reports
Date: 2026-12-22
Status: accepted (reverses D1 of ADR-0014 for the person; see "Verification" for what has been run)

## Context
Every application AppWithAI generates now comes with this phone app (`mobile/` in app-with-ai). With
ADR-0014 to 0017 a person could read their records and edit one. They could not do the work the
records exist for: press the buttons that move a record along its lifecycle, add a record, choose
which record a reference points at, or open a report the search found. ADR-0014 D1 kept the phone
read-only, and ADR-0017 kept lifecycle moves "listed, never pressed".

Facts the design had to meet:

- The generated backend already offers each of these as the person: `POST /bus/:entity`,
  `GET /bus/:entity/:id/actions`, `POST /bus/:entity/:id/transition` (`If-Match` required, 428
  without), and `GET /me/permissions`. It judges every one by roles, rules, workflows and lifecycle.
- A move cannot be undone from a phone, and an end state locks the record.
- I-4: the model proposes, policy and tools dispose. A model must not be able to write.

## Decision
1. **The person writes; the model still cannot.** `create_record` and `press_action` are marked
   `writes: true`, exactly as ADR-0017's `update_record`: only `POST /api/v1/data/update` runs them,
   and no tool and no model proposal reaches that route. D1 now reads: *no tool writes*.
2. **An action button asks first.** The record's card draws the moves the application lists for this
   person and this record. A tap opens a confirmation; that second tap presses, against the version
   the card was drawn at. `VERSION_CONFLICT` and `INVALID_TRANSITION` both mean the record has moved
   on, and offer to open it again. Any other refusal is shown in the application's words.
3. **What is offered follows the person.** `canCreate` and `canEdit` come from `/me/permissions`, read
   as the generated front end reads it (an operation no grant names is open), from whether the
   window takes new records, and from whether the record is in an end state. This decides only what is
   drawn. If the application does not answer, neither is offered.
4. **A new record's form is the dictionary's** (`new_form`). It also takes fields fixed after the first
   save and masked or encrypted ones, which have no stored value to reveal. A literal default is
   filled in. One the application computes is left empty and not asked for. A yes/no nobody touched
   is not sent, so the application applies its own default.
5. **A reference is chosen by display value** (`reference_search`): up to 20 records of the referenced
   type, searched in the application as the person, so what they may not see is not offered.
6. **Open works on reports, charts and dashboards.** The planner routes `Open report <id>` to the
   existing reporting tools; rows are drawn as cards, or as a list when there are two columns.
7. **Lists are always asked for.** `appwithai.record.search` no longer answers from a minute-old copy:
   it would show a record as it was before the person's own edit. The copy still serves offline.
8. **No example data beside a real application.** Where an application is configured and no shipping
   service is, the gateway registers no shipping connector; the fixture is for this repository's own
   example agents.

**Deleting stays out.** It is rarer, it is not reversible, and the application's own screens have it.

## Invariants affected
- I-4: unchanged; the write path is the one ADR-0017 made, and tests hold that the read path refuses.
- I-7: references, forms and lists are read as the person.
- I-9: a write is retried only after a 401, which the application answers before writing anything. A
  timed-out write is reported, never repeated: it may have happened.
- I-13: every form and confirmation is off while offline, and says why.

## Consequences
- Starter questions name only record types the signed-in person may read (`suggested_records` in the
  package, matched against `list_entities` at sign-in).
- Field logic (display and mandatory logic) is not evaluated on the phone: a field the web form would
  hide is offered, and the application's refusal explains.

## Verification
Connector, form, surface, planner and suggestion unit tests; the browser suite presses a button and
adds a record against a stubbed server. Results against a generated application are in app-with-ai's
`docs/qa-reports/`. Not run on an Android device.
