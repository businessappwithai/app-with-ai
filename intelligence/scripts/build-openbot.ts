#!/usr/bin/env bun
/**
 * Build the chat interface: CopilotKit/OpenBot's web app at the commit `deps.json` pins, with this
 * service's overlay, into `dist/client`, which `server.ts` serves under the base path.
 *
 *   bun scripts/build-openbot.ts          (what `bun run build` runs)
 *
 * 1. `.checkouts/openbot` is fetched at the pinned commit when it is missing or elsewhere.
 * 2. It is reset, `openbot-app/overlay.patch` is applied and `openbot-app/appwithai/` copied to
 *    `app/src/appwithai/`, and our files are type-checked against OpenBot's (`bun check`). The
 *    checkout is never committed and never edited by hand.
 * 3. OpenBot's own `bun install --frozen-lockfile` and `bun run build` in `app/`, with
 *    `OPENBOT_BASE` set to the base path (`CHAT_BASE_PATH`, default `/chat`).
 * 4. `app/dist` is copied to `dist/client`.
 *
 * Bun 1.4.5 only, like everything else here. OpenBot's lockfile is Bun's, so no other package
 * manager is involved.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import "./require-bun";

const root = resolve(import.meta.dir, "..");
const deps = JSON.parse(readFileSync(join(root, "deps.json"), "utf8")) as {
  dependencies: { name: string; repository: string; path: string; ref: string }[];
};
const openbot = deps.dependencies.find((dependency) => dependency.name === "openbot");
if (!openbot) throw new Error("deps.json names no openbot dependency");

const checkout = join(root, openbot.path);
const overlay = join(root, "openbot-app");
const base = `${(process.env.CHAT_BASE_PATH ?? "/chat").replace(/\/+$/, "")}/`;

function run(command: string[], cwd: string, env: Record<string, string> = {}): string {
  const result = Bun.spawnSync(command, {
    cwd,
    env: { ...process.env, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  if (result.exitCode !== 0) {
    process.stderr.write(result.stdout);
    process.stderr.write(result.stderr);
    throw new Error(`${command.join(" ")} failed in ${cwd} (exit ${result.exitCode})`);
  }
  return result.stdout.toString().trim();
}

function step(text: string) {
  console.log(`build-openbot: ${text}`);
}

// 1. The checkout, at the pin.
if (!existsSync(join(checkout, ".git"))) {
  step(`fetching ${openbot.repository} at ${openbot.ref.slice(0, 7)}`);
  mkdirSync(checkout, { recursive: true });
  run(["git", "init", "-q"], checkout);
  run(["git", "remote", "add", "origin", `https://github.com/${openbot.repository}`], checkout);
}
const head = Bun.spawnSync(["git", "rev-parse", "HEAD"], {
  cwd: checkout,
  stdout: "pipe",
  stderr: "ignore",
});
if (head.exitCode !== 0 || head.stdout.toString().trim() !== openbot.ref) {
  step(`checking out ${openbot.ref.slice(0, 7)}`);
  run(["git", "fetch", "-q", "--depth", "1", "origin", openbot.ref], checkout);
  run(["git", "checkout", "-q", "--force", openbot.ref], checkout);
}

// 2. Reset, then the overlay.
run(["git", "checkout", "-q", "--", "."], checkout);
rmSync(join(checkout, "app/src/appwithai"), { recursive: true, force: true });
rmSync(join(checkout, "app/tsconfig.appwithai.json"), { force: true });
run(["git", "apply", "--whitespace=nowarn", join(overlay, "overlay.patch")], checkout);
cpSync(join(overlay, "appwithai"), join(checkout, "app/src/appwithai"), { recursive: true });
cpSync(join(overlay, "tsconfig.json"), join(checkout, "app/tsconfig.appwithai.json"));

// 3. OpenBot's own install and build.
step("installing OpenBot's dependencies");
run(["bun", "install", "--frozen-lockfile"], checkout);
// Our files against OpenBot's own types: a type error stops the build rather than shipping.
step("type-checking the overlay");
run(["bun", "check", "-p", "tsconfig.appwithai.json"], join(checkout, "app"));
step(`building the app for ${base}`);
run(["bun", "run", "build"], join(checkout, "app"), { OPENBOT_BASE: base });

// 4. Into place.
const out = join(root, "dist/client");
rmSync(out, { recursive: true, force: true });
mkdirSync(join(root, "dist"), { recursive: true });
cpSync(join(checkout, "app/dist"), out, { recursive: true });
step(`built into ${out}`);
