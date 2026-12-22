/**
 * A generated project builds its phone app from this repository's `mobile/`, copied in at
 * generation as `mobile/platform/`. The copy has to be everything the build and the image need, and
 * nothing a customer's repository should not carry.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findMobileSource, writeMobilePlatform } from "../vendor-mobile";

const TEMPLATES = join(import.meta.dirname, "../../../../templates");
const ROOT = join(TEMPLATES, "../../..");
/** What the modelling tool's project history refuses (packages/web/src/lib/server/project-git.ts). */
const SNAPSHOT_FILE_LIMIT = 5_000_000;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : [full];
  });
}

describe("writeMobilePlatform", () => {
  it("finds the phone app in the checkout, and nothing where there is none", async () => {
    expect(await findMobileSource(TEMPLATES)).toBe(join(ROOT, "mobile"));
    expect(await findMobileSource(mkdtempSync(join(tmpdir(), "no-mobile-")))).toBeNull();
  });

  it("copies what the build runs, and none of the tests, records or example agents", async () => {
    const source = (await findMobileSource(TEMPLATES))!;
    const out = mkdtempSync(join(tmpdir(), "mobile-vendor-"));
    const files = await writeMobilePlatform(out, source);
    const platform = join(out, "mobile/platform");
    const manifest = JSON.parse(readFileSync(join(platform, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(manifest.scripts["gen:agents"]).toContain("scripts/gen-agent-packages.ts");
    for (const present of [
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
      "deploy/Dockerfile",
      "scripts/gen-agent-packages.ts",
      "services/agent-api/src/main.ts",
      "apps/web/package.json",
      "apps/android/README.md",
      "infrastructure/electric/shapes.ts",
    ]) {
      expect(existsSync(join(platform, present)), present).toBe(true);
    }
    for (const absent of [
      "agents",
      "tests",
      "ADR",
      "docs",
      ".gstack",
      ".claude",
      ".github",
      "node_modules",
      "CLAUDE.md",
      "scripts/qa.ts",
      "apps/android/jvm-test",
      "packages/agent-core/src/agents.generated.ts",
    ]) {
      expect(existsSync(join(platform, absent)), absent).toBe(false);
    }
    const copied = walk(platform);
    expect(copied.filter((f) => /\.test\.tsx?$/.test(f))).toEqual([]);
    expect(Math.max(...copied.map((f) => statSync(f).size))).toBeLessThan(SNAPSHOT_FILE_LIMIT);

    // A second run replaces the copy rather than adding to it.
    expect(await writeMobilePlatform(out, source)).toBe(files);
    expect(walk(platform).length).toBe(files);
  });
});

describe("no second repository", () => {
  it("names the MobileAI repository nowhere a generated project is written from", () => {
    const generator = join(ROOT, "packages/generator");
    const files = [
      ...walk(join(generator, "src")),
      ...walk(join(generator, "templates/tanstack-start-nestjs")),
    ].filter(
      (f) =>
        !f.includes("/node_modules/") && !f.includes("/src/editors/") && !f.includes("__tests__")
    );
    expect(
      files.filter((f) => /businessappwithai\/MobileAI/i.test(readFileSync(f, "utf8")))
    ).toEqual([]);
  });
});
