/**
 * The source of `mobile/run-mobile.ts`, the local launcher `--with-mobile` writes. Kept as a string
 * (not a template file) so the pipeline needs no template directory to write it; the browser
 * bundle never writes it (`mobile` is off there).
 *
 * The launcher runs on Bun, like everything else in a generated project. MobileAI itself needs
 * Node 20+ and pnpm; those run only inside its checkout, `mobile/.checkout`.
 */
export const RUN_MOBILE_SOURCE = `#!/usr/bin/env bun
/**
 * The phone app, locally, against this application (appwithai --with-mobile).
 *
 *   bun mobile/run-mobile.ts            # from the project root, with the backend running
 *
 * 1. Fetches MobileAI at MOBILE_REF into mobile/.checkout (git-ignored). The repository is private:
 *    MOBILE_GIT_TOKEN from .env is sent as a request header, never stored in .git/config.
 * 2. Adds mobile/agent as this application's agent, then runs MobileAI's own install, agent bundle
 *    and build (Node 20+ and pnpm, inside the checkout only).
 * 3. Starts MobileAI's server (AUTH_MODE=appwithai) against the backend, and serves the phone app on
 *    one origin, routed as MobileAI's deploy/nginx routes it: the application's sign-in, the agent
 *    server, and the app itself.
 *
 * Options (environment or .env): MOBILE_PORT (4090), MOBILE_API_PORT (8787), APP_BACKEND_URL
 * (http://127.0.0.1:<backend port>), MOBILE_LOCAL_REPORT_URL (the reporting platform, if running).
 */
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join, normalize, resolve } from "node:path";

const PROJECT = resolve(import.meta.dir, "..");
const CHECKOUT = join(PROJECT, "mobile", ".checkout");
const REPO = "https://github.com/businessappwithai/MobileAI.git";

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
const backendPort = /^PORT=(\\d+)$/m.exec(existsSync(join(PROJECT, "backend/.env")) ? readFileSync(join(PROJECT, "backend/.env"), "utf8") : "")?.[1] ?? "4001";
const BACKEND = env.APP_BACKEND_URL || \`http://127.0.0.1:\${backendPort}\`;
const MOBILE_PORT = Number(env.MOBILE_PORT || 4090);
const API_PORT = Number(env.MOBILE_API_PORT || 8787);
const agentYaml = readFileSync(join(PROJECT, "mobile/agent/agent.yaml"), "utf8");
const CODE = /^  code: "([a-z0-9-]+)"$/m.exec(agentYaml)?.[1];
const APP_NAME = /^  name: "(.*)"$/m.exec(agentYaml)?.[1] ?? "Application";

function need(name: string): string {
  const value = env[name];
  if (!value) {
    console.error(\`\${name} is not set in .env. Regenerate with --with-mobile, or add it.\`);
    process.exit(1);
  }
  return value;
}

function run(cmd: string, args: string[], cwd: string, extra: Record<string, string> = {}): void {
  const r = spawnSync(cmd, args, { cwd, stdio: "inherit", env: { ...process.env, ...extra } });
  if (r.status !== 0) {
    console.error(\`\${cmd} \${args.join(" ")} failed (exit \${r.status ?? r.signal}).\`);
    process.exit(1);
  }
}

function tool(cmd: string, minimumMajor?: number): void {
  const r = spawnSync(cmd, ["--version"], { encoding: "utf8" });
  if (r.status !== 0) {
    console.error(\`MobileAI needs \${cmd} (\${cmd === "node" ? "Node 20 or later" : "pnpm"}) — install it and run this again.\`);
    process.exit(1);
  }
  const major = Number(/(\\d+)/.exec(r.stdout)?.[1] ?? 0);
  if (minimumMajor !== undefined && major < minimumMajor) {
    console.error(\`MobileAI needs \${cmd} \${minimumMajor}+; this is \${r.stdout.trim()}.\`);
    process.exit(1);
  }
}

if (!CODE) {
  console.error("mobile/agent/agent.yaml names no agent code. Regenerate with --with-mobile.");
  process.exit(1);
}
const REF = need("MOBILE_REF");
const TENANT = need("APPWITHAI_TENANT_ID");
const MOBILE_SECRET = need("MOBILE_BRIDGE_SECRET");
const CHAT_SECRET = need("CHAT_BRIDGE_SECRET");
tool("git");
tool("node", 20);
tool("pnpm");

// 1. MobileAI at MOBILE_REF. The token goes in a header for this one command only.
const auth = env.MOBILE_GIT_TOKEN
  ? ["-c", \`http.https://github.com/.extraHeader=Authorization: Basic \${btoa(\`x-access-token:\${env.MOBILE_GIT_TOKEN}\`)}\`]
  : [];
const head = existsSync(join(CHECKOUT, ".git"))
  ? spawnSync("git", ["rev-parse", "HEAD"], { cwd: CHECKOUT, encoding: "utf8" }).stdout.trim()
  : "";
if (head !== REF) {
  mkdirSync(CHECKOUT, { recursive: true });
  if (!existsSync(join(CHECKOUT, ".git"))) run("git", ["init", "-q"], CHECKOUT);
  run("git", [...auth, "fetch", "-q", "--depth", "1", REPO, REF], CHECKOUT);
  run("git", ["checkout", "-q", "--force", "FETCH_HEAD"], CHECKOUT);
}

// 2. This application's agent, then MobileAI's own build.
rmSync(join(CHECKOUT, "agents", CODE), { recursive: true, force: true });
cpSync(join(PROJECT, "mobile/agent"), join(CHECKOUT, "agents", CODE), { recursive: true });
run("pnpm", ["install", "--frozen-lockfile"], CHECKOUT, { CI: "1" });
run("pnpm", ["gen:agents"], CHECKOUT);
run("pnpm", ["build"], CHECKOUT);

// 3. MobileAI's server, signed in through the application's own session (AUTH_MODE=appwithai).
const api = spawn("pnpm", ["exec", "tsx", "services/agent-api/src/main.ts"], {
  cwd: CHECKOUT,
  stdio: "inherit",
  env: {
    ...process.env,
    PORT: String(API_PORT),
    AUTH_MODE: "appwithai",
    APPWITHAI_APP_URL: BACKEND,
    ...(env.MOBILE_LOCAL_REPORT_URL ? { APPWITHAI_REPORT_URL: env.MOBILE_LOCAL_REPORT_URL } : {}),
    APPWITHAI_TENANT_ID: TENANT,
    MOBILE_BRIDGE_SECRET: MOBILE_SECRET,
    CHAT_BRIDGE_SECRET: CHAT_SECRET,
    CORS_ALLOWED_ORIGINS: \`http://localhost:\${MOBILE_PORT}\`,
  },
});
const stop = () => { api.kill(); process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
api.on("exit", (code) => { console.error(\`the phone app's server stopped (\${code}).\`); process.exit(1); });

// The phone app on one origin, as MobileAI's deploy/nginx routes it.
const DIST = join(CHECKOUT, "apps/web/dist");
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
      if (url.pathname.startsWith("/api/v1/")) return await proxy(request, \`http://127.0.0.1:\${API_PORT}\`, url);
      if (url.pathname.startsWith("/api/")) return new Response("Not found", { status: 404 });
      const file = Bun.file(join(DIST, normalize(url.pathname === "/" ? "/index.html" : url.pathname).replace(/^(\\.\\.[/\\\\])+/, "")));
      return new Response((await file.exists()) ? file : Bun.file(join(DIST, "index.html")), {
        headers: { "cache-control": "no-store" },
      });
    } catch (e) {
      return new Response(\`The phone app could not reach the server: \${String(e)}\`, { status: 502 });
    }
  },
});
console.log(\`\${APP_NAME} on a phone: http://localhost:\${MOBILE_PORT}  (application \${BACKEND})\`);
`;
