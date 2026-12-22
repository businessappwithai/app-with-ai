# ADR-0020 — An answer drawn as cards shows no wording

- Status: accepted
- Date: 2026-12-22
- Extends: ADR-0016

## Context

ADR-0016 drew cards *under* the answer's text. On a phone the two say the same records twice, and the
paragraph pushes the cards off the screen. The product owner asked for the cards alone, with text only
where no card layout can be drawn.

## Decision

When an answer has a surface (`hasCards`), its bubble, its "Live data from …" note and the cards of
its successful lookups are not drawn. Kept: the source chips, warnings (cached, offline, partial),
failed lookups, and the whole wording for every answer with no surface. The text is still produced,
grounded and stored (I-6), and is still what a voice turn speaks.

## Consequences

A conversation reopened from the device has no surface, so it shows its wording as before. A question
answered by a count shows the count in the card list's heading rather than in a sentence.
