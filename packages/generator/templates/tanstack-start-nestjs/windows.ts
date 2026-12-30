#!/usr/bin/env bun
/**
 * What start.sh and stop.sh do, for a release on Windows, which has no bash. Its start.cmd and
 * stop.cmd run this with the Bun inside bin/app.exe; `bun compile.ts --share --for windows-x64`
 * makes them.
 *
 *   start.cmd      migrate the database, then start the application and everything beside it
 *   stop.cmd       stop what start.cmd started, and nothing else
 *
 * `set REPORTING=off` (or CHAT, MOBILE) before start.cmd leaves one out. To run the project itself
 * on Windows, use Docker, or WSL and start.sh.
 */
import { randomBytes } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = import.meta.dir;
const WINDOWS = process.platform === "win32";
const APP = join(ROOT, WINDOWS ? "bin/app.exe" : "bin/app");
const PIDS = join(ROOT, ".app.pids");
const NAME = "stop" === process.argv[2] ? "stop" : "start";
// Set because the Bun running this is the one inside bin/app; a server has to be bin/app itself.
delete process.env.BUN_BE_BUN;
process.env.COPILOTKIT_TELEMETRY_DISABLED = "true";
process.env.DO_NOT_TRACK = "1";

const log = (message: string): void => console.log(`[${NAME}] ${message}`);
const at = (file: string): string => join(ROOT, file);

function readEnv(file: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(at(file))) return out;
  for (const line of readFileSync(at(file), "utf8").split("\n")) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line.trim());
    if (match) out[match[1]!] = match[2]!.trim().replace(/^"(.*)"$/, "$1");
  }
  return out;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

const started = (): { service: string; pid: number }[] =>
  (existsSync(PIDS) ? readFileSync(PIDS, "utf8") : "")
    .split("\n")
    .map((line) => line.trim().split(" "))
    .filter(([service, pid]) => service && Number(pid) > 0)
    .map(([service, pid]) => ({ service: service!, pid: Number(pid) }));

/** The process and everything it started. */
function end(pid: number): void {
  if (WINDOWS) {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    return;
  }
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    // Already gone.
  }
}

async function stop(): Promise<boolean> {
  const running = started().filter(({ pid }) => alive(pid));
  for (const { pid } of running) end(pid);
  for (let i = 0; i < 30 && running.some(({ pid }) => alive(pid)); i++) await Bun.sleep(500);
  const left = running.filter(({ pid }) => alive(pid));
  if (left.length > 0) {
    log(`still running: ${left.map(({ service, pid }) => `${service} (process ${pid})`).join(", ")}`);
    process.exit(1);
  }
  rmSync(PIDS, { force: true });
  return running.length > 0;
}

async function fail(message: string, logfile?: string): Promise<never> {
  console.error(`[${NAME}] ${message}`);
  if (logfile) console.error(tail(logfile));
  await stop();
  process.exit(1);
}

const tail = (logfile: string): string =>
  existsSync(at(logfile)) ? readFileSync(at(logfile), "utf8").trimEnd().split("\n").slice(-20).join("\n") : "";

const answers = (url: string): Promise<boolean> =>
  fetch(url, { redirect: "manual", signal: AbortSignal.timeout(2000) }).then(() => true, () => false);

/** Starts a server that goes on after this script and its window are closed. */
function launch(service: string, folder: string, logfile: string, words: string[], env: Record<string, string>): number {
  const output = openSync(at(logfile), "w");
  const child = spawn(APP, words, {
    cwd: at(folder),
    env: { ...process.env, ...env },
    stdio: ["ignore", output, output],
    detached: true,
    windowsHide: true,
  });
  child.on("error", (error) => console.error(`[${NAME}] ${service}: ${error.message}`));
  child.unref();
  closeSync(output);
  const pid = child.pid ?? 0;
  writeFileSync(PIDS, `${service} ${pid}\n`, { flag: "a" });
  return pid;
}

/** True when it answers; false when it stopped, or the time ran out. */
async function ready(url: string, pid: number, seconds: number): Promise<boolean> {
  for (const until = Date.now() + seconds * 1000; Date.now() < until; await Bun.sleep(1000)) {
    if (!pid || !alive(pid)) return false;
    if (await answers(url)) return true;
  }
  return false;
}

/** A release made to be shared carries no secrets: its first start makes them, the same in both files. */
function firstStart(): void {
  const marker = at("bin/first-start");
  if (!existsSync(marker)) return;
  for (const name of readFileSync(marker, "utf8").split("\n").map((line) => line.trim()).filter(Boolean)) {
    const value = randomBytes(32).toString("hex");
    // Bun reads .env before this runs; the empty value it found must not reach the servers.
    if (!process.env[name]) delete process.env[name];
    for (const file of [".env", "backend/.env"]) {
      writeFileSync(at(file), readFileSync(at(file), "utf8").replace(new RegExp(`^${name}=\\r?$`, "m"), `${name}=${value}`));
    }
  }
  rmSync(marker);
  log("first start: made this copy's own secrets, in .env and backend\\.env");
}

async function start(): Promise<void> {
  const already = started().find(({ pid }) => alive(pid));
  if (already) return log(`already running (${already.service}, process ${already.pid}). Run stop.cmd first to restart.`);
  rmSync(PIDS, { force: true });
  firstStart();

  const settings = { ...readEnv(".env"), ...process.env } as Record<string, string | undefined>;
  const backend = readEnv("backend/.env");
  const wanted = (file: string, name: string): boolean => existsSync(at(file)) && process.env[name] !== "off";
  const reportPort = settings.REPORT_PORT || "3100";
  const chatPort = settings.GATEWAY_PORT || "4080";
  const mobilePort = settings.MOBILE_PORT || "4090";
  const reportPath = existsSync(at("reporting/subpath-overlay.ts")) ? "/report" : "";

  for (const port of ["4001", "4000"]) {
    if (await answers(`http://127.0.0.1:${port}/`)) await fail(`port ${port} is already answering: something else is running there.`);
  }
  const database = process.env.DATABASE_URL || backend.DATABASE_URL;
  if (!database) await fail("DATABASE_URL is not set in backend\\.env.");
  log(`database: ${database!.replace(/(:\/\/[^:/@]*):[^@]*@/, "$1:***@")}`);
  // The assistant and the phone sign people in through the API, which accepts only the addresses it trusts.
  const chat = wanted("assistant/scripts/run-chat.ts", "CHAT");
  const phone = wanted("mobile/run-mobile.ts", "MOBILE");
  const trusted = [
    ...(process.env.CORS_ORIGIN || backend.CORS_ORIGIN || "http://localhost:4000").split(","),
    ...(chat ? [`http://localhost:${chatPort}`, settings.PUBLIC_ORIGIN] : []),
    ...(phone ? [`http://localhost:${mobilePort}`, settings.MOBILE_PUBLIC_ORIGIN] : []),
  ];
  process.env.CORS_ORIGIN = [...new Set(trusted.filter(Boolean))].join(",");

  log("migrating the database and loading the seed data");
  const migrated = spawnSync(APP, ["migrate"], { cwd: at("backend"), stdio: "inherit", windowsHide: true });
  if (migrated.status !== 0) await fail("migration failed. Is DATABASE_URL in backend\\.env reachable?");

  log("starting the API (log: .backend.log)");
  const api = launch("backend", "backend", ".backend.log", ["api"], { NODE_ENV: "production" });
  log("starting the web front end (log: .frontend.log)");
  const web = launch("frontend", "frontend", ".frontend.log", ["web"], {
    NODE_ENV: "production",
    PORT: "4000",
    BACKEND_URL: "http://127.0.0.1:4001",
  });
  if (!(await ready("http://127.0.0.1:4001/api/me/health", api, 180))) await fail("the API did not start. The end of .backend.log:", ".backend.log");
  if (!(await ready("http://127.0.0.1:4000/", web, 240))) await fail("the web front end did not start. The end of .frontend.log:", ".frontend.log");
  log("running: open http://localhost:4000  (stop with stop.cmd)");

  // The others never take the application down with them.
  const companion = async (service: string, label: string, port: string, path: string, script: string): Promise<boolean> => {
    if (await answers(`http://127.0.0.1:${port}/`)) {
      log(`${label} not started: port ${port} is already answering. Set another in .env.`);
      return false;
    }
    const logfile = `.${service}.log`;
    log(`starting the ${label} (log: ${logfile})`);
    const pid = launch(service, ".", logfile, [script], { BUN_BE_BUN: "1" });
    if (await ready(`http://127.0.0.1:${port}/`, pid, 600)) {
      log(`${label} ready: open http://localhost:${port}${path}`);
      return true;
    }
    console.error(`[${NAME}] the ${label} did not start; the application is running without it. The end of ${logfile}:\n${tail(logfile)}`);
    if (alive(pid)) end(pid);
    return false;
  };
  if (wanted("reporting/run-reporting.ts", "REPORTING") && (await companion("reporting", "reporting platform", reportPort, reportPath, "reporting/run-reporting.ts"))) {
    process.env.REPORT_URL = `http://127.0.0.1:${reportPort}`;
    process.env.MOBILE_LOCAL_REPORT_URL ||= `${process.env.REPORT_URL}${reportPath}`;
  }
  if (wanted("assistant/scripts/run-chat.ts", "CHAT")) await companion("chat", "chat assistant", chatPort, "/chat/", "assistant/scripts/run-chat.ts");
  if (wanted("mobile/run-mobile.ts", "MOBILE")) await companion("mobile", "phone app", mobilePort, "", "mobile/run-mobile.ts");
}

if (!existsSync(at("bin/release"))) {
  console.error("windows.ts runs a release (bun compile.ts --share --for windows-x64). To run this project, use Docker, or ./start.sh in WSL.");
  process.exit(1);
}
if (NAME === "stop") log((await stop()) ? "stopped." : "not running.");
else await start();
process.exit(0);
