import type { AppConfig } from "@lap/shared-kernel";

export const TENANT = "11111111-1111-7111-8111-111111111111";

/** Deterministic configuration for evaluation runs (I-11: results must be reproducible). */
export function evalConfig(agentApiUrl: string): AppConfig {
  return {
    databaseUrl: "postgres://localhost:5432/agent",
    electricUrl: "http://localhost:5133",
    syncPollMs: 100_000,
    agentApiUrl,
    agentApiTimeoutMs: 4000,
    llmProvider: "local",
    llmModel: "qwen3-0.6b",
    llmRuntime: "heuristic",
    llmTemperature: 0,
    llmMaxOutputTokens: 256,
    llmTimeoutMs: 8000,
    embeddingModel: "hashing-384-v1",
    embeddingDim: 384,
    asrRuntime: "sherpa-onnx",
    ttsRuntime: "sherpa-onnx",
    contextTokenBudget: 1800,
    ragMaxChunks: 6,
    memoryMaxFacts: 12,
    logLevel: "error",
    enabledAgents: [],
  };
}
