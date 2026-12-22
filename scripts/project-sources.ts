/**
 * The source of the three applications that ship beside a generated one — the reporting platform
 * (`reporting/`), the phone app (`mobile/`) and the chat assistant (`intelligence/`) — as one file a
 * browser can fetch.
 *
 * The CLI copies them into a project from the checkout it runs in. The page that hands out a zip
 * (`website/html/run-in-browser.html`) has no checkout, so it fetches this file and the same copying
 * code runs over it in memory (`packages/generator/src/browser/full-stack.ts`, `sources`).
 *
 * What goes in is decided by those copiers, by running them: a second list of what a project needs
 * would drift from the first. `scripts/sync-common.ts` writes the file; it is git-ignored, because it
 * is a copy of files that are committed.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import type { ProjectSources } from "../packages/generator/src/browser/full-stack";
import { writeAssistant } from "../packages/generator/src/generators/tanstack-start-nestjs/vendor-assistant";
import {
  findMobileSource,
  writeMobilePlatform,
} from "../packages/generator/src/generators/tanstack-start-nestjs/vendor-mobile";
import {
  findReportingSource,
  writeReportingPlatform,
} from "../packages/generator/src/generators/tanstack-start-nestjs/vendor-reporting";

export async function collectProjectSources(root: string): Promise<ProjectSources> {
  const templates = join(root, "packages/generator/templates");
  const mobile = await findMobileSource(templates);
  const reporting = await findReportingSource(templates);
  if (!mobile || !reporting)
    throw new Error("mobile/ or reporting/ is missing from this checkout.");

  const staging = mkdtempSync(join(tmpdir(), "project-sources-"));
  try {
    await writeAssistant(staging, templates);
    await writeMobilePlatform(staging, mobile);
    await writeReportingPlatform(staging, reporting);

    const sources: ProjectSources = {};
    const visit = (directory: string, name: string): void => {
      const entries = readdirSync(directory, { withFileTypes: true });
      for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
        const from = join(directory, entry.name);
        const inner = `${name}/${entry.name}`;
        if (entry.isDirectory()) visit(from, inner);
        else {
          const bytes = readFileSync(from);
          const text = bytes.toString("utf8");
          // The generator's in-memory filesystem holds text; a binary file would arrive damaged.
          if (!Buffer.from(text, "utf8").equals(bytes)) {
            throw new Error(`${inner} is not a text file, and the zip can only carry text.`);
          }
          sources[inner] = text;
        }
      }
    };
    visit(join(staging, "assistant"), "intelligence");
    visit(join(staging, "mobile/platform"), "mobile");
    visit(join(staging, "reporting/platform"), "reporting");
    return sources;
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

/** The file as it is served. Gzipped here because a static host may not compress 22 MB for us. */
export async function packProjectSources(root: string): Promise<Buffer> {
  return gzipSync(JSON.stringify(await collectProjectSources(root)), { level: 9 });
}
