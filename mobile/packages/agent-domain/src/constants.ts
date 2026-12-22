/** I-10: the ONE place the vector dimension is defined. Read from config at boot;
 *  this default MUST equal EMBEDDING_DIM in the active env. */
export const EMBEDDING_DIM = 384;

/**
 * I-10 covers the model as well as the dimension: vectors from two different models are not
 * comparable, so storage stamps this name and retrieval filters on it. Changing it is a
 * migration, not a config tweak.
 */
export const DEFAULT_EMBEDDING_MODEL = "hashing-384-v1";

export const CONTEXT_DEFAULTS = {
  tokenBudget: 1800,
  ragMaxChunks: 6,
  memoryMaxFacts: 12,
} as const;

/** Per-section slices of the context budget (Part II §69), expressed as fractions so the
 *  absolute budget stays single-sourced in config. */
export const CONTEXT_SECTION_SHARE = {
  system: 0.17,
  memory: 0.13,
  knowledge: 0.33,
  live: 0.17,
  dialogue: 0.2,
} as const;

/** Data Authority Hierarchy (Part II §12, invariant I-5). Lower index = higher authority. */
export const AUTHORITY_ORDER = [
  "live_service",
  "verified_db",
  "synced_cache",
  "knowledge",
  "memory",
  "conversation_inference",
  "model_prior",
] as const;
export type AuthorityTier = (typeof AUTHORITY_ORDER)[number];

/** Rank of an authority tier; lower wins (I-5). */
export const authorityRank = (tier: AuthorityTier): number => AUTHORITY_ORDER.indexOf(tier);

/** I-5: returns true when `candidate` may override `incumbent`. */
export const mayOverride = (candidate: AuthorityTier, incumbent: AuthorityTier): boolean =>
  authorityRank(candidate) < authorityRank(incumbent);

/** Confidence floor below which a memory candidate is discarded (Part II §15). */
export const MEMORY_CONFIDENCE_FLOOR = 0.6;

/** Retrieval score floor below which knowledge is not treated as evidence (Part II §135). */
export const RAG_CONFIDENCE_FLOOR = 0.35;

/** Recent dialogue kept verbatim before compression kicks in (Part II §70). */
export const RECENT_TURNS_WINDOW = 6;

/** Runtime contract version an agent package must be compatible with (I-11). */
export const RUNTIME_VERSION = "1.0.0";
