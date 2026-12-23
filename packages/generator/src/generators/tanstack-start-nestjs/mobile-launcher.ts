/**
 * The source of `mobile/run-mobile.ts`, the local launcher every generated project's `start.sh` runs
 * for its phone app. Kept as a string (not a template file) so the pipeline needs no template
 * directory to write it: the zip built in a browser carries it too.
 *
 * The launcher, the phone app's build and its server all run on Bun, like everything else in a
 * generated project.
 */
export const RUN_MOBILE_SOURCE = `#!/usr/bin/env bun
/**
 * The phone app, locally, against this application. ./start.sh runs it; to run it alone:
 *
 *   bun mobile/run-mobile.ts            # from the project root, with the API running
 *
 * 1. Takes the phone app's source: mobile/platform, or — in a project written without that copy —
 *    the same directory of the public app-with-ai repository at MOBILE_REF.
 * 2. Builds it with mobile/agent in mobile/.build (git-ignored). A build is
 *    reused until the source or the agent changes.
 * 3. Starts its server (AUTH_MODE=appwithai) against the API and serves the phone app on one
 *    origin, routed as deploy/nginx routes it: the application's sign-in, the agent server, and the
 *    app itself.
 *
 * \`--build-only\` stops after step 2; \`--compiled\` runs the server from bin/app, which \`bun compile.ts\`
 * makes. A release (\`bun compile.ts --zip\`) is always compiled, and already built.
 *
 * Options (environment or .env): MOBILE_PORT (4090), MOBILE_API_PORT (MOBILE_PORT + 1),
 * MOBILE_PUBLIC_ORIGIN (the https:// address a real phone opens), APP_BACKEND_URL
 * (http://127.0.0.1:<API port>), MOBILE_LOCAL_REPORT_URL (the reporting platform, if running).
 */
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, normalize, resolve } from "node:path";

const PROJECT = resolve(import.meta.dir, "..");
const APP = join(PROJECT, process.platform === "win32" ? "bin/app.exe" : "bin/app");
const RELEASED = existsSync(join(PROJECT, "bin/release"));
const COMPILED = RELEASED || process.argv.includes("--compiled");
// Set when the Bun running this is the one inside bin/app; bin/app has to be itself again below.
delete process.env.BUN_BE_BUN;
const PLATFORM = join(PROJECT, "mobile", "platform");
const CHECKOUT = join(PROJECT, "mobile", ".checkout");
const BUILD = join(PROJECT, "mobile", ".build");
const AGENT = join(PROJECT, "mobile", "agent");
const REPOSITORY = "https://github.com/businessappwithai/app-with-ai.git";

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function readEnv(file: string): Record<string, string> {
  if (!existsSync(file)) return {};
  const out: Record<string, string> = {};
  for (const line of readFileSync(file, "utf8").split("\\n")) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]!] = m[2]!.trim();
  }
  return out;
}

const env = { ...readEnv(join(PROJECT, ".env")), ...process.env } as Record<string, string | undefined>;
const BACKEND = env.APP_BACKEND_URL || \`http://127.0.0.1:\${readEnv(join(PROJECT, "backend/.env")).PORT || "4001"}\`;
const MOBILE_PORT = Number(env.MOBILE_PORT || 4090);
const API_PORT = Number(env.MOBILE_API_PORT || MOBILE_PORT + 1);
const API = \`http://127.0.0.1:\${API_PORT}\`;
const ORIGINS = [\`http://localhost:\${MOBILE_PORT}\`, env.MOBILE_PUBLIC_ORIGIN].filter(Boolean).join(",");
const agentYaml = readFileSync(join(AGENT, "agent.yaml"), "utf8");
const CODE = /^  code: "([a-z0-9-]+)"$/m.exec(agentYaml)?.[1] ?? fail("mobile/agent/agent.yaml names no agent code. Generate the application again.");
const APP_NAME = /^  name: "(.*)"$/m.exec(agentYaml)?.[1] ?? CODE;

function need(name: string): string {
  return env[name] || fail(\`\${name} is not set in .env. Generate the application again, or add it.\`);
}

function run(cmd: string, args: string[], cwd: string, extra: Record<string, string> = {}): void {
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit", env: { ...process.env, ...extra } });
  if (r.status !== 0) fail(\`\${cmd} \${args.join(" ")} failed (exit \${r.status ?? r.signal}).\`);
}

function tool(cmd: string): void {
  const r = spawnSync(cmd, ["--version"], { encoding: "utf8" });
  if (r.status !== 0) fail(\`Fetching the phone app needs \${cmd}, which is not installed here.\`);
}

const TENANT = need("APPWITHAI_TENANT_ID");
const MOBILE_SECRET = need("MOBILE_BRIDGE_SECRET");
const CHAT_SECRET = need("CHAT_BRIDGE_SECRET");

// 1. The source.
function source(): string {
  if (existsSync(join(PLATFORM, "package.json"))) return PLATFORM;
  tool("git");
  const ref = env.MOBILE_REF || "main";
  const stamp = join(CHECKOUT, ".ref");
  if (!existsSync(stamp) || readFileSync(stamp, "utf8") !== ref) {
    console.log(\`fetching the phone app (\${ref})\`);
    rmSync(CHECKOUT, { recursive: true, force: true });
    mkdirSync(CHECKOUT, { recursive: true });
    run("git", ["init", "-q"], CHECKOUT);
    run("git", ["remote", "add", "origin", REPOSITORY], CHECKOUT);
    run("git", ["sparse-checkout", "set", "mobile"], CHECKOUT);
    run("git", ["fetch", "-q", "--depth", "1", "--filter=blob:none", "origin", ref], CHECKOUT);
    run("git", ["checkout", "-q", "FETCH_HEAD"], CHECKOUT);
    if (!existsSync(join(CHECKOUT, "mobile/package.json"))) fail(\`\${REPOSITORY} has no mobile/ at \${ref}.\`);
    writeFileSync(stamp, ref);
  }
  return join(CHECKOUT, "mobile");
}

// 2. The build, reused while nothing it was made from has changed.
function fingerprint(...roots: string[]): string {
  const hash = new Bun.CryptoHasher("sha256");
  const visit = (dir: string, inner: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (entry.name === "node_modules" || entry.name === "dist") continue;
      const name = \`\${inner}/\${entry.name}\`;
      if (entry.isDirectory()) visit(join(dir, entry.name), name);
      else if (entry.isFile()) hash.update(name).update("\\0").update(readFileSync(join(dir, entry.name)));
    }
  };
  roots.forEach((root, i) => visit(root, String(i)));
  return hash.digest("hex");
}

function build(): void {
  const from = source();
  const stamp = join(BUILD, ".built");
  const wanted = fingerprint(from, AGENT);
  if (existsSync(stamp) && readFileSync(stamp, "utf8") === wanted) return;
  console.log("building the phone app");
  rmSync(BUILD, { recursive: true, force: true });
  cpSync(from, BUILD, { recursive: true, filter: (file) => !/[\\\\/](node_modules|dist)$/.test(file) });
  // This application's agent, and no other.
  rmSync(join(BUILD, "agents"), { recursive: true, force: true });
  cpSync(AGENT, join(BUILD, "agents", CODE), { recursive: true });
  // Not frozen: this application's agent is one more workspace than the lockfile was written with.
  run("bun", ["install"], BUILD);
  run("bun", ["run", "gen:agents"], BUILD);
  run("bun", ["run", "build"], BUILD);
  writeFileSync(stamp, wanted);
}
if (!RELEASED) build();
if (process.argv.includes("--build-only")) process.exit(0);
if (COMPILED && !existsSync(APP)) fail("bin/app is missing. Run: bun compile.ts");

// 3. The phone app's server, signed in through the application's own session.
const options = {
  cwd: BUILD,
  stdio: "inherit" as const,
  windowsHide: true,
  env: {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    // Windows opens no network connection for a program that is not told where it is.
    ...(process.platform === "win32" ? { SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP } : {}),
    NODE_ENV: "production",
    LOG_LEVEL: env.MOBILE_LOG_LEVEL || "info",
    PORT: String(API_PORT),
    AUTH_MODE: "appwithai",
    APPWITHAI_APP_URL: BACKEND,
    ...(env.MOBILE_LOCAL_REPORT_URL ? { APPWITHAI_REPORT_URL: env.MOBILE_LOCAL_REPORT_URL } : {}),
    APPWITHAI_TENANT_ID: TENANT,
    MOBILE_BRIDGE_SECRET: MOBILE_SECRET,
    CHAT_BRIDGE_SECRET: CHAT_SECRET,
    CORS_ALLOWED_ORIGINS: ORIGINS,
  },
};
const api = COMPILED
  ? spawn(APP, ["phone"], options)
  : spawn("bun", ["services/agent-api/src/main.ts"], options);
let stopping = false;
const stop = () => { stopping = true; api.kill(); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
api.on("exit", (code) => {
  if (!stopping) console.error(\`the phone app's server stopped (\${code}).\`);
  process.exit(stopping ? 0 : 1);
});
for (let i = 0; ; i++) {
  if (await fetch(\`\${API}/health\`).then((r) => r.ok, () => false)) break;
  if (i === 60) { api.kill(); fail(\`the phone app's server did not answer on :\${API_PORT}.\`); }
  await Bun.sleep(500);
}

// The phone app on one origin, as deploy/nginx routes it.
const DIST = join(BUILD, "apps/web/dist");
const AUTH = /^\\/api\\/auth\\/(sign-in\\/email|sign-out|get-session)$/;
const ENV_JS = \`window.__LAP_ENV__ = Object.assign(window.__LAP_ENV__ || {}, \${JSON.stringify({
  AUTH_MODE: "appwithai", APPWITHAI_TENANT_ID: TENANT, APP_NAME, ENABLED_AGENTS: CODE, DEFAULT_AGENT: CODE,
})});\\n\`;

async function proxy(request: Request, upstream: string, url: URL): Promise<Response> {
  const headers = new Headers(request.headers);
  headers.delete("content-length");
  const answer = await fetch(upstream + url.pathname + url.search, {
    method: request.method,
    headers,
    body: request.method === "GET" || request.method === "HEAD" ? undefined : await request.arrayBuffer(),
    redirect: "manual",
  });
  const out = new Headers(answer.headers);
  out.delete("content-encoding");
  out.delete("content-length");
  return new Response(answer.body, { status: answer.status, headers: out });
}

Bun.serve({
  port: MOBILE_PORT,
  // The agent server answers through the model, which can take longer than Bun's
  // 10-second default; a closed socket mid-answer reads as a network failure.
  idleTimeout: 255,
  async fetch(request) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/env.js") {
        return new Response(ENV_JS, { headers: { "content-type": "text/javascript", "cache-control": "no-store" } });
      }
      if (AUTH.test(url.pathname)) return await proxy(request, BACKEND, url);
      if (url.pathname.startsWith("/api/v1/")) return await proxy(request, API, url);
      if (url.pathname.startsWith("/api/")) return new Response("Not found", { status: 404 });
      const file = Bun.file(join(DIST, normalize(url.pathname === "/" ? "/index.html" : url.pathname).replace(/^(\\.\\.[/\\\\])+/, "")));
      return new Response((await file.exists()) ? file : Bun.file(join(DIST, "index.html")), {
        headers: { "cache-control": "no-store" },
      });
    } catch (e) {
      console.error(\`\${request.method} \${url.pathname} failed: \${String(e)}\`);
      return new Response("The phone app could not reach the server.", { status: 502 });
    }
  },
});
console.log(\`\${APP_NAME} on a phone: http://localhost:\${MOBILE_PORT}  (application \${BACKEND})\`);
`;
