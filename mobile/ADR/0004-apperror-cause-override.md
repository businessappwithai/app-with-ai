# ADR-0004: `AppError.cause` carries an explicit `override` modifier
Date: 2026-08-12
Status: accepted

## Context
§III.3 defines `AppError` with a parameter property `public readonly cause?: unknown`. ES2022's
`Error` (the `target` set in §III.2's `tsconfig.base.json`) already declares `cause`, and the same
tsconfig enables `noImplicitOverride`. The snippet therefore fails to compile with TS4115 before
any application code is written — a direct conflict between the document and the toolchain it
pins, so protocol P-7 applies.

## Decision
Keep the field, add the `override` modifier: `public override readonly cause?: unknown`. Behavior,
shape, and the serialized error payload are unchanged; only the modifier is added, plus a code
comment pointing here.

## Invariants affected
None. I-9's "typed error" requirement is unaffected — the taxonomy, `kind`, and `invariant`
fields are exactly as specified.

## Alternatives considered
- Rename the field (e.g. `reason`): breaks `Error` ergonomics and every `cause:` call site in
  §III.3's own `AppError.of` helper. Rejected.
- Disable `noImplicitOverride`: weakens a compiler guard the document deliberately enables for
  every package to catch accidental base-member shadowing. Rejected.

## Consequences
§III.3's `errors.ts` snippet should be updated to include the modifier. No runtime change.
