/**
 * The overlay is a patch of OpenBot's own files at the pinned commit. When the pin moves, or the
 * patch is edited, it has to still apply to exactly those files — checked here against the pristine
 * files of the pin, read out of the checkout's git objects (the working tree may already carry the
 * patch from a build). Skipped, with the reason, where no checkout has been fetched.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");
const deps = JSON.parse(readFileSync(join(root, "deps.json"), "utf8")) as {
  dependencies: { name: string; path: string; ref: string }[];
};
const openbot = deps.dependencies.find((dependency) => dependency.name === "openbot")!;
const checkout = join(root, openbot.path);
const patch = join(root, "openbot-app/overlay.patch");
const patchText = readFileSync(patch, "utf8");
const files = [...patchText.matchAll(/^diff --git a\/(\S+) b\//gm)].map((match) => match[1]!);

const hasPin =
  existsSync(join(checkout, ".git")) &&
  Bun.spawnSync(["git", "cat-file", "-e", `${openbot.ref}^{commit}`], { cwd: checkout })
    .exitCode === 0;

describe("the OpenBot overlay", () => {
  test("is small, and touches only OpenBot's app", () => {
    expect(files.length).toBeGreaterThan(0);
    expect(files.every((file) => file.startsWith("app/"))).toBe(true);
    const added = patchText
      .split("\n")
      .filter((line) => line.startsWith("+") && !line.startsWith("+++"));
    expect(added.length).toBeLessThanOrEqual(40);
  });

  test.skipIf(!hasPin)(`applies cleanly at the pinned commit (needs ${openbot.path})`, () => {
    const dir = mkdtempSync(join(tmpdir(), "openbot-overlay-"));
    try {
      const archive = Bun.spawnSync(["git", "archive", "--format=tar", openbot.ref, ...files], {
        cwd: checkout,
        stdout: "pipe",
      });
      expect(archive.exitCode).toBe(0);
      expect(Bun.spawnSync(["tar", "-x", "-C", dir], { stdin: archive.stdout }).exitCode).toBe(0);
      const applied = Bun.spawnSync(["git", "apply", "--check", "--whitespace=nowarn", patch], {
        cwd: dir,
        stderr: "pipe",
      });
      expect(applied.stderr.toString()).toBe("");
      expect(applied.exitCode).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
