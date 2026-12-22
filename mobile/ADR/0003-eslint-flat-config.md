# ADR-0003: ESLint flat config replaces `.eslintrc.cjs`
Date: 2026-08-12
Status: accepted

## Context
§III.1 lists `.eslintrc.cjs` in the canonical workspace layout. The pinned linter is ESLint 9
(§III.2 root `package.json`), which uses flat configuration (`eslint.config.js`) by default and
no longer reads `.eslintrc.cjs` without an explicit compatibility flag. This is a conflict
between the document and the installed reality, so protocol P-7 applies.

## Decision
Use `eslint.config.js` (flat config) at the workspace root. The rule content is unchanged in
intent: type-aware linting, `no-floating-promises`, no `any`, no thrown string literals (§0.7),
zero warnings tolerated (`--max-warnings 0`, §0.2).

## Invariants affected
None directly. §0.2's Definition of Done still requires `pnpm lint` to pass with zero warnings;
only the config file name and format change.

## Alternatives considered
- `ESLINT_USE_FLAT_CONFIG=false` + `.eslintrc.cjs`: keeps the documented filename but relies on a
  deprecated compatibility path that ESLint 10 removes. Rejected.
- Downgrade to ESLint 8: contradicts the pinned `eslint: 9.x` devDependency in §III.2. Rejected.

## Consequences
§III.1's file tree entry `.eslintrc.cjs` should read `eslint.config.js`. No behavioral change to
the codebase. Type-aware rules require `projectService`, which adds a few seconds to lint time.
