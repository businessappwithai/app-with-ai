# ADR-0016: A2UI surfaces — application answers drawn as cards, not paragraphs
Date: 2026-12-03
Status: accepted (unit-tested, e2e-tested against stubs, and run on the phone against a real generated
hospital application; not run on an Android device)

## Context
ADR-0014 lets the business-application agent read a generated AppWithAI application as the person.
Its answers were text: a list of records became one paragraph of `label: value` pairs, and a record
with twenty fields became a wall of text. The person asked for a user interface, on the latest
CopilotKit React, using the Agent-to-User Interface protocol (A2UI).

Facts the design had to meet:

- CopilotKit 1.91.0 (the latest at this date) draws A2UI v0.9 surfaces from an AG-UI activity
  message of type `a2ui-surface`, operations under `content.a2ui_operations`
  (`createA2UIMessageRenderer` in `@copilotkit/react-core/v2`, built on `@copilotkit/a2ui-renderer`).
- That factory is exported only from react-core's full `v2` entry, which also imports the web chat
  components and their KaTeX fonts. The device bundler (esbuild) has no font loader, and ADR-0008
  keeps this app on the headless hooks.
- The factory forwards a pressed button to the agent as an `a2uiAction` property and re-runs it. The
  agent here is the on-device runtime (`LocalRuntimeAgent`), which answers questions, not actions.
- The model must not invent what is shown (I-6), and the phone must not widen what the application
  lets this person see (I-7, ADR-0014).

## Decision
1. **The agent emits the surface.** After an answer's text, `LocalRuntimeAgent` emits an
   `ACTIVITY_SNAPSHOT` (`activityType: "a2ui-surface"`) built by `surfaceForResponse`
   (`apps/web/src/copilot/a2ui.ts`) from the turn's **successful tool results only** — never from the
   model's text. A turn with no application data (a shipping lookup, a knowledge answer, a refusal)
   has no surface. The text stays: it is what is spoken by voice and what the evidence describes.
2. **The surface follows the Application Dictionary.** The connector projects each row through the
   dictionary (`dictionary.ts`): the record's display value (`_label`) is its title, the lifecycle
   state field its status, references are shown by the referenced record's display value (read as
   the person; a reference they may not read is omitted, not shown as an id), fields in the grid's or
   form's order and labels, hidden and encrypted fields dropped, obscured ones masked. `get_record`
   returns the form's sections (`sys_field.group_name`) and the surface draws them in order.
3. **Basic catalog only, plain text.** Column, Row, Card, Text, Button, Divider. v0.9 `Text` is a
   React text node, so a value can never become markup. The catalog is in the bundle and is never
   fetched (I-13).
4. **Rendered with `@copilotkit/a2ui-renderer` directly** (`apps/web/src/ui/Surface.tsx`):
   `A2UIProvider` + `A2UIRenderer`, the pieces `createA2UIMessageRenderer` wraps, so the full `v2`
   entry is not imported.
5. **A button asks a question.** `Show` and `Open` carry `list_records` / `open_record` events;
   `promptForAction` turns them into the words a person could type ("Show me Admission", "Open
   Admission <uuid>") and the chat sends that as the next turn, through the same runtime, policy and
   delegation as a typed question. The planner routes "open/view/show <type> <uuid>" to
   `record.get` + `record.actions`.
6. **Actions are listed, never pressed** (ADR-0014 D1). A record's surface ends with "What you can do
   next" — the lifecycle moves the application says this person may make — and "Press it in the
   application." There is no button that writes.

## Consequences
- The web bundle grows from about 2.8 MB to 3.8 MB (the A2UI renderer and its basic catalog).
- An id that is not a uuid is read as a search term, not opened; generated applications use uuids.
- Pressing a surface button re-runs a turn, so it costs one application round trip like a typed
  question; nothing is cached across the two beyond the existing per-subject business cache.
- If a later CopilotKit exports `createA2UIMessageRenderer` from the headless entry, `Surface.tsx`
  can switch to it; the operations it consumes are the same.
- Tests: `a2ui.test.ts` (surface shapes, root id, dangling children, no surface without data,
  prompts), `LocalRuntimeAgent.test.ts` (the activity message follows the answer), connector tests
  (references by display value, a refused reference omitted, form sections), and the e2e check
  (cards drawn, Open asks the next question, no write button).
