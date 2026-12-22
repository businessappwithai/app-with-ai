import { fileURLToPath } from "node:url";

const PACKAGES = [
  "agent-domain", "shared-kernel", "agent-core", "agent-runtime", "context", "memory",
  "rag", "tools", "policies", "channels", "model-runtime", "speech", "local-store", "sync",
  "auth",
] as const;

const SERVICES = [
  "agent-api", "service-gateway", "rag-service", "memory-service", "ingestion-service",
] as const;

/** Map @lap/* to workspace sources so tests run without a build step. */
export function workspaceAliases(): Record<string, string> {
  const root = fileURLToPath(new URL(".", import.meta.url));
  const alias: Record<string, string> = {
    "@lap/agent-domain/testing": `${root}packages/agent-domain/testing/index.ts`,
    "@lap/auth/testing": `${root}packages/auth/testing/index.ts`,
    "@lap/electric-shapes": `${root}infrastructure/electric/shapes.ts`,
  };
  for (const p of PACKAGES) alias[`@lap/${p}`] = `${root}packages/${p}/src/index.ts`;
  for (const s of SERVICES) alias[`@lap/${s}`] = `${root}services/${s}/src/index.ts`;
  return alias;
}
