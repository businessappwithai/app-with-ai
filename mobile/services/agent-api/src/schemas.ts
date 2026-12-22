import { z } from "zod";
import {
  AppError, EMBEDDING_DIM, MEMORY_SCOPES, isUuid,
  type DataRequest, type KnowledgeQuery, type MemoryItem, type MemoryQuery, type MemoryScope,
  type Uuid,
} from "@lap/agent-domain";

/**
 * Part II §115, I-7 — what the Agent API accepts. Every route parses its input here instead of
 * casting it, so nothing the caller sent reaches a store unchecked.
 *
 * Unknown fields are stripped, not rejected: a client that sends a little extra (the device posts
 * whole domain objects) keeps working, and the extra never travels further. The tenant is never
 * read from a body (it comes from the verified identity), so schemas that mirror a domain type
 * omit it, and a body that names one is simply ignored.
 */

const MAX_TEXT = 4_000;
const MAX_KEY = 200;
const MAX_JSON_BYTES = 64 * 1024;
const MAX_LIST = 100;

const uuid = z.custom<Uuid>(isUuid, "must be a uuid");
const shortText = z.string().min(1).max(MAX_KEY);
const iso = z.string().datetime({ offset: true });
const scope = z.custom<MemoryScope>(
  (v) => typeof v === "string" && (MEMORY_SCOPES as readonly string[]).includes(v),
  "must be a known memory scope",
);

/**
 * Any JSON value (null included), present and bounded: a memory value is a note, not a place to
 * park a file. `z.unknown()` types the key as optional, so presence is enforced here at run time.
 */
const jsonValue = z.unknown().refine((v) => {
  if (v === undefined) return false;
  try {
    return (JSON.stringify(v) ?? "").length <= MAX_JSON_BYTES;
  } catch {
    return false;
  }
}, `is required and must be JSON no larger than ${MAX_JSON_BYTES} bytes`);

const embedding = z.array(z.number().finite()).length(EMBEDDING_DIM);

const provenance = z.object({
  sourceType: shortText,
  sourceId: shortText.optional(),
  retrievedAt: iso,
  freshness: z.enum(["live", "cached", "stale"]).optional(),
  confidence: z.number().min(0).max(1).optional(),
  version: shortText.optional(),
  title: z.string().max(MAX_TEXT).optional(),
  section: z.string().max(MAX_TEXT).optional(),
});

export const memoryItemBody = z.object({
  id: uuid,
  scope,
  subjectType: shortText.optional(),
  subjectId: shortText.optional(),
  key: shortText,
  value: jsonValue,
  confidence: z.number().min(0).max(1).optional(),
  source: provenance.optional(),
  validFrom: iso.optional(),
  validUntil: iso.optional(),
  updatedAt: iso.optional(),
});

export const memoryQueryBody = z.object({
  scope: scope.optional(),
  subjectType: shortText.optional(),
  subjectId: shortText.optional(),
  keys: z.array(shortText).max(MAX_LIST).optional(),
  limit: z.number().int().min(1).max(200).optional(),
  asOf: iso.optional(),
});

export const knowledgeQueryBody = z.object({
  agentId: uuid,
  text: z.string().min(1).max(MAX_TEXT),
  embedding: embedding.optional(),
  limit: z.number().int().min(1).max(50).optional(),
  profile: shortText.optional(),
  sources: z.array(shortText).max(MAX_LIST).optional(),
  minScore: z.number().min(0).max(1).optional(),
});

export const dataRequestBody = z.object({
  agentId: uuid,
  service: shortText,
  operation: shortText,
  arguments: z.record(z.unknown()).default({}),
  maxAgeMs: z.number().int().nonnegative().optional(),
});

export const embeddingsBody = z.object({
  input: z.array(z.string().max(8_000)).max(64).default([]),
});

/** The row a device pushes for `agent_memory`: snake_case, exactly as it sits in its database. */
const memoryRow = z.object({
  agent_id: uuid,
  scope: scope.default("conversation"),
  subject_type: z.string().max(MAX_KEY).nullish(),
  subject_id: z.string().max(MAX_KEY).nullish(),
  key: shortText,
  value: jsonValue,
  confidence: z.number().min(0).max(1).nullish(),
  source_type: z.string().max(MAX_KEY).nullish(),
});

export const syncPushBody = z.object({
  entity: shortText,
  entityId: shortText,
  operation: z.enum(["insert", "update", "delete"]),
  payload: z.record(z.unknown()).default({}),
}).superRefine((body, ctx) => {
  // Entity authorisation belongs to the store (I-2); the shape of what it will read does not.
  if (body.entity !== "agent_memory" || body.operation === "delete") return;
  const row = memoryRow.safeParse(body.payload);
  if (!row.success) {
    for (const issue of row.error.issues) {
      ctx.addIssue({ ...issue, path: ["payload", ...issue.path] });
    }
  }
});

/** Parses `input` or throws a typed 400 naming each offending field (I-9). */
export function parseInput<S extends z.ZodTypeAny>(schema: S, input: unknown, what: string): z.output<S> {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data;
  throw AppError.of(
    "validation",
    `invalid ${what}: ${parsed.error.issues
      .map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ")}`,
  );
}

export function requireUuid(value: string | undefined, what: string): Uuid {
  if (!isUuid(value)) throw AppError.of("validation", `${what} must be a uuid`, { invariant: "I-7" });
  return value;
}

// Compile-time guard: what the schemas produce must stay assignable to what the stores take.
type Assert<T extends true> = T;
export type SchemaMatchesDomain = [
  Assert<z.output<typeof memoryQueryBody> extends Omit<MemoryQuery, "tenantId" | "agentId"> ? true : false>,
  Assert<z.output<typeof knowledgeQueryBody> extends Omit<KnowledgeQuery, "tenantId"> ? true : false>,
  Assert<z.output<typeof dataRequestBody> extends Omit<DataRequest, "tenantId"> ? true : false>,
  // `value` is omitted: zod types an `unknown` field as optional; presence is enforced at run time.
  Assert<z.output<typeof memoryItemBody> extends Omit<MemoryItem, "tenantId" | "agentId" | "value"> ? true : false>,
];
