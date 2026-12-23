#!/usr/bin/env bun
/**
 * The Enterprise Reporting platform, locally, against this application. ./start.sh runs it; to run it
 * alone:
 *
 *   bun reporting/run-reporting.ts      # from the project root, after the application's first start
 *
 * `--build-only` stops after step 2; `--compiled` serves with bin/app, which `bun compile.ts` makes.
 * In a release (`bun compile.ts --zip`) steps 1 and 2 were done where it was made.
 *
 * 1. Takes the platform's source: reporting/platform, or — in a project written without that copy —
 *    the same directory of the public app-with-ai repository at REPORT_REF.
 * 2. Builds it in reporting/.build (git-ignored). A build is reused until the source changes.
 * 3. Creates the platform's own two databases beside the application's when they are missing, and
 *    loads reporting-pack.json when the pack, or the database, is new.
 * 4. Serves the platform on REPORT_PORT.
 *
 * Options (environment or .env): REPORT_PORT (3100), REPORT_DATABASE_URL (default: the application's
 * server, database <application>_reporting), REPORT_GRAPH_DATABASE_URL (<application>_knowledge),
 * REPORT_AUTH_SECRET, REPORT_ENCRYPTION_KEY, REPORT_ADMIN_PASSWORD, REPORT_BASE_URL.
 */
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

const REPORTING = import.meta.dir;
const PROJECT = resolve(REPORTING, "..");
const APP = join(PROJECT, process.platform === "win32" ? "bin/app.exe" : "bin/app");
const RELEASED = existsSync(join(PROJECT, "bin/release"));
const COMPILED = RELEASED || process.argv.includes("--compiled");
// Set when the Bun running this is the one inside bin/app; bin/app has to be itself again below.
delete process.env.BUN_BE_BUN;
const PLATFORM = join(REPORTING, "platform");
const CHECKOUT = join(REPORTING, ".checkout");
const BUILD = join(REPORTING, ".build");
const PACK = join(REPORTING, "reporting-pack.json");
const ACCOUNTS = join(REPORTING, "password_list.txt");
/** Written only with the chat assistant, whose gateway serves the platform under /report. */
const OVERLAY = join(REPORTING, "subpath-overlay.ts");
const BASE = existsSync(OVERLAY) ? "/report" : "";
const REPOSITORY = "https://github.com/businessappwithai/app-with-ai.git";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function readEnv(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(file)) return out;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (match) out[match[1]!] = match[2]!.trim().replace(/^"(.*)"$/, "$1");
  }
  return out;
}

const env = { ...readEnv(join(PROJECT, ".env")), ...process.env } as Record<
  string,
  string | undefined
>;
const PORT = env.REPORT_PORT || "3100";
const APP_DATABASE_URL =
  process.env.DATABASE_URL ||
  readEnv(join(PROJECT, "backend/.env")).DATABASE_URL ||
  fail("DATABASE_URL is not set in backend/.env, so there is no application database to report on.");

function run(command: string[], cwd: string, extra: Record<string, string> = {}): void {
  const [program = "", ...args] = command;
  const result = spawnSync(program, args, {
    cwd,
    stdio: "inherit",
    windowsHide: true,
    env: { ...process.env, ...extra },
  });
  if (result.status !== 0) {
    fail(`${command.join(" ")} failed (exit ${result.status ?? result.signal}).`);
  }
}

// 1. The source.
function source(): string {
  if (existsSync(join(PLATFORM, "package.json"))) return PLATFORM;
  const ref = env.REPORT_REF || "main";
  const stamp = join(CHECKOUT, ".ref");
  if (!existsSync(stamp) || readFileSync(stamp, "utf8") !== ref) {
    console.log(`fetching the reporting platform (${ref})`);
    rmSync(CHECKOUT, { recursive: true, force: true });
    mkdirSync(CHECKOUT, { recursive: true });
    run(["git", "init", "-q"], CHECKOUT);
    run(["git", "remote", "add", "origin", REPOSITORY], CHECKOUT);
    run(["git", "sparse-checkout", "set", "reporting"], CHECKOUT);
    run(["git", "fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", ref], CHECKOUT);
    run(["git", "checkout", "-q", "FETCH_HEAD"], CHECKOUT);
    writeFileSync(stamp, ref);
  }
  return join(CHECKOUT, "reporting");
}

// 2. The build, reused while nothing it was made from has changed.
function fingerprint(...paths: string[]): string {
  const hash = new Bun.CryptoHasher("sha256");
  const visit = (directory: string, name: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : 1
    )) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      const inner = `${name}/${entry.name}`;
      if (entry.isDirectory()) visit(join(directory, entry.name), inner);
      else if (entry.isFile()) {
        hash.update(inner).update("\0").update(readFileSync(join(directory, entry.name)));
      }
    }
  };
  for (const path of paths) {
    if (existsSync(join(path, "package.json"))) visit(path, "");
    else if (existsSync(path)) hash.update(readFileSync(path));
  }
  return hash.digest("hex");
}

/** The sign-in screen's list of seeded accounts, which the image adds the same way (Dockerfile). */
const DEMO_ACCOUNTS = `import { createFileRoute } from "@tanstack/react-router";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
export const Route = createFileRoute("/api/sys/demo-accounts")({
  server: {
    handlers: {
      GET: async () => {
        const file = join(process.cwd(), "password_list.txt");
        const list = existsSync(file) ? JSON.parse(readFileSync(file, "utf-8")) : {};
        return Response.json({ accounts: list.report ?? [], password: list.reportPassword ?? "" });
      },
    },
  },
});
`;

function build(): void {
  const from = source();
  const built = join(BUILD, ".built");
  const wanted = fingerprint(from, OVERLAY, import.meta.path);
  if (existsSync(built) && readFileSync(built, "utf8") === wanted) return;
  console.log("building the reporting platform");
  rmSync(BUILD, { recursive: true, force: true });
  cpSync(from, BUILD, {
    recursive: true,
    filter: (file) => !/[\\/](node_modules|dist)$/.test(file),
  });
  mkdirSync(join(BUILD, "src/routes/api/sys"), { recursive: true });
  writeFileSync(join(BUILD, "src/routes/api/sys/demo-accounts.ts"), DEMO_ACCOUNTS);
  if (BASE) run(["bun", OVERLAY, "--dir", BUILD, "--base", BASE], PROJECT);
  run(["bun", "install"], BUILD);
  run(["bun", "run", "build"], BUILD, { NODE_ENV: "production" });
  writeFileSync(built, wanted);
}
if (!RELEASED) build();
if (process.argv.includes("--build-only")) process.exit(0);
if (existsSync(ACCOUNTS)) cpSync(ACCOUNTS, join(BUILD, "password_list.txt"));

if (COMPILED && !existsSync(APP)) fail("bin/app is missing. Run: bun compile.ts");

// 3. The platform's databases. Never the application's: a regeneration drops those tables.
function sibling(suffix: string): string {
  const url = new URL(APP_DATABASE_URL);
  url.pathname = `${url.pathname}_${suffix}`;
  return url.toString();
}

const databaseName = (url: string): string => decodeURIComponent(new URL(url).pathname.slice(1));

/** Creates the database when the server has none of that name. Returns whether it did. */
async function ensureDatabase(url: string): Promise<boolean> {
  const name = databaseName(url);
  const server = new Bun.SQL(APP_DATABASE_URL, { max: 1 });
  try {
    const found = await server`SELECT 1 FROM pg_database WHERE datname = ${name}`;
    if (found.length > 0) return false;
    await server.unsafe(`CREATE DATABASE "${name.replaceAll('"', '""')}"`);
    return true;
  } catch (error) {
    return fail(
      `The reporting platform needs a database called ${name}, and it could not be created: ` +
        `${(error as Error).message}. Create it, or name another in .env as REPORT_DATABASE_URL.`
    );
  } finally {
    await server.end();
  }
}

const DATABASE_URL = env.REPORT_DATABASE_URL || sibling("reporting");
const GRAPH_DATABASE_URL = env.REPORT_GRAPH_DATABASE_URL || sibling("knowledge");
const created = env.REPORT_DATABASE_URL ? false : await ensureDatabase(DATABASE_URL);
if (!env.REPORT_GRAPH_DATABASE_URL) await ensureDatabase(GRAPH_DATABASE_URL);

const gateway = env.PUBLIC_ORIGIN || `http://localhost:${env.GATEWAY_PORT || "4080"}`;
const own = `http://localhost:${PORT}`;
const platformEnv: Record<string, string> = {
  NODE_ENV: "production",
  // CopilotKit reports usage to its maker unless told not to.
  COPILOTKIT_TELEMETRY_DISABLED: "true",
  DO_NOT_TRACK: "1",
  PORT,
  PUBLIC_DIR: join(BUILD, "dist/client"),
  DATABASE_URL,
  GRAPH_DATABASE_URL,
  AUTH_SECRET: env.REPORT_AUTH_SECRET || "change-me-in-production-at-least-32-chars",
  ENCRYPTION_KEY: env.REPORT_ENCRYPTION_KEY || "0".repeat(64),
  BETTER_AUTH_URL: env.REPORT_BASE_URL || (BASE ? gateway : own),
  CORS_ORIGIN: BASE ? `${gateway},${own}` : own,
  CHAT_BRIDGE_SECRET: env.CHAT_BRIDGE_SECRET || "",
  ...(env.MCP_STATE_SECRET
    ? { REPORTING_MCP_ENABLED: "1", MCP_STATE_SECRET: env.MCP_STATE_SECRET }
    : {}),
  ...(BASE
    ? {
        CHAT_EMBED: "1",
        CHAT_SWITCHES_URL: "http://127.0.0.1:4200/chat/switches",
        CHAT_URL: "/chat/",
      }
    : {}),
};

// The seeder updates by name, so running it again is safe; it is skipped because it takes a while.
const seeded = join(BUILD, ".seeded");
const pack = `${fingerprint(PACK)} ${databaseName(DATABASE_URL)}`;
if (created || !existsSync(seeded) || readFileSync(seeded, "utf8") !== pack) {
  console.log(`loading the reports into ${databaseName(DATABASE_URL)}`);
  run(COMPILED ? [APP, "reporting-seed"] : ["bun", "scripts/seed-reporting-pack.ts"], BUILD, {
    ...platformEnv,
    APP_DATABASE_URL,
    REPORTING_PACK: PACK,
    SEED_ADMIN_PASSWORD: env.REPORT_ADMIN_PASSWORD || "admin",
  });
  writeFileSync(seeded, pack);
}

// 4. The platform.
const server = Bun.spawn(COMPILED ? [APP, "reporting"] : ["bun", "server-static-wrapper.mjs"], {
  cwd: BUILD,
  windowsHide: true,
  stdout: "inherit",
  stderr: "inherit",
  env: { ...process.env, ...platformEnv },
});
let stopping = false;
const stop = () => {
  stopping = true;
  server.kill();
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
console.log(`Enterprise Reporting: ${own}${BASE}/`);
const code = await server.exited;
process.exit(stopping ? 0 : code || 1);
