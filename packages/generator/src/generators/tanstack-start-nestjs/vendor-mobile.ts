/**
 * Put the phone app into a generated project.
 *
 * The phone app has one source, `mobile/` at the root of this repository. A generated project is
 * standalone, so at generation what builds and runs the app is copied to
 * `<project>/mobile/platform/`: no network and no token to get the code, and the same version as the
 * generator that derived `mobile/agent/` beside it.
 *
 * Where there is nothing to copy — the browser bundle runs this pipeline on a memory filesystem,
 * which holds the source only when the page fetched it for the zip — `findMobileSource` answers null, and the compose overlay and the launcher fetch the same `mobile/`
 * from this repository, which is public, at `MOBILE_REF`.
 *
 * Only `node:fs/promises` and `node:path`: the full-stack browser bundle reaches this file.
 */

import * as fs from "node:fs/promises";
import * as path from "node:path";

/** Where a project with no copy fetches the phone app from: this repository, `mobile/` inside it. */
export const MOBILE_REPOSITORY = "https://github.com/businessappwithai/app-with-ai.git";

/** The recipe the image is built with, and the last thing a partial copy would have. */
const MARKER = "deploy/Dockerfile";

/** What is copied from the root. Everything else — docs, tests, decision records, tooling — stays. */
const ROOT = new Set([
  ".dockerignore",
  "LICENSE",
  "bun.lock",
  "apps",
  "deploy",
  "infrastructure",
  "package.json",
  "packages",
  "scripts",
  "services",
  "tsconfig.base.json",
  "tsconfig.json",
]);

/** The two scripts the build runs; the rest of `scripts/` are the repository's own gates. */
const SCRIPTS = new Set(["scripts/gen-agent-packages.ts", "scripts/is-main.ts"]);

/**
 * Left out inside those directories: dependencies and build output, tests and their fakes, the
 * Android shell's test harness — and the bundle of the repository's own example agents, which the
 * build writes again from this project's agent alone.
 */
const SKIP =
  /(^|\/)(node_modules|dist|build|\.git|\.gradle|testing|__tests__)(\/|$)|^apps\/android\/(jvm-test|typecheck)(\/|$)|\.(test|spec)\.tsx?$|^packages\/agent-core\/src\/agents\.generated\.ts$/;

async function exists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

/** The phone app's source in a checkout (`<repo>/mobile`), or null where there is none to copy. */
export async function findMobileSource(templatesDir: string): Promise<string | null> {
  const candidate = path.resolve(templatesDir, "../../../mobile");
  return (await exists(path.join(candidate, MARKER))) ? candidate : null;
}

async function copyTree(source: string, destination: string, relative: string): Promise<number> {
  let copied = 0;
  for (const entry of await fs.readdir(source, { withFileTypes: true })) {
    const inner = relative === "" ? entry.name : `${relative}/${entry.name}`;
    if (relative === "" && !ROOT.has(entry.name)) continue;
    if (relative === "scripts" && !SCRIPTS.has(inner)) continue;
    if (SKIP.test(inner)) continue;
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isDirectory()) copied += await copyTree(from, to, inner);
    else if (entry.isFile()) {
      await fs.mkdir(destination, { recursive: true });
      await fs.copyFile(from, to);
      copied++;
    }
  }
  return copied;
}

/** Copy the phone app to `<outputDir>/mobile/platform`, replacing an earlier copy. Returns the file count. */
export async function writeMobilePlatform(outputDir: string, source: string): Promise<number> {
  const destination = path.join(outputDir, "mobile", "platform");
  await fs.rm(destination, { recursive: true, force: true });
  return copyTree(source, destination, "");
}
