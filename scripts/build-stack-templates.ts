#!/usr/bin/env bun
/**
 * Put the NestJS stack's templates beside the hosted page.
 *
 * `run-real-stack.html` assembles the real application in a browser tab, which
 * means the generators running there need the same three hundred template files
 * the CLI reads off disk. Unlike the browser runtime — which is small enough to
 * inline into a TypeScript module — these are 1.7MB, and a page that only
 * sometimes boots a WebContainer should not carry that in its JavaScript.
 *
 * So they are written as one JSON file the page fetches, on the same origin, the
 * way `vendor:pglite` puts PostgreSQL there. The copy beside the guide is
 * gitignored. The published site serves a second, committed one
 * (`website/assets/vendor/stack-templates.json`), and nothing wrote it: it fell
 * a template behind (no `delegate.controller.ts.hbs`), the pipeline in the tab
 * stopped part-way, and "assembling the real stack in a tab" timed out in CI.
 * This script writes both; `--check` holds the committed one.
 *
 *   bun run build:stack-templates
 *   bun run build:stack-templates --check    # fail if the copy is stale
 */

import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const TEMPLATES = join(ROOT, "packages/generator/templates");
const TARGETS = [
  join(ROOT, "website/html/assets/stack-templates.json"),
  join(ROOT, "website/assets/vendor/stack-templates.json"),
];

/** What a generated application needs. `wasm/` is inlined elsewhere. */
const INCLUDE = ["tanstack-start-nestjs", "common", "wasm-overlay"];

/** Fonts are the only binary templates, and a WebContainer install replaces them. */
const BINARY = /\.(woff2?|ttf|eot|png|jpe?g|gif|ico|webp)$/i;

async function* walk(directory: string): AsyncGenerator<string> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else yield path;
  }
}

const files: Record<string, string> = {};
let skipped = 0;

for (const subdirectory of INCLUDE) {
  const base = join(TEMPLATES, subdirectory);
  if (!(await stat(base).catch(() => null))) continue;
  for await (const path of walk(base)) {
    if (BINARY.test(path)) {
      skipped += 1;
      continue;
    }
    files[relative(TEMPLATES, path).split("\\").join("/")] = await readFile(path, "utf-8");
  }
}

// Sorted, because readdir's order is the filesystem's: unsorted, the same
// templates gave different bytes on CI than on the machine that committed them.
const sorted = Object.fromEntries(
  Object.keys(files)
    .sort()
    .map((key) => [key, files[key]])
);
const json = `${JSON.stringify(sorted, null, 0)}\n`;
const bytes = Buffer.byteLength(json);

if (process.argv.includes("--check")) {
  // Only the committed copy: the one beside the guide is gitignored, so a fresh
  // clone has none, and the page that needs it is built by this same command.
  let stale = false;
  for (const target of TARGETS.slice(1)) {
    const existing = await readFile(target, "utf-8").catch(() => "");
    if (existing !== json) {
      console.error(`${relative(ROOT, target)} is out of date.`);
      stale = true;
    } else {
      console.log(`\u2713 ${relative(ROOT, target)} is up to date`);
    }
  }
  if (stale) {
    console.error("Run: bun run build:stack-templates");
    process.exit(1);
  }
} else {
  for (const target of TARGETS) {
    await writeFile(target, json, "utf-8");
    console.log(
      `\u2713 wrote ${Object.keys(files).length} templates (${(bytes / 1048576).toFixed(1)}MB) ` +
        `to ${relative(ROOT, target)}${skipped ? `, skipping ${skipped} binary files` : ""}`
    );
  }
}
