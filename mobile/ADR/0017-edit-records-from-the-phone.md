# ADR-0017: editing a record from the phone — through the application, as the person
Date: 2026-12-03
Status: accepted (unit-tested, e2e-tested against stubs, and run on the phone against a real generated
hospital application; not run on an Android device)

## Context
ADR-0014 made the phone read-only (D1): it lists what a person may do with a record and says "press it
in the application". ADR-0016 kept that: a record's surface had no button that writes. The person using
the generated hospital application on a phone asked for an **Edit** option on the record's form, and for
**speaking** into a field instead of typing.

Facts the design had to meet:

- The generated backend already has the write a form makes: `PATCH /api/bus/:entity/:id` with
  `If-Match: "<version>"` (optimistic locking), judged by the dictionary (read-only, required, field
  logic, the state field — "changed only by the record's moves"), the rules, and the lifecycle lock
  (409 `RECORD_FINAL`). Its refusals are sentences for the person ("Field 'Dob' must be a valid date",
  "This record was changed by someone else after you opened it.").
- The connectors already act as the person (ADR-0014 D3): a delegated session per verified e-mail.
- I-4: the model proposes, policy and tools dispose. A model must not be able to write.
- I-2: device writes go to an outbox, never straight to truth. Here the truth is the application, and
  the write goes to it, not to a device table.
- Web Speech exists in a browser; in the Android WebView it is bridged to `android.speech` (voice.ts).

## Decision
1. **Edit opens a form; Save is the person's.** A record's surface (ADR-0016) carries one button,
   **Edit** (`edit_record`). It opens a sheet; it does not ask a question and is not a turn. Lifecycle
   moves stay listed, never pressed (ADR-0014 D1 holds for them).
2. **The form comes from the application.** `appwithai.edit_form` (a read) returns the fields this person
   may change — displayed, updateable, not read-only, not computed, not the state field, not a time
   its moves stamp (`<state>_at`, written by the action buttons: the record's history), not a key,
   encrypted, masked or reference — by their Application Dictionary labels, with their kinds (text,
   long text, number, date, date-time, yes/no, choice with its options), values, required flags and
   help, plus the record version. The rest are listed beneath as they stand, the status first. A field is named by its
   label; its column never leaves the connector.
3. **The save is a separate path.** `appwithai.update_record` is the first operation marked
   `writes: true` (`ServiceOperation`). The gateway runs a `writes` operation only for a caller that
   asked to write (`ServiceContext.writes`), and runs nothing else for one: `POST /api/v1/data/update`
   asks to write, `POST /api/v1/data/fetch` — the path every tool call takes — never does. So no tool,
   and no model proposal, can reach it (I-4). On the device it is `RemoteAgentStore.updateBusinessData`,
   called only from the edit sheet.
4. **The application judges.** The connector checks each label is editable and coerces the value
   (a number, a date `YYYY-MM-DD`, an option), then sends only the changed fields as a `PATCH` with
   `If-Match`, as the person. Its refusal is passed on in its words, with any `(column_name)` removed:
   409 → `conflict` ("someone else saved it first"; but 409 `RECORD_FINAL` → `policy_denied`, "final and
   can no longer be changed" — a lock, not a race), 400/422 →
   `validation`, 403/404 → `policy_denied`.
5. **Granted, not assumed.** The phone offers Save only when the agent grants `appwithai:write`
   (business-application, and the packages `--with-mobile` generates). Without it the form opens
   read-only and says why.
6. **Online only.** An edit is saved to the application or not at all; offline, the form says so and
   Save is off. There is no device outbox for application records (I-2: the application is the truth,
   and a queued edit against a stale version would be refused with 409 anyway).
7. **Speaking into a field.** Each text, number and choice field has a microphone. What the person says
   goes into that field only (`spokenValue`: a choice matches an option by its label, a number keeps the
   digits, a long text appends) — never to the agent. Dates and yes/no are tapped.

## Consequences
- After a save the sheet closes and the record is opened again, so what is shown is what the
  application now holds.
- References (choosing another record) are not editable from the phone yet; they are listed as they
  stand. A later change can offer a search-as-you-type picker over the referenced type.
- A generated backend bug found on the way — a PATCH could empty a required field — is fixed in the
  generator (app-with-ai ISSUE-010), since the phone relies on the application to refuse it.
- Tests: `ServiceRegistry.test.ts` (writes off the read path, reads off the write path), connector
  tests (editable fields and kinds, only changes sent with If-Match, refusals before sending, 409/400 in
  plain words, never from the read path), `server` route tests, `HttpRemoteAgentStore` (the save route),
  `editRecord.test.ts` (changes only, spoken values), `a2ui.test.ts` (Edit is the one button), and the
  e2e check (open, edit, speak, save).
