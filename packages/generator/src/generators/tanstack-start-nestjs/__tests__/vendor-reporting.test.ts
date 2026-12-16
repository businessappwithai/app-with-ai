/**
 * A generated project builds its reporting platform from this repository's `reporting/`, copied in
 * at generation as `reporting/platform/`. Where there is nothing to copy (the browser bundle), the
 * Dockerfile fetches the same directory from this repository. No path leads to a second
 * repository: the platform lives here and nowhere else.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import {
  findReportingSource,
  REPORTING_REPOSITORY,
  selectPlatformSource,
  writeReportingPlatform,
} from "../vendor-reporting";

const TEMPLATES = join(import.meta.dirname, "../../../../templates");
const ROOT = join(TEMPLATES, "../../..");
const DOCKERFILE = readFileSync(join(TEMPLATES, "tanstack-start-nestjs/reporting/Dockerfile.hbs"), "utf8");

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

describe("writeReportingPlatform", () => {
  it("finds the platform in the checkout", async () => {
    expect(await findReportingSource(TEMPLATES)).toBe(join(ROOT, "reporting"));
  });

  it("finds nothing where there is no checkout around the templates", async () => {
    expect(await findReportingSource(mkdtempSync(join(tmpdir(), "no-reporting-")))).toBeNull();
  });

  it("copies what the image builds and the seeder runs, and none of the docs, tests or screenshots", async () => {
    const source = (await findReportingSource(TEMPLATES))!;
    const out = mkdtempSync(join(tmpdir(), "reporting-gen-"));
    const files = await writeReportingPlatform(out, source);
    const platform = join(out, "reporting/platform");
    expect(files).toBeGreaterThan(300);
    for (const present of [
      "package.json",
      "bun.lock",
      "vite.config.ts",
      "tsconfig.json",
      "server-static-wrapper.mjs",
      "scripts/seed-reporting-pack.ts",
      "src/routes",
      "public",
    ]) {
      expect(existsSync(join(platform, present)), present).toBe(true);
    }
    for (const absent of ["docs", "e2e", "tests", "fixtures", "node_modules", "dist", "CLAUDE.md", ".claude", "Jenkinsfile", "jobs.png"]) {
      expect(existsSync(join(platform, absent)), absent).toBe(false);
    }
    expect(walk(platform).some((file) => file.endsWith(".png"))).toBe(false);

    // A second run replaces the copy rather than adding to it.
    expect(await writeReportingPlatform(out, source)).toBe(files);
    expect(walk(platform).length).toBe(files);
    expect(relative(out, platform)).toBe("reporting/platform");
  });
});

describe("reporting/Dockerfile", () => {
  it("builds the copied source when there is one, with no clone", () => {
    const vendored = selectPlatformSource(DOCKERFILE, true);
    expect(vendored).toContain("COPY platform/ ./");
    expect(vendored).not.toContain("git clone");
    expect(vendored).not.toMatch(/# <\/?(vendored|fetched)>/);
  });

  it("fetches this repository's reporting/ when there is none", () => {
    const fetched = selectPlatformSource(DOCKERFILE, false);
    expect(fetched).toContain(`ARG REPORT_REPO=${REPORTING_REPOSITORY}`);
    expect(fetched).toContain("sparse-checkout set reporting");
    expect(fetched).not.toContain("COPY platform/");
    expect(fetched).not.toMatch(/# <\/?(vendored|fetched)>/);
  });

  it("has one source stage either way", () => {
    for (const vendored of [true, false]) {
      expect(selectPlatformSource(DOCKERFILE, vendored).match(/AS source$/gm)).toHaveLength(1);
    }
  });
});

describe("the modelling tool generates without the copy", () => {
  /* The tool keeps every project's source in a git history (packages/web/src/lib/server/
     project-git.ts) that refuses a file over 5 MB. The copy carries Monaco's TypeScript worker,
     over that, so a tool generation that copied the platform failed with "Project source exceeds
     the snapshot size limit" (CI's 08-generation). */
  it("still has a file the tool's snapshot would refuse, so the switch is still needed", async () => {
    const source = (await findReportingSource(TEMPLATES))!;
    const largest = Math.max(...walk(source).filter((f) => !f.includes("/node_modules/")).map((f) => statSync(f).size));
    expect(largest).toBeGreaterThan(5_000_000);
  });

  it("passes --no-vendor-reporting, and the CLI reads it into vendorReporting", () => {
    const route = readFileSync(join(ROOT, "packages/web/src/routes/api/generate.ts"), "utf8");
    expect(route).toContain('"--no-vendor-reporting"');
    const cli = readFileSync(join(ROOT, "packages/generator/src/cli/generate.ts"), "utf8");
    expect(cli).toContain('"--no-vendor-reporting"');
    expect(cli).toContain("vendorReporting: options.vendorReporting !== false");
  });
});

describe("no second repository", () => {
  it("names enterprise_reporting_tanstack nowhere a generated project or a language reader looks", () => {
    const files = [
      ...walk(join(TEMPLATES, "tanstack-start-nestjs")).filter((file) => !file.includes("/node_modules/") && !file.includes("/src/editors/")),
      ...walk(join(TEMPLATES, "wasm")),
      join(ROOT, "common/language/appwithai-language.json"),
      join(ROOT, "website/llmtext/eml-reporting.txt"),
    ];
    const naming = files.filter((file) => readFileSync(file, "utf8").includes("enterprise_reporting_tanstack"));
    expect(naming.map((file) => relative(ROOT, file))).toEqual([]);
  });
});
