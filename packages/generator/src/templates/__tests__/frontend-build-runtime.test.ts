/**
 * Regression: `docker compose up --build` on a downloaded project died in the
 * frontend image with
 *
 *   ENOENT: ... /app/frontend/.vinxi/build/client/_build/.vite/manifest.json
 *   target frontend: failed to solve: ResourceExhausted: ... cannot allocate memory
 *
 * Bun ignores `--max-old-space-size`, so bundling Monaco and the GoRules editor
 * outgrew a default Docker VM. For a while the bundler ran on Node because of it.
 * A generated project runs on Bun 1.5.0 alone now, and what keeps the build in
 * memory is `BUN_JSC_forceRAMSize`: told 4 GB, it peaks near 7 (measured on the CRM).
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../../../templates/tanstack-start-nestjs");

describe.each([
  ["frontend/Dockerfile.hbs", "builder"],
  ["Dockerfile.hbs", "build"],
])("%s", (file, stage) => {
  const source = readFileSync(join(ROOT, file), "utf8");

  it("runs every stage on Bun 1.5.0", () => {
    const images = [...source.matchAll(/^FROM (\S+)(?: AS (\S+))?$/gm)];
    expect(images.map((m) => m[1])).toEqual(["oven/bun:1.5.0-alpine", "oven/bun:1.5.0-alpine"]);
    expect(images[0]?.[2]).toBe(stage);
  });

  it("caps the bundler's memory at a figure the reader can set", () => {
    expect(source).toContain("ARG BUILD_HEAP_MB=4096");
    expect(source).toContain(
      "BUN_JSC_forceRAMSize=$((BUILD_HEAP_MB * 1048576)) bun --bun vinxi build"
    );
  });
});

describe("a build outside Docker", () => {
  it("has the same cap", () => {
    const manifest = readFileSync(join(ROOT, "frontend/package.json.hbs"), "utf8");
    expect(manifest).toContain('"build": "BUN_JSC_forceRAMSize=4294967296 bun --bun vinxi build"');
  });
});

describe("Electric shapes do not share the page's connection pool", () => {
  const read = (f: string) => readFileSync(join(ROOT, f), "utf8");

  it("passes VITE_ELECTRIC_PROXY_URL to the front-end build, defaulting to the API port", () => {
    expect(read("frontend/Dockerfile.hbs")).toContain(
      "ENV VITE_ELECTRIC_PROXY_URL=${VITE_ELECTRIC_PROXY_URL}"
    );
    expect(read("docker-compose.yml.hbs")).toMatch(
      /VITE_ELECTRIC_PROXY_URL: \$\{VITE_ELECTRIC_PROXY_URL:-http:\/\/localhost:\{\{project\.backendPort\}\}\/api\/v1\/shape\}/
    );
  });

  it("drops Electric's CORS headers but keeps access-control-expose-headers", () => {
    const src = read("backend/src/modules/electric/electric.controller.ts.hbs");
    const set = /const CORS_HEADERS = new Set\(\[([\s\S]*?)\]\)/.exec(src)?.[1] ?? "";
    expect(set).toContain("access-control-allow-origin");
    expect(set).toContain("access-control-allow-credentials");
    expect(set).not.toContain("expose-headers");
  });
});
