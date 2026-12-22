// Every field mirrors .env.example (§III.2). Validated at boot so misconfiguration fails fast.
import { z } from "zod";
import { AppError, DEFAULT_EMBEDDING_MODEL, EMBEDDING_DIM } from "@lap/agent-domain";

const schema = z.object({
  databaseUrl: z.string().url(),
  electricUrl: z.string().url(),
  syncPollMs: z.coerce.number().int().positive().default(1000),

  agentApiUrl: z.string().url(),
  agentApiTimeoutMs: z.coerce.number().int().positive().default(5000),

  llmProvider: z.enum(["local", "remote"]).default("local"),
  llmModel: z.string().default("qwen3-0.6b"),
  llmRuntime: z.enum(["llama.cpp", "onnx", "remote", "heuristic"]).default("llama.cpp"),
  llmTemperature: z.coerce.number().min(0).max(2).default(0.2),
  llmMaxOutputTokens: z.coerce.number().int().positive().default(256),
  llmTimeoutMs: z.coerce.number().int().positive().default(8000),

  // I-10 / ADR-0006: single-sourced. A non-default model is served by the server, so the
  // default must be the on-device hashing embedder or an unset env silently goes remote first.
  embeddingModel: z.string().default(DEFAULT_EMBEDDING_MODEL),
  embeddingDim: z.coerce.number().int().positive().default(384),

  asrRuntime: z.string().default("sherpa-onnx"),
  ttsRuntime: z.string().default("sherpa-onnx"),

  contextTokenBudget: z.coerce.number().int().positive().default(1800),
  ragMaxChunks: z.coerce.number().int().positive().default(6),
  memoryMaxFacts: z.coerce.number().int().positive().default(12),

  logLevel: z.enum(["debug", "info", "warn", "error"]).default("info"),

  // ADR-0015: which installed agent packages this deployment offers, and which opens first.
  // Empty = every installed package, as before.
  enabledAgents: z.array(z.string().regex(/^[a-z0-9][a-z0-9-]*$/)).default([]),
  defaultAgent: z.string().regex(/^[a-z0-9][a-z0-9-]*$/).optional(),
});

export type AppConfig = z.infer<typeof schema>;

export type EnvSource = Record<string, string | undefined>;

/** Works in Node and in the WebView host, where `process` does not exist. */
export function defaultEnv(): EnvSource {
  const g = globalThis as { process?: { env?: EnvSource }; __LAP_ENV__?: EnvSource };
  return g.__LAP_ENV__ ?? g.process?.env ?? {};
}

/** Defaults that let the platform boot on-device with no server reachable (I-13). */
const FALLBACKS = {
  DATABASE_URL: "postgres://localhost:5432/agent",
  ELECTRIC_URL: "http://localhost:5133",
  AGENT_API_URL: "http://localhost:8787",
} as const;

export function loadConfig(env: EnvSource = defaultEnv()): AppConfig {
  const parsed = schema.safeParse({
    databaseUrl: env.DATABASE_URL ?? FALLBACKS.DATABASE_URL,
    electricUrl: env.ELECTRIC_URL ?? FALLBACKS.ELECTRIC_URL,
    syncPollMs: env.SYNC_POLL_MS,
    agentApiUrl: env.AGENT_API_URL ?? FALLBACKS.AGENT_API_URL,
    agentApiTimeoutMs: env.AGENT_API_TIMEOUT_MS,
    llmProvider: env.LLM_PROVIDER,
    llmModel: env.LLM_MODEL,
    llmRuntime: env.LLM_RUNTIME,
    llmTemperature: env.LLM_TEMPERATURE,
    llmMaxOutputTokens: env.LLM_MAX_OUTPUT_TOKENS,
    llmTimeoutMs: env.LLM_TIMEOUT_MS,
    embeddingModel: env.EMBEDDING_MODEL,
    embeddingDim: env.EMBEDDING_DIM,
    asrRuntime: env.ASR_RUNTIME,
    ttsRuntime: env.TTS_RUNTIME,
    contextTokenBudget: env.CONTEXT_TOKEN_BUDGET,
    ragMaxChunks: env.RAG_MAX_CHUNKS,
    memoryMaxFacts: env.MEMORY_MAX_FACTS,
    logLevel: env.LOG_LEVEL,
    enabledAgents: (env.ENABLED_AGENTS ?? "").split(",").map((c) => c.trim()).filter((c) => c !== ""),
    defaultAgent: env.DEFAULT_AGENT === "" ? undefined : env.DEFAULT_AGENT,
  });

  if (!parsed.success) {
    throw AppError.of("validation", `invalid configuration: ${parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  const cfg = parsed.data;

  // I-10: fail loudly if the code default and the runtime env disagree.
  if (cfg.embeddingDim !== EMBEDDING_DIM) {
    throw AppError.of(
      "validation",
      `EMBEDDING_DIM mismatch: env=${cfg.embeddingDim} code=${EMBEDDING_DIM}`,
      { invariant: "I-10" },
    );
  }
  return cfg;
}
