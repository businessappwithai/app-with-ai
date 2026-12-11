#!/usr/bin/env bun
/**
 * Read a PostgreSQL statement log (log_statement = 'all') and report the queries
 * an application made: the busiest statement shapes, and the bursts that look
 * like N+1 — one connection running the same shape again and again with
 * different parameters, one row at a time.
 *
 *   bun scripts/qa/sql-log-analyse.ts <postgres.log> [--since <ts>] [--until <ts>]
 *       [--db <name>] [--app <application_name>] [--burst <n>] [--gap-ms <ms>] [--json <out.json>] [--top <n>]
 *
 * The log line prefix must be '%m [%p] %u@%d %a ' (timestamp, pid, user@db,
 * application), which is what the QA run sets with ALTER SYSTEM. A statement
 * continues on lines that do not start with a timestamp.
 *
 * A shape is the statement with every literal, parameter, number and IN list
 * collapsed, so `where id = $1` with a thousand ids is one shape. A burst is
 * `--burst` (default 5) or more consecutive statements of one shape on one
 * backend pid, each within `--gap-ms` (default 50) of the one before. Bursts
 * inside one transaction that insert or update many rows are reported too:
 * they are not N+1 reads, but they are round trips a batch statement could save.
 */

import { writeFileSync } from "node:fs";
import { CONTROL, readStatements, type Statement } from "./pg-log";

const args = process.argv.slice(2);
const file = args[0];
if (!file) {
  console.error("usage: sql-log-analyse.ts <postgres.log> [--since ts] [--until ts] [--db name]");
  process.exit(2);
}
const opt = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const since = opt("since") ? Date.parse(opt("since") as string) : -Infinity;
const until = opt("until") ? Date.parse(opt("until") as string) : Infinity;
const onlyDb = opt("db");
const onlyApp = opt("app");
const burstMin = Number(opt("burst") ?? 5);
const gapMs = Number(opt("gap-ms") ?? 50);
const top = Number(opt("top") ?? 40);

const statements: Statement[] = readStatements(file).filter(
  (s) => s.at >= since && s.at <= until && (!onlyDb || s.db === onlyDb) && (!onlyApp || s.app === onlyApp)
);

const queries = statements.filter((s) => !CONTROL.test(s.shape));

// Busiest shapes.
const byShape = new Map<string, number>();
for (const s of queries) byShape.set(s.shape, (byShape.get(s.shape) ?? 0) + 1);
const busiest = [...byShape.entries()].sort((a, b) => b[1] - a[1]).slice(0, top);

// Bursts: consecutive same-shape statements on one pid, close together in time.
interface Burst {
  shape: string;
  pid: string;
  start: string;
  count: number;
  spanMs: number;
  example: string;
}
const bursts: Burst[] = [];
const byPid = new Map<string, Statement[]>();
for (const s of queries) {
  const list = byPid.get(s.pid) ?? [];
  list.push(s);
  byPid.set(s.pid, list);
}
for (const [pid, list] of byPid) {
  let run: Statement[] = [];
  const close = () => {
    const first = run[0];
    const last = run[run.length - 1];
    if (first && last && run.length >= burstMin) {
      bursts.push({
        shape: first.shape,
        pid,
        start: new Date(first.at).toISOString(),
        count: run.length,
        spanMs: last.at - first.at,
        example: first.sql.replace(/\s+/g, " ").slice(0, 400),
      });
    }
    run = [];
  };
  for (const s of list) {
    const prev = run[run.length - 1];
    if (prev && prev.shape === s.shape && s.at - prev.at <= gapMs) run.push(s);
    else {
      close();
      run = [s];
    }
  }
  close();
}

// Group bursts by shape: how often the pattern happened, and its worst case.
interface Pattern {
  shape: string;
  occurrences: number;
  statements: number;
  worst: number;
  kind: "read" | "write";
  example: string;
}
const patterns = new Map<string, Pattern>();
for (const b of bursts) {
  const p = patterns.get(b.shape) ?? {
    shape: b.shape,
    occurrences: 0,
    statements: 0,
    worst: 0,
    kind: /^(select|with)/.test(b.shape) ? "read" : "write",
    example: b.example,
  };
  p.occurrences += 1;
  p.statements += b.count;
  p.worst = Math.max(p.worst, b.count);
  patterns.set(b.shape, p);
}
const ranked = [...patterns.values()].sort((a, b) => b.statements - a.statements);


// Transactions: every BEGIN … COMMIT/ROLLBACK on one connection, named by its
// first write. A write request is one (or two) of these, so this is what a create,
// an update or a button press costs, and a shape repeated inside one is a loop.
interface TxSummary {
  kind: string;
  count: number;
  avgStatements: number;
  maxStatements: number;
  repeatedInside: Array<{ shape: string; perTx: number }>;
}
const txByKind = new Map<string, { sizes: number[]; repeats: Map<string, number[]> }>();
const allByPid = new Map<string, Statement[]>();
for (const s of statements) {
  const l = allByPid.get(s.pid) ?? [];
  l.push(s);
  allByPid.set(s.pid, l);
}
for (const list of allByPid.values()) {
  let open: Statement[] | null = null;
  for (const s of list) {
    if (/^(begin|start transaction)/.test(s.shape)) {
      open = [];
      continue;
    }
    if (open && /^(commit|rollback)$/.test(s.shape)) {
      const body = open.filter((q) => !CONTROL.test(q.shape));
      const first = body.find((q) => /^(insert|update|delete)/.test(q.shape));
      const kind = first
        ? first.shape.replace(/^(insert into|update|delete from) "?([a-z_]+)"?.*$/, "$1 $2")
        : "read-only";
      const entry = txByKind.get(kind) ?? { sizes: [] as number[], repeats: new Map<string, number[]>() };
      entry.sizes.push(body.length);
      const counts = new Map<string, number>();
      for (const q of body) counts.set(q.shape, (counts.get(q.shape) ?? 0) + 1);
      for (const [shape, n] of counts) {
        if (n > 1) entry.repeats.set(shape, [...(entry.repeats.get(shape) ?? []), n]);
      }
      txByKind.set(kind, entry);
      open = null;
      continue;
    }
    if (open) open.push(s);
  }
}
const transactions: TxSummary[] = [...txByKind.entries()]
  .map(([kind, { sizes, repeats }]) => ({
    kind,
    count: sizes.length,
    avgStatements: Math.round((sizes.reduce((a, b) => a + b, 0) / sizes.length) * 10) / 10,
    maxStatements: Math.max(...sizes),
    repeatedInside: [...repeats.entries()]
      .filter(([, ns]) => ns.length >= Math.max(3, sizes.length * 0.2))
      .map(([shape, ns]) => ({ shape: shape.slice(0, 240), perTx: Math.round((ns.reduce((a, b) => a + b, 0) / ns.length) * 10) / 10 }))
      .sort((a, b) => b.perTx - a.perTx)
      .slice(0, 6),
  }))
  .sort((a, b) => b.count * b.avgStatements - a.count * a.avgStatements);

const summary = {
  file,
  window: { since: opt("since") ?? null, until: opt("until") ?? null },
  statements: statements.length,
  queries: queries.length,
  distinctShapes: byShape.size,
  burstRule: { minimum: burstMin, gapMs },
  patterns: ranked,
  transactions,
  busiest: busiest.map(([shape, count]) => ({ count, shape: shape.slice(0, 300) })),
};

const jsonOut = opt("json");
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(summary, null, 2));

console.log(`${statements.length} statements, ${queries.length} queries, ${byShape.size} shapes`);
console.log(`\nRepeated-shape bursts (>= ${burstMin} in a row on one connection, <= ${gapMs}ms apart):`);
if (ranked.length === 0) console.log("  none");
for (const p of ranked) {
  console.log(
    `  [${p.kind}] ${p.occurrences}x, ${p.statements} statements, worst run ${p.worst}\n    ${p.shape.slice(0, 260)}`
  );
}
console.log(`\nBusiest ${top} shapes:`);
for (const [shape, count] of busiest) console.log(`  ${String(count).padStart(7)}  ${shape.slice(0, 200)}`);

console.log("\nTransactions by first write (count, statements avg / max, shapes repeated inside):");
for (const t of transactions.slice(0, 25)) {
  console.log(`  ${String(t.count).padStart(6)}  avg ${t.avgStatements} max ${t.maxStatements}  ${t.kind}`);
  for (const r of t.repeatedInside) console.log(`          ${r.perTx}x/tx  ${r.shape.slice(0, 170)}`);
}

