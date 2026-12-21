/**
 * One source item through the ingestion pipeline (report §9).
 *
 *   already seen?  → nothing is created (a redelivered message or a webhook retry)
 *   sender allowed → refused before any model reads a word (mailbox sources)
 *   extract        → values with the words they came from; a value with no source words is dropped
 *   merge          → the definition's fixed values are applied last; a message cannot set them
 *   validate       → the capability's own schema and caller values, as `dispatch` runs them
 *   policy         → all valid and confidence ≥ the agent's threshold: act. Otherwise: wait for a
 *                    person. Nothing extractable: rejected.
 *   dispatch       → in-process as the agent account (`surface: "ingest"`), under a key derived
 *                    from the definition, the source reference and the payload, so a retry returns
 *                    the first result
 *
 * The capability a message reaches is the definition's, never the message's. Every service the
 * capability calls asks its own role, ownership and query-access questions of the agent account,
 * so an item cannot do more than that account may.
 *
 * Collaborators are injected: the model, the store, the idempotency store and `dispatch`.
 */

import type { SessionUser } from "@/lib/auth/session";
import { AppError } from "@/lib/errors/app-error";
import type { AgentExtraction, AgentItemDecision, AgentItemStatus } from "@/lib/db/kysely-db";
import type { IdempotencyStore } from "@/lib/mcp/idempotency";
import { payloadHash as hashPayload } from "@/lib/mcp/idempotency";
import type { DispatchOptions, DispatchOutcome } from "../dispatch";
import type { AnyCapability, CapabilityContext } from "../types";
import {
  extractStructured,
  extractWithModel,
  mergeInput,
  type ExtractComplete,
  type Extraction,
} from "./extract";
import { itemIdempotencyKey, senderAllowed } from "./text";

export interface PipelineDefinition {
  id: string;
  name: string;
  ownerId: string;
  agentUserId: string;
  sourceKind: "imap" | "webhook";
  extraction: AgentExtraction;
  targetCapability: string;
  fixedInput: Record<string, unknown>;
  allowedSenders: string[];
  autoThreshold: number;
}

export interface SourceItem {
  /** Stable for the same message: its Message-ID, or the delivery id a webhook sender chose. */
  sourceRef: string;
  /** Hash of what was delivered; a different body under the same reference is not a new item. */
  payloadHash: string;
  sender: string | null;
  subject: string | null;
  /** Normalised text (model mode). */
  text: string;
  /** The JSON body (structured mode). */
  body: Record<string, unknown> | null;
}

export interface Verdicts {
  sender: "allowed" | "refused" | "not_applicable";
  dropped: Array<{ field: string; reason: string }>;
  validation: { ok: boolean; issues: Array<{ path: string; message: string }> };
  policy: string;
}

export interface ItemRow {
  id: string;
  runId: string;
  definitionId: string;
  sourceRef: string;
  payloadHash: string;
  sender: string | null;
  subject: string | null;
  sourceText: string;
  extracted: Record<string, unknown> | null;
  provenance: Extraction["provenance"] | null;
  verdicts: Verdicts;
  confidence: number | null;
  decision: AgentItemDecision;
  status: AgentItemStatus;
  reason: string | null;
  idempotencyKey: string;
  result: unknown;
  createdAt: string;
}

export interface ItemStore {
  /** The stored row for this source reference, if there is one. */
  exists(definitionId: string, sourceRef: string): Promise<boolean>;
  /** False when another delivery stored the same reference first. */
  insert(row: ItemRow): Promise<boolean>;
  /** Tell the definition's owner an item is waiting. */
  notifyReview(definition: PipelineDefinition, row: ItemRow): Promise<void>;
}

export interface PipelineDeps {
  /** The agent account, with the roles it holds now. */
  agent: SessionUser;
  store: ItemStore;
  idempotency: IdempotencyStore;
  /** The model; null when none is configured. */
  complete: ExtractComplete | null;
  capability: AnyCapability;
  dispatch: (
    name: string,
    input: unknown,
    context: CapabilityContext,
    options?: DispatchOptions
  ) => Promise<DispatchOutcome>;
  newId: () => string;
  now: () => Date;
}

export type ItemOutcome =
  | { kind: "duplicate" }
  | { kind: "retry_later"; reason: string }
  | { kind: "stored"; row: ItemRow };

function issuesOf(error: unknown): Array<{ path: string; message: string }> {
  if (error instanceof AppError) {
    const issues = (error.details as { issues?: unknown } | undefined)?.issues;
    if (Array.isArray(issues)) {
      return issues.filter(
        (issue): issue is { path: string; message: string } =>
          !!issue && typeof (issue as { path?: unknown }).path === "string" && typeof (issue as { message?: unknown }).message === "string"
      );
    }
  }
  return [];
}

/**
 * Whether the input would be accepted, without running it: `dispatch` parses and holds the caller
 * to its values before it asks for confirmation, and every ingest target asks for it.
 */
export async function validateInput(
  deps: Pick<PipelineDeps, "dispatch" | "agent">,
  name: string,
  input: Record<string, unknown>
): Promise<{ ok: true } | { ok: false; issues: Array<{ path: string; message: string }>; refusal: string | null }> {
  try {
    await deps.dispatch(name, input, { actor: deps.agent, surface: "ingest" });
    return { ok: true };
  } catch (error) {
    if (error instanceof AppError && error.code === "VALIDATION_ERROR") {
      return { ok: false, issues: issuesOf(error), refusal: null };
    }
    if (error instanceof AppError) return { ok: false, issues: [], refusal: error.message };
    throw error;
  }
}

function baseRow(
  definition: PipelineDefinition,
  item: SourceItem,
  runId: string,
  deps: PipelineDeps
): Omit<ItemRow, "decision" | "status" | "reason" | "verdicts" | "extracted" | "provenance" | "confidence" | "result"> {
  return {
    id: deps.newId(),
    runId,
    definitionId: definition.id,
    sourceRef: item.sourceRef,
    payloadHash: item.payloadHash,
    sender: item.sender,
    subject: item.subject,
    sourceText: item.text,
    idempotencyKey: itemIdempotencyKey(definition.id, item.sourceRef, item.payloadHash),
    createdAt: deps.now().toISOString(),
  };
}

async function finish(
  definition: PipelineDefinition,
  row: ItemRow,
  deps: PipelineDeps
): Promise<ItemOutcome> {
  if (!(await deps.store.insert(row))) return { kind: "duplicate" };
  if (row.status === "pending_review") await deps.store.notifyReview(definition, row);
  return { kind: "stored", row };
}

export async function processItem(
  definition: PipelineDefinition,
  item: SourceItem,
  runId: string,
  deps: PipelineDeps
): Promise<ItemOutcome> {
  if (await deps.store.exists(definition.id, item.sourceRef)) return { kind: "duplicate" };

  const base = baseRow(definition, item, runId, deps);
  const verdicts: Verdicts = {
    sender: definition.sourceKind === "imap" ? "allowed" : "not_applicable",
    dropped: [],
    validation: { ok: false, issues: [] },
    policy: "",
  };

  // 1. Who is speaking is decided before anything reads what they said.
  if (definition.sourceKind === "imap" && !senderAllowed(item.sender, definition.allowedSenders)) {
    verdicts.sender = "refused";
    verdicts.policy = "sender_not_allowed";
    return finish(
      definition,
      {
        ...base,
        sourceText: "",
        subject: null,
        extracted: null,
        provenance: null,
        verdicts,
        confidence: null,
        decision: "rejected",
        status: "rejected",
        reason: "The sender is not on this agent's list of allowed senders.",
        result: null,
      },
      deps
    );
  }

  // 2. Extract.
  let extraction: Extraction | null;
  if (definition.extraction === "structured") {
    extraction = extractStructured(deps.capability, definition.fixedInput, item.body ?? {});
  } else if (deps.complete) {
    extraction = await extractWithModel(deps.capability, definition.fixedInput, item.text, deps.complete);
  } else {
    extraction = null;
  }

  // No model to read the message: a person can still act on it, from the text beside the form.
  if (extraction === null) {
    verdicts.policy = "model_unavailable";
    return finish(
      definition,
      {
        ...base,
        extracted: {},
        provenance: {},
        verdicts,
        confidence: 0,
        decision: "review",
        status: "pending_review",
        reason: "The extraction model was not available, so nothing was read from this message.",
        result: null,
      },
      deps
    );
  }
  verdicts.dropped = extraction.dropped;

  if (Object.keys(extraction.values).length === 0) {
    verdicts.policy = "nothing_extracted";
    return finish(
      definition,
      {
        ...base,
        extracted: {},
        provenance: {},
        verdicts,
        confidence: 0,
        decision: "rejected",
        status: "rejected",
        reason: "Nothing in the message states a value this agent acts on.",
        result: null,
      },
      deps
    );
  }

  // 3. Merge and validate.
  const input = mergeInput(extraction.values, definition.fixedInput);
  const checked = await validateInput(deps, definition.targetCapability, input);
  verdicts.validation = checked.ok
    ? { ok: true, issues: [] }
    : { ok: false, issues: checked.issues };
  const common = {
    ...base,
    extracted: extraction.values,
    provenance: extraction.provenance,
    confidence: extraction.confidence,
  };

  // The agent account may not call it at all: a person cannot fix that by editing a value.
  if (!checked.ok && checked.refusal !== null) {
    verdicts.policy = "capability_refused";
    return finish(
      definition,
      { ...common, verdicts, decision: "rejected", status: "rejected", reason: checked.refusal, result: null },
      deps
    );
  }

  // 4. Policy.
  if (!checked.ok) {
    verdicts.policy = "invalid_input";
    return finish(
      definition,
      {
        ...common,
        verdicts,
        decision: "review",
        status: "pending_review",
        reason: "The extracted values are not yet a valid request.",
        result: null,
      },
      deps
    );
  }
  if (extraction.confidence < definition.autoThreshold) {
    verdicts.policy = "below_threshold";
    return finish(
      definition,
      {
        ...common,
        verdicts,
        decision: "review",
        status: "pending_review",
        reason: `Confidence ${extraction.confidence.toFixed(2)} is below this agent's threshold of ${definition.autoThreshold.toFixed(2)}.`,
        result: null,
      },
      deps
    );
  }

  // 5. Act, once.
  verdicts.policy = "auto";
  const key = common.idempotencyKey;
  const claim = await deps.idempotency.claim({
    actor: deps.agent.id,
    key,
    capability: definition.targetCapability,
    hash: hashPayload(definition.targetCapability, input),
  });
  if (claim.kind === "in_progress") {
    return { kind: "retry_later", reason: "The same item is being processed." };
  }
  if (claim.kind === "reused") {
    return { kind: "retry_later", reason: "The idempotency key was used for a different request." };
  }
  if (claim.kind === "replay") {
    return finish(
      definition,
      { ...common, verdicts, decision: "auto", status: "dispatched", reason: null, result: claim.result },
      deps
    );
  }

  try {
    const outcome = await deps.dispatch(
      definition.targetCapability,
      input,
      { actor: deps.agent, surface: "ingest", idempotencyKey: key },
      { confirmed: true }
    );
    const result = outcome.status === "completed" ? outcome.result : null;
    await deps.idempotency.complete(deps.agent.id, key, result);
    return finish(
      definition,
      { ...common, verdicts, decision: "auto", status: "dispatched", reason: null, result },
      deps
    );
  } catch (error) {
    await deps.idempotency.release(deps.agent.id, key);
    if (error instanceof AppError) {
      verdicts.policy = "service_refused";
      return finish(
        definition,
        {
          ...common,
          verdicts,
          decision: "auto",
          status: error.statusCode >= 500 ? "failed" : "rejected",
          reason: error.message,
          result: null,
        },
        deps
      );
    }
    throw error;
  }
}
