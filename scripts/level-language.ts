#!/usr/bin/env bun
/**
 * Bring another repository's copy of the EML language level with this one.
 *
 *   bun scripts/level-language.ts --target <checkout> [--check] [--language-dir <dir>]
 *
 * `common/language/` is the canonical copy here. Two other repositories carry
 * their own, and nothing propagates a change to them: the orchestrator (whose
 * copy inside this monorepo, `common/app_and_report`, already reads this one)
 * and the reporting platform, `businessappwithai/enterprise_reporting_tanstack`,
 * whose copy is `language/` with the definition under its older name,
 * `erdwithai-language.json`. Run this in a checkout of that repository.
 *
 * What it writes into the target's language directory:
 *
 * - every top-level module of `common/language` (`checker.ts`, `fixer.ts`,
 *   `field-properties.ts`, `dictionary-directives.ts`, `cron.ts`, …), always:
 *   the checker imports the new ones, so leaving one out breaks it;
 * - the definition as `appwithai-language.json`, which the copied code reads,
 *   and also over `erdwithai-language.json` when the target has that file, so
 *   the target's own readers see the same definition;
 * - `browser/`, `cli/`, `grammar/`, `spec/` (and `examples/` with
 *   `--with-examples`) only where the target already has that directory;
 * - the llmtext chunks of `website/llmtext/` into the target's `llmtext/` or
 *   `website/llmtext/`, when it has one, for the files it already carries.
 *
 * `--check` writes nothing and exits 1 when anything differs, so the target's
 * CI can hold its copy level. Either way it prints each file as added, changed
 * or the same, and the target's own checks to run next.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const SOURCE = join(ROOT, "common/language");
const LLMTEXT = join(ROOT, "website/llmtext");
const DEFINITION = "appwithai-language.json";
const OLD_DEFINITION = "erdwithai-language.json";
const SUBTREES = ["browser", "cli", "grammar", "spec"];
const SKIP = new Set(["node_modules", "dist", ".DS_Store"]);

interface Options {
  target: string;
  check: boolean;
  languageDir?: string;
  withExamples: boolean;
}

function parseArgs(argv: string[]): Options {
  const value = (flag: string) => {
    const at = argv.indexOf(flag);
    return at >= 0 ? argv[at + 1] : undefined;
  };
  const target = value("--target");
  if (!target) {
    console.error("usage: bun scripts/level-language.ts --target <checkout> [--check] [--language-dir <dir>] [--with-examples]");
    process.exit(2);
  }
  return {
    target: resolve(target),
    check: argv.includes("--check"),
    languageDir: value("--language-dir"),
    withExamples: argv.includes("--with-examples"),
  };
}

/** Every file under a directory, relative to it, skipping build output and checker reports. */
function filesUnder(dir: string): string[] {
  const out: string[] = [];
  const walk = (at: string) => {
    for (const name of readdirSync(at)) {
      if (SKIP.has(name) || name.endsWith(".error")) continue;
      const full = join(at, name);
      if (statSync(full).isDirectory()) walk(full);
      else out.push(relative(dir, full));
    }
  };
  walk(dir);
  return out.sort();
}

function findLanguageDir(options: Options): string {
  if (options.languageDir) return resolve(options.target, options.languageDir);
  for (const candidate of ["language", "common/language"]) {
    const dir = join(options.target, candidate);
    if (existsSync(dir) && statSync(dir).isDirectory()) return dir;
  }
  console.error(
    `No language directory in ${options.target} (looked for language/ and common/language/). ` +
      "Pass --language-dir <dir>."
  );
  process.exit(2);
}

type Outcome = "added" | "changed" | "same";

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  const target = findLanguageDir(options);
  const plan: Array<{ from: string; to: string }> = [];

  // Top-level modules and the definition: always.
  for (const name of readdirSync(SOURCE)) {
    const full = join(SOURCE, name);
    if (statSync(full).isDirectory() || SKIP.has(name) || name.endsWith(".error")) continue;
    plan.push({ from: full, to: join(target, name) });
  }
  if (existsSync(join(target, OLD_DEFINITION))) {
    plan.push({ from: join(SOURCE, DEFINITION), to: join(target, OLD_DEFINITION) });
  }

  // Subtrees the target already carries.
  const subtrees = options.withExamples ? [...SUBTREES, "examples"] : SUBTREES;
  for (const tree of subtrees) {
    if (!existsSync(join(target, tree))) continue;
    for (const file of filesUnder(join(SOURCE, tree))) {
      plan.push({ from: join(SOURCE, tree, file), to: join(target, tree, file) });
    }
  }

  // The llmtext chunks, where the target keeps them.
  const llmtext = ["llmtext", "website/llmtext"]
    .map((dir) => join(options.target, dir))
    .find((dir) => existsSync(dir));
  if (llmtext) {
    for (const file of filesUnder(LLMTEXT)) {
      if (existsSync(join(llmtext, file))) plan.push({ from: join(LLMTEXT, file), to: join(llmtext, file) });
    }
  }

  const outcomes: Record<Outcome, string[]> = { added: [], changed: [], same: [] };
  for (const { from, to } of plan) {
    const bytes = readFileSync(from);
    const outcome: Outcome = !existsSync(to)
      ? "added"
      : Buffer.compare(readFileSync(to), bytes) === 0
        ? "same"
        : "changed";
    outcomes[outcome].push(relative(options.target, to));
    if (outcome !== "same" && !options.check) {
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, bytes);
    }
  }

  const verb = options.check ? "would be " : "";
  for (const outcome of ["added", "changed"] as const) {
    for (const file of outcomes[outcome]) console.log(`  ${outcome.padEnd(7)} ${file}`);
  }
  console.log(
    `${outcomes.added.length} ${verb}added, ${outcomes.changed.length} ${verb}changed, ` +
      `${outcomes.same.length} already level — in ${relative(process.cwd(), target) || "."}`
  );

  const differs = outcomes.added.length + outcomes.changed.length > 0;
  if (options.check) {
    if (differs) {
      console.error("✗ the language copy is not level. Run without --check to write it.");
      process.exit(1);
    }
    console.log("✓ the language copy is level");
    return;
  }
  if (differs) {
    console.log(
      [
        "",
        "Next, in the target repository:",
        "  bun install",
        "  bun run type-check            # its own type-check over the language directory",
        "  # rebuild anything that bundles the checker or the definition (its checker.js /",
        "  # fixer.js, or whatever its build:language-tools step is), then run its tests",
        `  bun scripts/level-language.ts --target ${options.target} --check   # from this repository`,
      ].join("\n")
    );
  }
}

main();
