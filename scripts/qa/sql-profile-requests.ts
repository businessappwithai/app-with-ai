#!/usr/bin/env bun
/**
 * Count the SQL each HTTP request costs a generated backend, and find the
 * requests whose statement count grows with the size of the answer (N+1).
 *
 * Start a second backend for the generated application with its own
 * application_name, so its statements can be told apart in the PostgreSQL log
 * from whatever else is running:
 *
 *   PGAPPNAME=sqlprofile PORT=4011 bun run start     (in the generated backend)
 *
 * with log_statement = 'all' and log_line_prefix = '%m [%p] %u@%d %a '. Then:
 *
 *   bun scripts/qa/sql-profile-requests.ts --base http://127.0.0.1:4011 \
 *     --log /var/log/postgresql/postgresql-16-main.log --requests requests.txt \
 *     [--app sqlprofile] [--out report.json] [--md report.md] [--trace <label text>]
 *
 * requests.txt holds one request per line: `GET /api/bus/encounter?limit=5`, or
 * `POST /api/bus/encounter {"json":"body"}`. A line `SCALE /api/bus/encounter 5 100`
 * runs the list at both page sizes and reports whether its statement count grew.
 * `$LAST` is the id of the record the last POST created and `$VERSION` its latest
 * version; a line ending ` IF-MATCH` sends `If-Match: "$VERSION"`. A line
 * `TRANSITION /api/bus/<entity>/$LAST` reads the record's actions (not measured)
 * and presses the first one (measured). `@payloads.json#key` as a body reads
 * `payload` from that file's entry.
 * The requests run one at a time with a quiet gap, so each statement falls in the
 * window of the request that caused it.
 */

import { writeFileSync } from "node:fs";
import { CONTROL, readStatements, type Statement } from "./pg-log";

const args = process.argv.slice(2);
const opt = (name: string, fallback?: string): string => {
  const i = args.indexOf(`--${name}`);
  const value = i >= 0 ? args[i + 1] : fallback;
  if (value === undefined) {
    console.error(`--${name} is required`);
    process.exit(2);
  }
  return value;
};
const base = opt("base", "http://127.0.0.1:4011");
const logFile = opt("log", "/var/log/postgresql/postgresql-16-main.log");
const requestsFile = opt("requests");
const app = opt("app", "sqlprofile");
const origin = opt("origin", "http://localhost:4000");
const email = opt("email", "admin@admin.com");
const password = opt("password", "admin123");
const gapMs = Number(opt("gap-ms", "400"));

interface Call {
  label: string;
  method: string;
  path: string;
  body?: string;
  start: number;
  end: number;
  status: number;
  rows?: number;
}

let cookie = "";
async function signIn(): Promise<void> {
  const res = await fetch(`${base}/api/auth/sign-in/email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ email, password }),
  });
  const set = res.headers.getSetCookie?.() ?? [];
  cookie = set.map((c) => c.split(";")[0]).join("; ");
  if (!res.ok || !cookie) throw new Error(`sign-in failed: ${res.status}`);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const vars: Record<string, string> = {};
const fill = (text: string) => text.replace(/\$(LAST|VERSION)\b/g, (_, k: string) => vars[k] ?? "");

/** A JSON object of an answer, or undefined when the value is not one. */
function objectOf(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** The list an answer carries: the answer itself, or the first of `keys` that holds one. */
function listIn(json: unknown, ...keys: string[]): unknown[] | undefined {
  if (Array.isArray(json)) return json;
  const body = objectOf(json);
  for (const key of keys) if (Array.isArray(body?.[key])) return body[key] as unknown[];
  return undefined;
}

async function call(
  label: string,
  method: string,
  path: string,
  body?: string,
  ifMatch = false
): Promise<Call & { json?: unknown }> {
  await sleep(gapMs);
  const start = Date.now();
  const res = await fetch(`${base}${path}`, {
    method,
    headers: {
      cookie,
      origin,
      ...(body ? { "content-type": "application/json" } : {}),
      ...(ifMatch ? { "if-match": `"${vars.VERSION ?? ""}"` } : {}),
    },
    body,
  });
  const text = await res.text();
  const end = Date.now();
  let rows: number | undefined;
  let json: unknown;
  try {
    json = JSON.parse(text);
    const list = listIn(json, "data", "items", "rows");
    if (list) rows = list.length;
    const record = objectOf(objectOf(json)?.data) ?? objectOf(json);
    if (method === "POST" && res.ok && record?.id && !/\/transition$/.test(path))
      vars.LAST = String(record.id);
    if (res.ok && record?.version !== undefined) vars.VERSION = String(record.version);
  } catch {
    // not JSON
  }
  if (!res.ok) console.error(`  ${res.status} ${method} ${path}: ${text.slice(0, 200)}`);
  return { label, method, path, body, start, end, status: res.status, rows, json };
}

async function readBody(spec: string): Promise<string> {
  if (!spec.startsWith("@")) return spec;
  const [file, key] = spec.slice(1).split("#");
  const all = JSON.parse(await Bun.file(file as string).text());
  return JSON.stringify(all[key as string].payload);
}

await signIn();
const calls: Call[] = [];
const scales: Array<{ path: string; small: Call; large: Call }> = [];
const lines = (await Bun.file(requestsFile).text())
  .split("\n")
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith("#"));
for (const line of lines) {
  const [verb, path, ...rest] = line.split(" ");
  if (!verb || !path) continue;
  if (verb === "SCALE") {
    const [small = "5", large = "100"] = rest;
    const sep = path.includes("?") ? "&" : "?";
    const a = await call(`${path} limit=${small}`, "GET", `${path}${sep}page=1&limit=${small}`);
    const b = await call(`${path} limit=${large}`, "GET", `${path}${sep}page=1&limit=${large}`);
    calls.push(a, b);
    scales.push({ path, small: a, large: b });
  } else if (verb === "TRANSITION") {
    const target = fill(path);
    const current = await call("(read)", "GET", target);
    const actions = await call("(actions)", "GET", `${target}/actions`);
    const first = objectOf(listIn(actions.json, "data", "actions")?.[0]);
    if (current.json && first) {
      const event = first.event ?? first.name ?? first.id;
      calls.push(
        await call(
          `TRANSITION ${path} (${event})`,
          "POST",
          `${target}/transition`,
          JSON.stringify({ event }),
          true
        )
      );
    } else console.error(`  no action to press on ${target}`);
  } else {
    const ifMatch = rest[rest.length - 1] === "IF-MATCH";
    const bodyParts = ifMatch ? rest.slice(0, -1) : rest;
    const body = bodyParts.length ? fill(await readBody(bodyParts.join(" "))) : undefined;
    calls.push(await call(`${verb} ${path}`, verb, fill(path), body, ifMatch));
  }
}
await sleep(1500); // let the log catch up

const statements = readStatements(logFile).filter((s) => s.app === app);
// Allow for clock skew between this process and the server's log by a few ms.
const SKEW = 5;
const inWindow = (c: Call) =>
  statements.filter(
    (s) => s.at >= c.start - SKEW && s.at <= c.end + SKEW && !CONTROL.test(s.shape)
  );

interface Profile {
  label: string;
  status: number;
  rows?: number;
  ms: number;
  queries: number;
  repeated: Array<{ shape: string; count: number }>;
}
const profile = (c: Call): Profile => {
  const qs: Statement[] = inWindow(c);
  const byShape = new Map<string, number>();
  for (const s of qs) byShape.set(s.shape, (byShape.get(s.shape) ?? 0) + 1);
  return {
    label: c.label,
    status: c.status,
    rows: c.rows,
    ms: c.end - c.start,
    queries: qs.length,
    repeated: [...byShape.entries()]
      .filter(([, n]) => n > 1)
      .sort((a, b) => b[1] - a[1])
      .map(([shape, count]) => ({ shape: shape.slice(0, 240), count })),
  };
};

const profiles = calls.map(profile);
const scaleResults = scales.map(({ path, small, large }) => {
  const a = profile(small);
  const b = profile(large);
  return {
    path,
    small: { rows: a.rows, queries: a.queries },
    large: { rows: b.rows, queries: b.queries },
    nPlusOne: b.queries > a.queries && (b.rows ?? 0) > (a.rows ?? 0),
  };
});

const out = opt("out", "");
if (out) writeFileSync(out, JSON.stringify({ base, app, profiles, scaleResults }, null, 2));

const md: string[] = [];
md.push(
  "| Request | Status | Rows | ms | Queries | Repeated shapes |",
  "|---|---|---|---|---|---|"
);
for (const p of profiles) {
  const rep = p.repeated.map((r) => `${r.count}× \`${r.shape.slice(0, 90)}\``).join("<br>") || "—";
  md.push(`| \`${p.label}\` | ${p.status} | ${p.rows ?? ""} | ${p.ms} | ${p.queries} | ${rep} |`);
}
md.push(
  "",
  "| List | Small page (rows → queries) | Large page (rows → queries) | Grows with rows? |",
  "|---|---|---|---|"
);
for (const s of scaleResults) {
  md.push(
    `| \`${s.path}\` | ${s.small.rows} → ${s.small.queries} | ${s.large.rows} → ${s.large.queries} | ${s.nPlusOne ? "**yes — N+1**" : "no"} |`
  );
}
const mdOut = opt("md", "");
if (mdOut) writeFileSync(mdOut, `${md.join("\n")}\n`);
console.log(md.join("\n"));

// --trace <text>: the statement sequence of every request whose label contains it.
const trace = opt("trace", "");
if (trace) {
  for (const c of calls.filter((c) => c.label.includes(trace))) {
    console.log(`\n--- ${c.label} (${c.status})`);
    for (const st of inWindow(c)) {
      console.log(`  [${st.pid}] ${st.sql.replace(/\s+/g, " ").slice(0, 200)}`);
    }
  }
}
