# ADR-0021: Send, and the Pending list, on the phone
Date: 2026-12-28
Status: accepted

## Context
A generated application lets a person send a record to a colleague or to a role, with a note, and
gives every record type a Pending tab: what was sent to them or to a role they hold, and what is in a
status they may move. Closed records are never on it. The phone had neither. "Which X are waiting for
me?" already asked the application for that list, but the cards said nothing of who sent a record or
why, and nothing on the phone could send one or finish one.

## Decision
1. **Pending stands beside every list.** A record type and a list of its records each have a Pending
   button. It asks "Show my pending <type>", which the planner sends as `awaiting: true`. Without
   "my" (or "for me") the word stays a filter, because an application may have a status called Pending.
   "What is pending for me?" names no type, so it answers with the record types and their buttons.
2. **A pending card says why it is there**: who sent it, to the person or to which role, when, and the
   whole note; or that its status is waiting for them. The record itself shows the same, with Mark as done.
3. **Send opens a screen**: the roles and people the application lists for that record
   (`send_recipients`, a read), one of them chosen, and a note. `send_record` and `finish_received` are
   `writes: true` operations, as in ADR-0017 and ADR-0018: only the person's own tap reaches them, and no
   tool names them.
4. **Mark as done asks first.** A record sent to a role leaves everybody's list with the first who
   says so, and nothing on the phone brings it back.
5. **The application decides.** It judges the recipient again, refuses a closed record (409), and
   sending gives nobody access. The phone leaves Send off a record in an end state, and off every record
   of an application that has no such route.

## Invariants affected
- I-4: unchanged. The note a colleague wrote is data in a tool result, like any other text on a record.
- I-7: recipients, notes and lists are read as the person.
- I-9: a send is retried only after a 401. One that timed out is reported, never repeated.
- I-13: Send and Mark as done are off while offline, and say why.

## Alternatives considered
- One Pending list over every record type: the application has none, and building it here would be one
  request per type on every open.
- Sending without a screen, by voice or by asking the assistant: a model would choose who reads a note.

## Consequences
- Opening a record costs one more request, made beside the others.
- A recipient whose application does not have the type switched on for the phone (ADR-0019) sees it in
  the web application only.

## Verification
Connector, surface, planner and platform unit tests; the browser suite sends a record and finishes one
against a stubbed server; generated suite `32-mobile-delegate` holds the routes on a real application.
Not run on an Android device.
