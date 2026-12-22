/**
 * The overlay that puts the reporting platform under `/report` anchors on lines of the
 * platform's own source. The static server was rewritten and the overlay was not, so every
 * `--with-chat` report image failed to build. Nothing but `docker build` ran it; this does,
 * against the `reporting/` in this repository.
 */
import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = join(__dirname, "../../../../../..");
const OVERLAY = join(
  ROOT,
  "packages/generator/templates/tanstack-start-nestjs/reporting/subpath-overlay.ts"
);
const PORT = 4787;

describe("the reporting sub-path overlay", () => {
  const dir = mkdtempSync(join(tmpdir(), "subpath-overlay-"));
  const overlay = () =>
    spawnSync("bun", [OVERLAY, "--dir", dir, "--base", "/report"], { encoding: "utf8" });
  let first: ReturnType<typeof overlay>;

  beforeAll(() => {
    for (const path of ["src", "vite.config.ts", "server-static-wrapper.mjs"]) {
      cpSync(join(ROOT, "reporting", path), join(dir, path), { recursive: true });
    }
    first = overlay();
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("applies to the platform's current source, and a second run changes nothing", () => {
    expect(first.stderr + first.stdout).not.toContain("FAIL");
    expect(first.status).toBe(0);
    const once = readFileSync(join(dir, "server-static-wrapper.mjs"), "utf8");
    expect(overlay().status).toBe(0);
    expect(readFileSync(join(dir, "server-static-wrapper.mjs"), "utf8")).toBe(once);
  });

  it("serves files under the prefix and hands the router the prefixed path", async () => {
    for (const folder of ["dist/client/assets", "dist/server", "public/vs"]) {
      mkdirSync(join(dir, folder), { recursive: true });
    }
    writeFileSync(join(dir, "dist/client/assets/app.js"), "asset");
    writeFileSync(join(dir, "public/favicon.ico"), "icon");
    writeFileSync(join(dir, "public/vs/loader.js"), "loader");
    writeFileSync(
      join(dir, "dist/server/server.js"),
      "export default { fetch: (r) => new Response('router ' + new URL(r.url).pathname) };"
    );
    const server = spawn("bun", ["server-static-wrapper.mjs"], {
      cwd: dir,
      env: { ...process.env, PORT: String(PORT) },
      stdio: ["ignore", "pipe", "inherit"],
    });
    try {
      await new Promise<void>((resolve) => server.stdout.once("data", () => resolve()));
      const get = async (path: string) => (await fetch(`http://127.0.0.1:${PORT}${path}`)).text();
      expect(await get("/report/assets/app.js")).toBe("asset");
      expect(await get("/report/favicon.ico")).toBe("icon");
      expect(await get("/report/vs/loader.js")).toBe("loader");
      expect(await get("/report/dashboard")).toBe("router /report/dashboard");
    } finally {
      server.kill();
    }
  }, 20_000);
});
