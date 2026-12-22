import { z } from "zod";
import {
  AppError, MEMORY_SCOPES, RUNTIME_VERSION,
  type AgentDefinition, type Channel, type MemoryScope, type RagProfile,
} from "@lap/agent-domain";

/** §III.15 / Part II §117 — the agent package manifest. Config only; no secrets (I-12). */
const ManifestSchema = z.object({
  package: z.object({ id: z.string().min(1), version: z.string().min(1) }),
  agent: z.object({
    code: z.string().min(1),
    name: z.string().min(1),
    description: z.string().default(""),
    greeting: z.string().default("How can I help?"),
    suggestions: z.array(z.string().min(1)).max(6).default([]),
    suggested_records: z.array(z.object({
      name: z.string().min(1), plural: z.string().min(1), moves: z.boolean(),
    })).max(12).default([]),
  }),
  model: z.object({
    name: z.string(),
    temperature: z.number().min(0).max(2).default(0.2),
    max_output_tokens: z.number().int().positive().default(256),
  }),
  rag: z.object({
    profile: z.string(),
    version: z.string(),
    retrieve_k: z.number().int().positive().default(12),
    select_k: z.number().int().positive().default(4),
    min_score: z.number().min(0).max(1).default(0.35),
    max_chunk_tokens: z.number().int().positive().default(220),
    strategy: z.enum(["local_only", "local_first", "hybrid", "remote_first"]).default("local_first"),
    sources: z.array(z.string()).default([]),
  }),
  tools: z.array(z.string()).default([]),
  grants: z.array(z.string()).default([]),
  memory: z.object({ scopes: z.array(z.string()).default(["caller", "conversation"]) }),
  channels: z.array(z.enum(["voice", "chat", "api"])).default(["chat"]),
  policies: z.object({
    version: z.string(),
    require_sources_for_business_facts: z.boolean().default(true),
    min_confidence: z.number().min(0).max(1).default(0.4),
  }),
  minimum_runtime: z.object({ version: z.string() }),
  prompts: z.object({ system: z.string().min(1) }),
});

export type AgentManifest = z.infer<typeof ManifestSchema>;

/** Semver compare limited to `major.minor.patch`; agent packages do not use pre-release tags. */
function satisfiesRuntime(required: string, actual: string): boolean {
  const parse = (v: string): number[] => v.split(".").map((p) => Number.parseInt(p, 10) || 0);
  const [rMajor = 0, rMinor = 0, rPatch = 0] = parse(required);
  const [aMajor = 0, aMinor = 0, aPatch = 0] = parse(actual);
  if (aMajor !== rMajor) return false;                    // major must match exactly
  if (aMinor !== rMinor) return aMinor > rMinor;
  return aPatch >= rPatch;
}

function toMemoryScopes(values: readonly string[]): MemoryScope[] {
  const scopes: MemoryScope[] = [];
  for (const value of values) {
    const scope = MEMORY_SCOPES.find((s) => s === value);
    if (scope === undefined) {
      throw AppError.of("validation", `unknown memory scope in agent package: ${value}`, {
        invariant: "I-8",
      });
    }
    scopes.push(scope);
  }
  return scopes;
}

/**
 * Validates a manifest and resolves it into the runtime's `AgentDefinition`.
 *
 * I-12 is enforced here rather than trusted: any key that looks like a credential fails the
 * load, so a package cannot smuggle a secret into a device build.
 */
export function parseAgentManifest(manifest: unknown): AgentManifest {
  const parsed = ManifestSchema.safeParse(manifest);
  if (!parsed.success) {
    throw AppError.of("validation", `invalid agent package: ${parsed.error.issues
      .map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
  }
  assertNoSecrets(manifest);
  return parsed.data;
}

export function loadAgentPackage(manifest: unknown): AgentDefinition {
  const m = parseAgentManifest(manifest);

  if (!satisfiesRuntime(m.minimum_runtime.version, RUNTIME_VERSION)) {
    throw AppError.of(
      "validation",
      `agent package ${m.package.id} requires runtime ${m.minimum_runtime.version}, ` +
      `this runtime is ${RUNTIME_VERSION}`,
      { invariant: "I-11" },
    );
  }

  return {
    packageId: m.package.id,
    packageVersion: m.package.version,
    code: m.agent.code,
    name: m.agent.name,
    description: m.agent.description,
    greeting: m.agent.greeting,
    suggestions: m.agent.suggestions,
    suggestedRecords: m.agent.suggested_records,
    model: {
      name: m.model.name,
      temperature: m.model.temperature,
      maxOutputTokens: m.model.max_output_tokens,
    },
    systemPrompt: m.prompts.system,
    rag: { profile: m.rag.profile, version: m.rag.version },
    tools: m.tools,
    grants: m.grants,
    memoryScopes: toMemoryScopes(m.memory.scopes),
    channels: m.channels as Channel[],
    policies: {
      version: m.policies.version,
      requireSourcesForBusinessFacts: m.policies.require_sources_for_business_facts,
      minConfidence: m.policies.min_confidence,
    },
    minimumRuntime: m.minimum_runtime.version,
  };
}

export function ragProfileOf(manifest: AgentManifest): RagProfile {
  return {
    code: manifest.rag.profile,
    version: manifest.rag.version,
    retrieveK: manifest.rag.retrieve_k,
    selectK: manifest.rag.select_k,
    minScore: manifest.rag.min_score,
    maxChunkTokens: manifest.rag.max_chunk_tokens,
    sources: manifest.rag.sources,
    strategy: manifest.rag.strategy,
  };
}

/**
 * Matched against whole key *components*, not substrings: `max_output_tokens` is a budget, not a
 * credential, and a detector that cannot tell the difference gets switched off by the first
 * engineer it blocks — which is how I-12 stops being enforced.
 */
const SECRET_COMPONENTS = new Set([
  "secret", "secrets", "password", "passwd", "pwd", "credential", "credentials",
  "apikey", "privatekey", "accesskey", "clientsecret", "bearer",
]);

/**
 * "token" is the awkward one: `access_token` is a credential, `max_output_tokens` and
 * `tokenBudget` are counts. It is only flagged as a whole key on its own, or paired with a
 * credential qualifier below.
 */
const BARE_SECRET_KEYS = new Set(["token", "auth", "authorization", "key"]);

/** Two-word forms that only read as sensitive together, e.g. `access_token`, `private_key`. */
const SECRET_PAIRS = new Set([
  "api key", "private key", "access token", "refresh token", "client secret", "secret key",
  "auth token", "session token",
]);

const SECRET_VALUE_RE = /^(sk-|ghp_|xox[baprs]-|eyJ[A-Za-z0-9_-]{10,}\.)/;

/** Splits `maxOutputTokens`, `max_output_tokens` and `max-output-tokens` alike. */
function keyComponents(key: string): string[] {
  return key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .split(/[^A-Za-z0-9]+/)
    .filter((p) => p !== "")
    .map((p) => p.toLowerCase());
}

export function looksLikeSecretKey(key: string): boolean {
  const parts = keyComponents(key);
  if (parts.some((p) => SECRET_COMPONENTS.has(p))) return true;
  if (parts.length === 1 && parts[0] !== undefined && BARE_SECRET_KEYS.has(parts[0])) return true;
  for (let i = 0; i + 1 < parts.length; i++) {
    if (SECRET_PAIRS.has(`${parts[i]} ${parts[i + 1]}`)) return true;
  }
  return false;
}

/** I-12: agent packages carry configuration only. Credentials live server-side. */
export function assertNoSecrets(value: unknown, path: string[] = []): void {
  if (value === null || value === undefined) return;

  if (typeof value === "string") {
    if (SECRET_VALUE_RE.test(value)) {
      throw AppError.of("validation",
        `agent package field ${path.join(".")} looks like a credential`, { invariant: "I-12" });
    }
    return;
  }
  if (typeof value !== "object") return;

  if (Array.isArray(value)) {
    value.forEach((v, i) => assertNoSecrets(v, [...path, String(i)]));
    return;
  }
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (looksLikeSecretKey(key)) {
      throw AppError.of("validation",
        `agent package declares a secret-like field: ${[...path, key].join(".")}`,
        { invariant: "I-12" });
    }
    assertNoSecrets(child, [...path, key]);
  }
}
