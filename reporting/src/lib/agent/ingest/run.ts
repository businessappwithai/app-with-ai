/**
 * Running an ingestion agent: a mailbox poll, or one webhook delivery.
 *
 * Both build the same pipeline dependencies and hand each source item to `processItem`. A poll
 * moves the mailbox's high-water mark only past messages that were handled (stored, or recognised
 * as already stored), and stops at the first one it must retry, so nothing is skipped.
 */

import { isAdminRoleName } from "@/lib/auth/admin-role";
import type { SessionUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db/config";
import { appError } from "@/lib/errors/app-error";
import { databaseIdempotencyStore } from "@/lib/mcp/idempotency";
import { loadActor } from "@/lib/permissions/actor";
import { dispatch } from "../dispatch";
import { completeForExtraction } from "../form-model-extract";
import { resolveCapability } from "../registry";
import {
  loadDefinition,
  readSourceConfig,
  toPipelineDefinition,
  type ImapConfig,
  type WebhookConfig,
} from "./definitions";
import { readMailbox } from "./imap";
import { processItem, type ItemOutcome, type PipelineDefinition, type PipelineDeps, type SourceItem } from "./pipeline";
import { databaseItemStore, finishRun, startRun, type RunCounts } from "./store";
import { sha256, verifySignature, MIN_WEBHOOK_SECRET } from "./text";

function emptyCounts(): RunCounts {
  return { received: 0, dispatched: 0, queued: 0, rejected: 0, duplicates: 0 };
}

function tally(counts: RunCounts, outcome: ItemOutcome): void {
  counts.received += 1;
  if (outcome.kind === "duplicate") counts.duplicates += 1;
  else if (outcome.kind === "stored") {
    if (outcome.row.status === "pending_review") counts.queued += 1;
    else if (outcome.row.status === "dispatched") counts.dispatched += 1;
    else counts.rejected += 1;
  }
}

export interface Collaborators {
  agent: SessionUser;
  deps: PipelineDeps;
}

/** The agent account as it stands now, refused if it has become an administrator or is gone. */
async function agentFor(definition: PipelineDefinition): Promise<SessionUser> {
  const actor = await loadActor(definition.agentUserId);
  if (!actor) throw appError("FORBIDDEN", { message: "The agent account is inactive or gone" });
  const kind = await getDb().selectFrom("users").select("kind").where("id", "=", actor.id).executeTakeFirst();
  if (kind?.kind !== "agent") throw appError("FORBIDDEN", { message: "The account is not an agent account" });
  const privileged =
    actor.permissions.includes("*:*") ||
    actor.permissions.includes("admin:*") ||
    actor.roles.some(isAdminRoleName);
  if (privileged) throw appError("FORBIDDEN", { message: "The agent account holds an administrator role" });
  return { ...actor, kind: "agent" };
}

export async function collaboratorsFor(definition: PipelineDefinition): Promise<Collaborators> {
  const agent = await agentFor(definition);
  const capability = await resolveCapability(definition.targetCapability, agent);
  if (!capability) {
    throw appError("FORBIDDEN", { message: `The agent account may no longer call ${definition.targetCapability}` });
  }
  return {
    agent,
    deps: {
      agent,
      store: databaseItemStore,
      idempotency: databaseIdempotencyStore,
      complete: completeForExtraction,
      capability,
      dispatch,
      newId: () => crypto.randomUUID(),
      now: () => new Date(),
    },
  };
}

export interface PollResult {
  runId: string;
  counts: RunCounts;
  more: boolean;
  /** Why the poll stopped early or failed; null when it ran to the end. */
  error: string | null;
}

/** One poll of a mailbox source. */
export async function pollDefinition(
  definitionId: string,
  trigger: "schedule" | "manual",
  overrides: Partial<Pick<PipelineDeps, "complete">> & { read?: typeof readMailbox } = {}
): Promise<PollResult> {
  const row = await loadDefinition({ id: definitionId });
  if (!row) throw appError("NOT_FOUND", { message: "Agent not found" });
  if (row.source_kind !== "imap") throw appError("VALIDATION_ERROR", { message: "Only a mailbox source is polled" });
  const definition = toPipelineDefinition(row);
  const counts = emptyCounts();
  const runId = await startRun(definition.id, trigger);
  const db = getDb();
  let error: string | null = null;
  let more = false;

  try {
    if (!row.is_active) throw new Error("The agent is switched off.");
    const { deps } = await collaboratorsFor(definition);
    if ("complete" in overrides) deps.complete = overrides.complete ?? null;
    const config = readSourceConfig<ImapConfig>(row);
    const read = await (overrides.read ?? readMailbox)(config, {
      uidValidity: row.mailbox_uid_validity,
      lastUid: Number(row.last_uid),
    });
    more = read.more;
    let mark = row.mailbox_uid_validity === read.uidValidity ? Number(row.last_uid) : 0;
    for (const message of read.messages) {
      const outcome = await processItem(definition, message, runId, deps);
      if (outcome.kind === "retry_later") {
        error = outcome.reason;
        break;
      }
      tally(counts, outcome);
      mark = Math.max(mark, message.uid);
    }
    await db
      .updateTable("agent_definitions")
      .set({ mailbox_uid_validity: read.uidValidity, last_uid: mark })
      .where("id", "=", definition.id)
      .execute();
  } catch (failure) {
    error = failure instanceof Error ? failure.message : String(failure);
  }

  await finishRun(runId, counts, error);
  await db
    .updateTable("agent_definitions")
    .set({ last_run_at: new Date().toISOString(), last_error: error })
    .where("id", "=", definition.id)
    .execute();
  return { runId, counts, more, error };
}

export type WebhookResult =
  | { status: 202; body: { status: "accepted"; item: string; decision: string; itemStatus: string } }
  | { status: 200; body: { status: "duplicate" } }
  | { status: 409; body: { status: "in_progress" } };

export class WebhookRefusal extends Error {
  constructor(
    readonly status: 400 | 401 | 404 | 413 | 503,
    readonly code: string,
    message: string
  ) {
    super(message);
  }
}

/** The largest webhook body taken. */
export const MAX_WEBHOOK_BYTES = 256 * 1024;

/**
 * One signed delivery. The signature is checked over the raw bytes before the body is parsed, and a
 * definition with no secret of sufficient length accepts nothing (503) rather than everything.
 */
export async function receiveWebhook(
  name: string,
  rawBody: string,
  headers: { signature: string | null; deliveryId: string | null },
  overrides: Partial<Pick<PipelineDeps, "complete">> = {}
): Promise<WebhookResult> {
  const row = await loadDefinition({ name });
  if (!row || row.source_kind !== "webhook" || !row.is_active) {
    throw new WebhookRefusal(404, "NOT_FOUND", "No such agent");
  }
  const secret = readSourceConfig<WebhookConfig>(row).secret;
  if (typeof secret !== "string" || secret.length < MIN_WEBHOOK_SECRET) {
    throw new WebhookRefusal(503, "WEBHOOK_NOT_CONFIGURED", "This agent has no usable secret");
  }
  if (Buffer.byteLength(rawBody) > MAX_WEBHOOK_BYTES) {
    throw new WebhookRefusal(413, "PAYLOAD_TOO_LARGE", "The body is too large");
  }
  if (!verifySignature(secret, rawBody, headers.signature)) {
    throw new WebhookRefusal(401, "INVALID_SIGNATURE", "The signature does not match the body");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    throw new WebhookRefusal(400, "INVALID_BODY", "The body is not JSON");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new WebhookRefusal(400, "INVALID_BODY", "The body must be a JSON object");
  }
  const body = parsed as Record<string, unknown>;
  const definition = toPipelineDefinition(row);
  const text = typeof body.text === "string" ? body.text : "";
  const payloadHash = sha256(rawBody);
  const item: SourceItem = {
    sourceRef: headers.deliveryId ? `delivery:${headers.deliveryId.slice(0, 200)}` : `body:${payloadHash}`,
    payloadHash,
    sender: null,
    subject: typeof body.subject === "string" ? body.subject.slice(0, 500) : null,
    text: definition.extraction === "model" ? text.slice(0, 20_000) : "",
    body: definition.extraction === "structured" ? body : null,
  };

  const counts = emptyCounts();
  const runId = await startRun(definition.id, "manual");
  let outcome: ItemOutcome;
  try {
    const { deps } = await collaboratorsFor(definition);
    if ("complete" in overrides) deps.complete = overrides.complete ?? null;
    outcome = await processItem(definition, item, runId, deps);
  } catch (failure) {
    await finishRun(runId, counts, failure instanceof Error ? failure.message : String(failure));
    throw failure;
  }
  tally(counts, outcome);
  await finishRun(runId, counts, null);
  if (outcome.kind === "duplicate") return { status: 200, body: { status: "duplicate" } };
  if (outcome.kind === "retry_later") return { status: 409, body: { status: "in_progress" } };
  return {
    status: 202,
    body: {
      status: "accepted",
      item: outcome.row.id,
      decision: outcome.row.decision,
      itemStatus: outcome.row.status,
    },
  };
}
