/**
 * One command that answers "is this shippable?" — the §0.2 Definition of Done, executed.
 *
 * Each gate maps to a requirement: zero type errors and zero lint warnings, layering intact,
 * generated bundles current, migrations in parity, unit and integration tests green, retrieval
 * and agent behavior above their floors, and the device app proven in a real browser.
 */
import { spawn } from "node:child_process";
import { isMainModule } from "./is-main.js";

interface Gate {
  name: string;
  requirement: string;
  command: string;
  args: string[];
  /** Gates that need a browser or a long build are skipped with --fast. */
  slow?: boolean;
}

const GATES: Gate[] = [
  {
    name: "generated bundles",
    requirement: "committed bundles match their sources",
    command: "bun", args: ["scripts/gen-mobile-migrations.ts", "--check"],
  },
  {
    name: "generated agent packages",
    requirement: "agents/* and the shipped bundle agree",
    command: "bun", args: ["scripts/gen-agent-packages.ts", "--check"],
  },
  {
    name: "typecheck",
    requirement: "§0.2 — zero TypeScript errors",
    command: "tsc", args: ["-p", "tsconfig.json", "--pretty", "false"],
  },
  {
    name: "lint",
    requirement: "§0.2 — zero lint warnings",
    command: "eslint", args: [".", "--max-warnings", "0"],
  },
  {
    name: "layering",
    requirement: "§0.5 — dependencies point inward; no SDK leaks (I-1)",
    command: "bun", args: ["scripts/check-deps.ts"],
  },
  {
    name: "migration parity",
    requirement: "I-2 — every synced table exists on both sides",
    command: "bun", args: ["scripts/migrate.ts", "--check-only"],
  },
  {
    name: "android kotlin",
    requirement: "the shell type-checks against the Android framework (SDK needed for resources)",
    command: "bun", args: ["scripts/check-kotlin.ts"],
  },
  {
    name: "android behavior",
    requirement: "the shell's Kotlin runs under Robolectric, not just compiles",
    command: "bun", args: ["scripts/check-android-tests.ts"], slow: true,
  },
  {
    name: "unit tests",
    requirement: "§0.8 — ports exercised through fakes",
    command: "vitest", args: ["run"],
  },
  {
    name: "integration tests",
    requirement: "§0.8 — real PGlite + pgvector (server suites need DATABASE_URL)",
    command: "vitest", args: ["run", "--config", "vitest.integration.config.ts"],
  },
  {
    name: "rag eval",
    requirement: "Part II §108 — retrieval above its floor",
    command: "bun", args: ["tests/eval/rag-eval.ts"],
  },
  {
    name: "agent eval",
    requirement: "Part II §109 — grounded, scoped, disclosed behavior",
    command: "bun", args: ["tests/eval/agent-eval.ts"],
  },
  {
    name: "device app end-to-end",
    requirement: "the app works in a real browser, including voice",
    command: "bun", args: ["tests/e2e/run-e2e.ts"], slow: true,
  },
];

interface GateResult {
  gate: Gate;
  passed: boolean;
  durationMs: number;
  output: string;
}

function run(gate: Gate): Promise<GateResult> {
  return new Promise((resolve) => {
    const started = Date.now();
    // `--bun`: a package's own command runs on Bun, not on the Node its first line names.
    const args = gate.command === "bun" ? gate.args : ["--bun", gate.command, ...gate.args];
    const child = spawn("bun", args, {
      stdio: ["ignore", "pipe", "pipe"],
    });

    let output = "";
    child.stdout.on("data", (d: Buffer) => { output += d.toString(); });
    child.stderr.on("data", (d: Buffer) => { output += d.toString(); });
    child.on("close", (code) => {
      resolve({ gate, passed: code === 0, durationMs: Date.now() - started, output });
    });
  });
}

async function main(): Promise<void> {
  const fast = process.argv.includes("--fast");
  const gates = GATES.filter((g) => !(fast && g.slow === true));

  console.log(`QA — ${gates.length} gates\n`);
  const results: GateResult[] = [];

  for (const gate of gates) {
    process.stdout.write(`  ${gate.name.padEnd(26)}`);
    const result = await run(gate);
    results.push(result);
    console.log(`${result.passed ? "ok  " : "FAIL"}  ${(result.durationMs / 1000).toFixed(1)}s`);
    if (!result.passed) {
      console.log(`\n    ${gate.requirement}`);
      console.log(result.output.split("\n").slice(-25).map((l) => `    ${l}`).join("\n"));
    }
  }

  const failed = results.filter((r) => !r.passed);
  console.log(`\n${results.length - failed.length}/${results.length} gates passed`);
  if (failed.length > 0) {
    console.log(`failed: ${failed.map((f) => f.gate.name).join(", ")}`);
    process.exit(1);
  }
}

if (isMainModule(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
