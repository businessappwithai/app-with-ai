# ADR-0019: an administrator chooses what is on the phone
Date: 2026-12-22
Status: accepted

## Context
Until now the phone app offered everything the signed-in person's roles allowed. For a generated
application with 80 record types and several hundred reports that is neither useful on a small screen
nor what an organisation wants to answer for: some records may be read at a desk and should not be
carried around. Roles cannot express it, because they are about the person, not about where they are.

## Decision
1. **One switch on each window, report, chart and dashboard**, kept by the product that owns it:
   `sys_window.is_mobile` in the generated application, `is_mobile` on the reporting platform's
   definitions. Every switch starts **off**. A model turns one on with `mobile: true`; an administrator
   turns any of them on or off afterwards, and that choice survives a regeneration.
2. **The products enforce it, not this app.** A session opened by delegation is marked when it is
   created (`appwithai-mobile`), and each product answers a marked session with only what is switched
   on, and only on the routes this app calls. It applies to everybody, administrators included. This
   app has no list of its own and cannot widen what it is given.
3. **The reporting statement says who is asking.** `aud: report-delegate` is signed with
   `CHAT_BRIDGE_SECRET`, which the chat assistant holds too, so the phone's statement adds
   `channel: "mobile"`. The assistant's sessions are not narrowed.
4. **The switch only takes away.** A role must still admit the record, and a report still runs its
   query as the person.
5. **What is offered follows within a minute.** The lists of record types and reports are kept for 60
   seconds instead of ten minutes. The products refuse at once, whatever is still drawn.
6. **A refusal is never answered from a saved copy.** An answer kept on the device stands in for a
   service that cannot be reached, not for one that said no: the copy is deleted and the refusal
   shown. (Before this, a switch turned off still showed the last list, labelled as cached.)
7. **An empty phone says who can fill it.** With nothing switched on, the record-type and report lists
   say that an administrator chooses what is there.

8. **A window that is not on the phone has no help page here.** The generated guide has one page per
   record type, and the assistant is answered only from the pages of the record types the application
   lists for this person, which leaves out the index page naming them all. It narrows what is
   retrieved, before the best pages are chosen. When the list cannot be had, no page is used, and the
   answer says so. A page is matched by its record type's name: one renamed in the application after
   it was generated has no page until the application is generated again.

## Invariants affected
- I-7, I-8: unchanged, narrowed further by the products.
- I-9, I-13: a saved copy answers for a lost connection only. What was read before a switch went off
  stays readable on a device that is offline, until that device next asks for it or signs out.

## Consequences
- A reference to a record type that is not on the phone shows its name in a record, as the
  application's own screens do for a role that may not open it, but it cannot be opened or chosen. A
  form that requires one cannot be saved from the phone; the picker says so.
- An older generated application, without the switch, does not mark the session: the phone then
  offers what the person's roles allow, as before.

- The guide's text is part of the app's own files, so point 8 decides what the assistant shows, not
  what the files hold. It is documentation of windows and holds no record. A page that is shown may
  still name another record type, as its form does ("points at Account").

## Verification
Connector tests; the generated application's suite 32 and the reporting platform's service tests.
Results against a generated application are in app-with-ai's `docs/qa-reports/`.
