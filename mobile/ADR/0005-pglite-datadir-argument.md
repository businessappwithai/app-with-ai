# ADR-0005: `createLocalDatabase` always passes a dataDir string to `PGlite.create`
Date: 2026-08-12
Status: accepted

## Context
§III.9 shows `PGlite.create(dataDir, { extensions: { live, vector } })` and notes that extension
entry points must be verified against the pinned version. On `@electric-sql/pglite@0.3.11` the
two-argument overload behaves differently when the first argument is `undefined`: the extensions
map is not applied, and the subsequent `CREATE EXTENSION IF NOT EXISTS vector` fails with
`extension "vector" is not available`. Measured directly against the installed version:

| call | result |
|---|---|
| `PGlite.create({ extensions })` | vector loads |
| `PGlite.create(undefined, { extensions })` | **vector missing** |
| `PGlite.create("memory://", { extensions })` | vector loads |

This is a silent failure — the database opens fine and only breaks at the first vector query —
so it is exactly the class of divergence P-7 exists for.

## Decision
`createLocalDatabase` normalizes its `dataDir` argument to a non-empty string before calling
`PGlite.create`, mapping the conventional test spelling `:memory:` (and `""`) to PGlite's
`memory://`. The `undefined` path is never taken.

## Invariants affected
I-1 (storage abstracted) is reinforced: the workaround lives entirely inside `local-store`, and no
caller has to know about it. I-10 depends on vector actually being present, so this defends it.

## Alternatives considered
- Branch on the two overloads (`dataDir ? create(dataDir, opts) : create(opts)`): equivalent
  behavior, more code, and it invites the `undefined` form back at the next edit. Rejected.
- Require callers to pass `memory://` themselves: leaks a PGlite spelling into every test and
  into the composition root. Rejected.

## Consequences
An integration test asserts that vector search works against a `:memory:` database, so a future
PGlite bump that changes this behavior fails CI rather than production. Appendix E's PGlite row
should record `0.3.11` with this touch-point.
