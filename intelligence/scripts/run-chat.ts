#!/usr/bin/env bun
/**
 * Run the assistant and its one-origin gateway beside a running generated application, without Docker.
 *
 *   bun assistant/scripts/run-chat.ts        # from a generated project, with the app on :4000 and :4001
 *
 * Reads the project's `.env` (written by the generator: CHAT_BRIDGE_SECRET, PUBLIC_ORIGIN, GATEWAY_PORT),
 * installs and builds the assistant on first use, starts it on :4200 and the gateway on GATEWAY_PORT.
 * `--build-only` stops after the build; `--compiled` runs the assistant from bin/app, which the project's
 * compile.ts makes. A release (`bun compile.ts --zip`) is always compiled, and already built.
 * People then use http://localhost:4080 : `/` is the application, `/chat/` the assistant, `/report/` the
 * reporting platform when it runs on REPORT_URL (default http://127.0.0.1:3100).
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const here = resolve(import.meta.dir, "..");
const project = resolve(here, "..");

export function readEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line.trim());
    if (match) out[match[1]!] = match[2]!;
  }
  return out;
}

/** An address written for the containers, as this machine reaches it. */
export const local = (url: string): string => url.replace("://host.docker.internal", "://127.0.0.1");

if (import.meta.main) {
  const app = join(project, process.platform === "win32" ? "bin/app.exe" : "bin/app");
  const released = existsSync(join(project, "bin/release"));
  const compiled = released || process.argv.includes("--compiled");
  // Set when the Bun running this is the one inside bin/app; bin/app has to be itself again below.
  delete process.env.BUN_BE_BUN;
  const envFile = join(project, ".env");
  const file = existsSync(envFile) ? readEnv(readFileSync(envFile, "utf8")) : {};
  const secret = file.CHAT_BRIDGE_SECRET ?? process.env.CHAT_BRIDGE_SECRET;
  if (!secret) {
    console.error(`No CHAT_BRIDGE_SECRET in ${envFile}. Generate the project with --with-chat.`);
    process.exit(1);
  }
  const run = (command: string[], env: Record<string, string> = {}) =>
    Bun.spawn(command, {
      cwd: here,
      env: { ...process.env, ...env },
      stdout: "inherit",
      stderr: "inherit",
      windowsHide: true,
    });

  const step = async (command: string[], env: Record<string, string> = {}) => {
    const code = await run(command, env).exited;
    if (code === 0) return;
    console.error(`${command.join(" ")} failed (exit ${code}).`);
    process.exit(1);
  };
  if (!released && !existsSync(join(here, "node_modules"))) await step(["bun", "install", "--frozen-lockfile", "--ignore-scripts"]);
  if (!existsSync(join(here, "dist/client"))) await step(["bun", "run", "build"], { CHAT_BASE_PATH: "/chat" });
  if (process.argv.includes("--build-only")) process.exit(0);
  if (compiled && !existsSync(app)) {
    console.error("bin/app is missing. Run: bun compile.ts");
    process.exit(1);
  }

  // What the calling shell sets wins over the file, as in start.sh, which waits on this port.
  const port = process.env.GATEWAY_PORT || file.GATEWAY_PORT || "4080";
  const origin = process.env.PUBLIC_ORIGIN || file.PUBLIC_ORIGIN || `http://localhost:${port}`;
  const skills = join(project, "assistant-skills");
  const children = [
    run(compiled ? [app, "chat"] : ["bun", "server.ts"], {
      PORT: "4200",
      CHAT_BASE_PATH: "/chat",
      PUBLIC_ORIGIN: origin,
      CHAT_BRIDGE_SECRET: secret,
      APP_API_URL: process.env.APP_API_URL ?? "http://127.0.0.1:4001",
      APP_BASE_PATH: "",
      REPORT_URL: process.env.REPORT_URL ?? "http://127.0.0.1:3100",
      REPORT_BASE_PATH: "/report",
      CHAT_SKILLS_DIR: existsSync(skills) ? skills : "",
      AI_BASE_URL: local(file.AI_BASE_URL ?? process.env.AI_BASE_URL ?? "http://127.0.0.1:8000/v1"),
      AI_API_KEY: file.AI_API_KEY ?? process.env.AI_API_KEY ?? "local",
      AI_MODEL: file.AI_MODEL ?? process.env.AI_MODEL ?? "qwen3.6:27b-mlx",
      COPILOTKIT_TELEMETRY_DISABLED: "true",
      DO_NOT_TRACK: "1",
    }),
    // The Bun running this, which in a release is the one inside bin/app.
    run([process.execPath, "scripts/gateway.ts"], { BUN_BE_BUN: "1", GATEWAY_PORT: port, APP_URL: process.env.APP_URL ?? "http://127.0.0.1:4000", ASSISTANT_URL: "http://127.0.0.1:4200", REPORT_URL: process.env.REPORT_URL ?? "http://127.0.0.1:3100" }),
  ];
  console.log(`\nChat: ${origin}/chat/   (the application at ${origin}/)`);
  const stop = () => children.forEach((child) => child.kill());
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  await Promise.race(children.map((child) => child.exited));
  stop();
}
