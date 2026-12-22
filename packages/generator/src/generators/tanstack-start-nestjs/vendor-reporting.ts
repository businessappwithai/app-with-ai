/**
 * Put the reporting platform into a generated project.
 *
 * The Enterprise Reporting platform has one source, `reporting/` at the root of this repository.
 * A generated project builds it as its `report` and `report-seeder` services, so at generation the
 * platform's source is copied to `<project>/reporting/platform/` and `reporting/Dockerfile` builds
 * that copy: no network and no token at build time, and the same version as the generator that
 * derived `reporting/reporting-pack.json` beside it.
 *
 * When there is nothing to copy — the browser bundle runs this pipeline on a memory filesystem,
 * which holds the platform only when the page fetched it for the zip — `findReportingSource` answers
 * null and the Dockerfile is written to fetch the same `reporting/` from this repository instead
 * (`REPORTING_REPOSITORY`, which is public). The same happens when the copy is not asked for
 * (`vendorReporting: false`, the CLI's `--no-vendor-reporting`): the modelling tool keeps every
 * project's source in a git history that refuses a file over 5 MB, and the platform carries a
 * 7 MB Monaco worker.
 *
 * Only `node:fs/promises` and `node:path`: the full-stack browser bundle reaches this file.
 */

import * as fs from "node:fs/promises";
import * as path from "node:path";

/** Where the fallback build fetches the platform from: this repository, `reporting/` inside it. */
export const REPORTING_REPOSITORY = "https://github.com/businessappwithai/app-with-ai.git";

/** Present in the platform's source, and the one file the seeder service runs, so it says the copy is whole. */
const MARKER = "scripts/seed-reporting-pack.ts";

/** The directories the image builds and the seeder runs from. Everything else at the root is left out. */
const DIRECTORIES = new Set(["src", "public", "scripts", "mastra"]);

/** The root files the build reads: manifests, the lock, the build configuration and the server wrapper. */
const ROOT_FILES = new Set([
  ".bun-version",
  ".dockerignore",
  "bun.lock",
  "bunfig.toml",
  "components.json",
  "package.json",
  "postcss.config.js",
  "server-static-wrapper.mjs",
  "tailwind.config.ts",
  "trigger.config.ts",
  "tsconfig.json",
  "tsconfig.seeds.json",
  "vite.config.ts",
]);

/** Inside those directories: no dependencies, build output, tests, screenshots, SQLite journals or the repository's own deployment scripts. */
const SKIP =
  /(^|\/)(node_modules|dist|\.git|__tests__|test-results)(\/|$)|\.(test|spec)\.tsx?$|\.png$|\.sqlite-(wal|shm)$|^scripts\/([^/]+\.(sh|py)$|perf\/)/;

async function exists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

/** The platform's source in a checkout (`<repo>/reporting`), or null where there is none to copy. */
export async function findReportingSource(templatesDir: string): Promise<string | null> {
  const candidate = path.resolve(templatesDir, "../../../reporting");
  return (await exists(path.join(candidate, MARKER))) ? candidate : null;
}

async function copyTree(source: string, destination: string, relative: string): Promise<number> {
  const entries = await fs.readdir(source, { withFileTypes: true });
  await fs.mkdir(destination, { recursive: true });
  let copied = 0;
  for (const entry of entries) {
    const inner = `${relative}/${entry.name}`;
    if (SKIP.test(inner)) continue;
    const from = path.join(source, entry.name);
    const to = path.join(destination, entry.name);
    if (entry.isDirectory()) copied += await copyTree(from, to, inner);
    else if (entry.isFile()) {
      await fs.copyFile(from, to);
      copied++;
    }
  }
  return copied;
}

/** Copy the platform to `<outputDir>/reporting/platform`, replacing an earlier copy. Returns the file count. */
export async function writeReportingPlatform(outputDir: string, source: string): Promise<number> {
  const destination = path.join(outputDir, "reporting", "platform");
  await fs.rm(destination, { recursive: true, force: true });
  await fs.mkdir(destination, { recursive: true });
  let copied = 0;
  for (const entry of await fs.readdir(source, { withFileTypes: true })) {
    if (entry.isDirectory() && DIRECTORIES.has(entry.name)) {
      copied += await copyTree(
        path.join(source, entry.name),
        path.join(destination, entry.name),
        entry.name
      );
    } else if (entry.isFile() && ROOT_FILES.has(entry.name)) {
      await fs.copyFile(path.join(source, entry.name), path.join(destination, entry.name));
      copied++;
    }
  }
  return copied;
}

/** The build context's ignore file: a local install or build inside the copy never reaches the image. */
export const REPORTING_DOCKERIGNORE =
  "platform/node_modules\nplatform/dist\nplatform/.env*\n.build\n.checkout\n";

/**
 * Keep the `# <vendored>` blocks when the platform was copied into the project, else the
 * `# <fetched>` ones; the marker lines themselves are always dropped. The same convention as the
 * reporting templates' `# <chat>` blocks.
 */
export function selectPlatformSource(content: string, vendored: boolean): string {
  const keep = vendored ? "vendored" : "fetched";
  const drop = vendored ? "fetched" : "vendored";
  return content
    .replace(new RegExp(`^# <${drop}>\\n[\\s\\S]*?^# </${drop}>\\n`, "gm"), "")
    .replace(new RegExp(`^# </?${keep}>\\n`, "gm"), "");
}
