# Bringing the reporting platform's language copy level

The reporting platform, `businessappwithai/enterprise_reporting_tanstack`, carries its own
copy of the EML language in `language/`, with the definition under its older name,
`erdwithai-language.json`. Nothing propagates a change to it. After enhance16122026 it lacks
the field properties, `%%tab`, `%%role`, `%%config`, the compiled `%%trigger` (with
`cron.ts`), checker codes EML600–EML682, five fixer repairs, and the new llmtext chunks.

This repository's session could not attach that repository (a same-named fork is attached),
so the change is a script you run where you have it checked out.

## Steps

From a checkout of this repository, on branch `claude/hospital-system-language-plan-k8ma7c`
or later:

```bash
# 1. See what would change. Writes nothing, exits 1 if the copy is behind.
bun scripts/level-language.ts --target ../enterprise_reporting_tanstack --check

# 2. Write it.
bun scripts/level-language.ts --target ../enterprise_reporting_tanstack
```

Then, in the reporting repository:

```bash
git checkout -b claude/level-language-<date>
bun install
bun run type-check        # its own static check over language/
# rebuild whatever bundles the checker or the definition there, then run its tests
git add language website/llmtext llmtext 2>/dev/null; git commit
```

## What the script writes

| Into the target's `language/` | When |
|---|---|
| Every top-level module (`checker.ts`, `fixer.ts`, `field-properties.ts`, `dictionary-directives.ts`, `cron.ts`, `field-logic.ts`, `sections.ts`, `state-field.ts`, `move-facts.ts`, `composer.ts`, `rag.ts`, `index.ts`, …) | always: the checker imports the new ones |
| `appwithai-language.json` | always: the copied code reads this name |
| `erdwithai-language.json` (same bytes) | when the target has it, so its own readers agree |
| `browser/`, `cli/`, `grammar/`, `spec/` | only where the target already has that directory |
| `examples/` | only with `--with-examples` |
| llmtext chunks | into the target's `llmtext/` or `website/llmtext/`, for the files it already has |

`--language-dir <dir>` overrides where the language directory is (default `language/`, then
`common/language/`).

## Verified

Against a copy of this branch's base laid out like the reporting repository (`language/`, old
definition name, `website/llmtext/`):
- 4 files added, 14 changed, 39 already level;
- `--check` then passes;
- the copy type-checks clean under this repository's language compiler options.

`language/cli/` reaches into `packages/` of whichever repository holds it, so it was left out of that type-check.

The orchestrator needs nothing: its copy inside this monorepo, `common/app_and_report`, reads
`common/language` directly.
