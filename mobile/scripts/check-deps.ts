// scripts/check-deps.ts — fails CI if any package violates §0.5 layering (§III.12).
//
// Two rule sets are enforced:
//  1. Workspace imports: which @lap/* packages a package may depend on (dependencies point inward).
//  2. Infra SDK containment (I-1): PGlite may only appear in local-store, the Electric client only
//     in sync, `pg` only in server services. An SDK leaking upward is the failure mode the
//     abstraction exists to prevent, so it is linted, not trusted to review.
import { readFileSync } from "node:fs";
import { globSync } from "glob";
import { isMainModule } from "./is-main.js";

const RULES: Record<string, string[]> = {
  // package -> packages it is ALLOWED to import
  "agent-domain": [],
  "shared-kernel": ["agent-domain"],
  "agent-runtime": ["agent-domain", "shared-kernel"],
  "context": ["agent-domain", "shared-kernel"],
  "memory": ["agent-domain", "shared-kernel"],
  "rag": ["agent-domain", "shared-kernel"],
  "tools": ["agent-domain", "shared-kernel"],
  "policies": ["agent-domain", "shared-kernel"],
  "channels": ["agent-domain", "shared-kernel", "agent-runtime"],
  "local-store": ["agent-domain", "shared-kernel"],
  "sync": ["agent-domain", "shared-kernel"],
  "model-runtime": ["agent-domain", "shared-kernel"],
  "speech": ["agent-domain", "shared-kernel"],
  "auth": ["agent-domain", "shared-kernel"],
  "agent-core": ["*"], // composition root only
};

/** SDK module prefix -> the only packages allowed to import it (I-1). */
const SDK_OWNERS: Record<string, string[]> = {
  "@electric-sql/pglite": ["local-store"],
  "@electric-sql/client": ["sync"],
  "pg": [],            // server services only; no package under packages/ may import it
  "jose": ["auth"],    // ADR-0010: JWT verification stays inside the auth adapter
};

const IMPORT_RE = /(?:from|import)\s*\(?\s*["']([^"']+)["']/g;

export interface Violation {
  file: string;
  message: string;
}

export function checkWorkspace(root = "."): Violation[] {
  const violations: Violation[] = [];

  for (const [pkg, allowed] of Object.entries(RULES)) {
    const files = [
      ...globSync(`${root}/packages/${pkg}/src/**/*.ts`),
      ...globSync(`${root}/packages/${pkg}/testing/**/*.ts`),
    ];
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(IMPORT_RE)) {
        const spec = m[1];
        if (spec === undefined) continue;

        const workspace = /^@lap\/([\w-]+)/.exec(spec);
        if (workspace?.[1]) {
          const dep = workspace[1];
          if (dep !== pkg && !allowed.includes("*") && !allowed.includes(dep)) {
            violations.push({ file, message: `DEP VIOLATION: ${pkg} imports ${dep}` });
          }
          continue;
        }

        for (const [sdk, owners] of Object.entries(SDK_OWNERS)) {
          if ((spec === sdk || spec.startsWith(`${sdk}/`)) && !owners.includes(pkg)) {
            violations.push({
              file,
              message: `SDK LEAK [I-1]: ${pkg} imports ${spec} (allowed: ${owners.join(", ") || "none"})`,
            });
          }
        }

        // agent-domain is pure: no Node built-ins, no relative escapes out of the package.
        if (pkg === "agent-domain" && (spec.startsWith("node:") || spec.startsWith("../../"))) {
          violations.push({ file, message: `PURITY VIOLATION [§0.5]: agent-domain imports ${spec}` });
        }
      }
    }
  }
  return violations;
}

if (isMainModule(import.meta.url)) {
  const violations = checkWorkspace();
  for (const v of violations) console.error(`${v.message} (${v.file})`);
  if (violations.length > 0) {
    console.error(`${violations.length} layering violations (§0.5)`);
    process.exit(1);
  }
  console.log("dependency rules OK");
}
