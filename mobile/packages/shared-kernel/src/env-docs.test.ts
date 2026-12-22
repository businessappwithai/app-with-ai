import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Guards the contract that every environment variable the code reads is documented in
// .env.example (production-readiness plan, Phase 0). Static scan: it reads source text, so a
// new `env.X` / `process.env["X"]` read fails here until the example file names it.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

function documentedKeys(): Set<string> {
  const text = readFileSync(join(ROOT, ".env.example"), "utf8");
  return new Set([...text.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1] as string));
}

function envReads(file: string): string[] {
  const text = readFileSync(file, "utf8");
  const dotted = [...text.matchAll(/\benv\.([A-Z][A-Z0-9_]*)\b/g)];
  const indexed = [...text.matchAll(/\benv\[\s*"([A-Z][A-Z0-9_]*)"\s*\]/g)];
  return [...dotted, ...indexed].map((m) => m[1] as string);
}

function sourcesToScan(): string[] {
  const files = [
    join(ROOT, "packages/shared-kernel/src/config.ts"),
    join(ROOT, "packages/auth/src/config.ts"),
    join(ROOT, "packages/shared-kernel/src/serverLimits.ts"),
    join(ROOT, "services/service-gateway/src/registry.ts"),
  ];
  const servicesDir = join(ROOT, "services");
  for (const name of readdirSync(servicesDir)) {
    const main = join(servicesDir, name, "src/main.ts");
    if (existsSync(main)) files.push(main);
  }
  return files;
}

describe(".env.example", () => {
  it("documents every environment variable the code reads", () => {
    const documented = documentedKeys();
    const missing = sourcesToScan().flatMap((file) =>
      envReads(file)
        .filter((key) => !documented.has(key))
        .map((key) => `${key} (read in ${file.slice(ROOT.length + 1)})`));
    expect(missing).toEqual([]);
  });

  it("scans the files that matter, so an empty scan cannot pass vacuously", () => {
    const keys = sourcesToScan().flatMap(envReads);
    expect(keys).toContain("DATABASE_URL");
    expect(keys).toContain("SHIPPING_BASE_URL");
    expect(keys).toContain("AUTH_MODE");
    expect(keys).toContain("NODE_ENV");
  });
});
