#!/usr/bin/env bun
/// <reference types="bun" />
/**
 * Run the hospital logic E2E suite: preflight, every file in parallel, a report.
 *
 *   bun run test:e2e:hospital-logic                 # everything
 *   bun run test:e2e:hospital-logic -- --workers 2  # fewer worker processes
 *   bun run test:e2e:hospital-logic -- -t "status flows"   # anything else goes to bun test
 *
 * Environment:
 *   HOSPITAL_APP_DIR   the generated hospital application (default: ../hospital-app beside the
 *                      repo)
 *   E2E_BASE_URL       its backend (default: http://localhost:4001)
 *   E2E_WORKERS        worker processes, one file each at a time (default: 4)
 *   E2E_CONCURRENCY    tests in flight per worker (default: 8)
 *   E2E_KEEP=1         leave the rules, workflows and flows in place afterwards
 *   E2E_RUN_TOKEN      replay an earlier run's names and markers
 *
 * Bun runs the files with `--parallel` (separate worker processes) and the tests
 * inside a file with `--concurrent`; what keeps that safe is in setup/columns.ts.
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const here = import.meta.dir;
const PINNED_BUN = "1.4.6";

const args = process.argv.slice(2);
const option = (flag: string, fallback: string) => {
  const at = args.indexOf(flag);
  if (at < 0) return fallback;
  const value = args[at + 1] ?? fallback;
  args.splice(at, 2);
  return value;
};

const workers = option("--workers", process.env.E2E_WORKERS ?? "4");
const concurrency = option("--concurrency", process.env.E2E_CONCURRENCY ?? "8");
const token =
  (process.env.E2E_RUN_TOKEN ||=
    Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36));
const resultsDir = (process.env.E2E_RESULTS_DIR ||= join(
  here,
  "..",
  "..",
  "test-results",
  "hospital-logic",
  token
));
const baseUrl = (process.env.E2E_BASE_URL ||= "http://localhost:4001");

// ── Preflight ──────────────────────────────────────────────────────────────

if (Bun.version !== PINNED_BUN) {
  const [major, minor, patch] = Bun.version.split(".").map(Number) as [number, number, number];
  if (major < 1 || (major === 1 && (minor < 4 || (minor === 4 && patch < 5)))) {
    console.error(`Bun ${Bun.version} has no 'bun test --parallel'. Use Bun ${PINNED_BUN}.`);
    process.exit(1);
  }
  console.warn(
    `! Bun ${Bun.version}; this repository pins ${PINNED_BUN}. ` +
      "The suite runs, but say so in any report."
  );
}

try {
  const answer = await fetch(`${baseUrl}/api/auth/get-session`, {
    signal: AbortSignal.timeout(5000),
  });
  if (answer.status >= 500) throw new Error(`answered ${answer.status}`);
} catch (error) {
  console.error(
    `No hospital backend answering at ${baseUrl} (${(error as Error).message}).\n` +
      "Generate and start it first — see tests/hospital-logic-e2e/README.md."
  );
  process.exit(1);
}

console.log(`Hospital logic E2E — run ${token}`);
console.log(`  backend ${baseUrl}, ${workers} workers × ${concurrency} concurrent tests`);
console.log(`  results ${resultsDir}\n`);

// ── Run ────────────────────────────────────────────────────────────────────

const started = Date.now();
const child = Bun.spawn(
  [
    process.execPath,
    "test",
    `--parallel=${workers}`,
    "--concurrent",
    `--max-concurrency=${concurrency}`,
    "--timeout=300000",
    "./catalogue",
    "./suites",
    ...args,
  ],
  { cwd: here, stdio: ["inherit", "inherit", "inherit"], env: process.env }
);
const code = await child.exited;
const seconds = Math.round((Date.now() - started) / 1000);

// ── Report ─────────────────────────────────────────────────────────────────

interface Line {
  category: string;
  scenario: string;
  table: string;
  kind: string;
  exercised: string;
}

const lines: Line[] = existsSync(resultsDir)
  ? readdirSync(resultsDir)
      .filter((f) => f.endsWith(".jsonl"))
      .flatMap((f) => readFileSync(join(resultsDir, f), "utf8").trim().split("\n").filter(Boolean))
      .map((l) => JSON.parse(l) as Line)
  : [];

const by = (category: string) => lines.filter((l) => l.category === category);
const kinds = (category: string) => {
  const counts = new Map<string, number>();
  for (const l of by(category)) counts.set(l.kind, (counts.get(l.kind) ?? 0) + 1);
  return [...counts].map(([kind, n]) => `${kind} ${n}`).join(", ");
};
const summary = {
  token,
  bun: Bun.version,
  backend: baseUrl,
  seconds,
  exitCode: code,
  rules: by("rule").length,
  workflows: by("workflow").length,
  statusFlows: by("status-flow").length,
  tables: new Set(lines.map((l) => l.table)).size,
};

mkdirSync(resultsDir, { recursive: true });
writeFileSync(
  join(resultsDir, "report.json"),
  JSON.stringify({ summary, scenarios: lines }, null, 2)
);
writeFileSync(
  join(resultsDir, "report.md"),
  [
    `# Hospital logic E2E — run ${token}`,
    "",
    `Bun ${Bun.version}, backend ${baseUrl}, ${seconds}s, exit code ${code}.`,
    "",
    "| | Created and exercised | By kind |",
    "|---|---|---|",
    `| Business rules | ${summary.rules} | ${kinds("rule")} |`,
    `| Workflows | ${summary.workflows} | ${kinds("workflow")} |`,
    `| Status flows | ${summary.statusFlows} | ${kinds("status-flow")} |`,
    "",
    `Across ${summary.tables} hospital tables.`,
    "",
    "| Scenario | Table | Kind | What it did to a record |",
    "|---|---|---|---|",
    ...[...lines]
      .sort((a, b) => a.scenario.localeCompare(b.scenario))
      .map((l) => `| ${l.scenario} | ${l.table} | ${l.kind} | ${l.exercised} |`),
    "",
  ].join("\n")
);

console.log(
  `\nCreated and exercised: ${summary.rules} business rules, ${summary.workflows} workflows, ` +
    `${summary.statusFlows} status flows across ${summary.tables} tables in ${seconds}s.`
);
console.log(`Report: ${join(resultsDir, "report.md")}`);
process.exit(code);
