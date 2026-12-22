/**
 * Ingestion agent definitions: what an administrator sets up, and what is never given back.
 *
 * A definition binds a source (a mailbox, or a webhook) to ONE capability, run as an agent
 * account, with the values the source may never supply fixed in advance. Its connection details
 * (a mailbox password, a webhook secret) are encrypted at rest and are not part of any answer:
 * what is returned says whether one is set.
 */

import { z } from "zod";
import type { SessionUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db/config";
import type { AgentExtraction, AgentSourceKind } from "@/lib/db/kysely-db";
import { appError } from "@/lib/errors/app-error";
import { isValidCron } from "@/lib/jobs/cron";
import { isPrivilegedRole } from "@/lib/auth/admin-role";
import { loadActor } from "@/lib/permissions/actor";
import { decrypt, encrypt, generateSecureToken } from "@/lib/security/encryption";
import { audit } from "@/lib/services/service-call";
import { baseInputSchema } from "../json-schema";
import { resolveCapability } from "../registry";
import { MIN_WEBHOOK_SECRET } from "./text";
import type { PipelineDefinition } from "./pipeline";

export interface ImapConfig {
  host: string;
  port: number;
  secure: boolean;
  username: string;
  password: string;
  mailbox: string;
}

export interface WebhookConfig {
  secret: string;
}

const imapSchema = z.object({
  host: z.string().trim().min(1).max(255),
  port: z.number().int().min(1).max(65535).default(993),
  secure: z.boolean().default(true),
  username: z.string().trim().min(1).max(255),
  password: z.string().min(1).max(512),
  mailbox: z.string().trim().min(1).max(255).default("INBOX"),
});

const webhookSchema = z.object({ secret: z.string().min(MIN_WEBHOOK_SECRET).max(256).optional() });

const nameSchema = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, "Letters, digits, '.', '_' and '-' only: it is part of the webhook URL");

export const definitionInputSchema = z
  .object({
    name: nameSchema,
    agentUserId: z.string().trim().min(1).max(255),
    targetCapability: z.string().trim().min(1).max(255),
    extraction: z.enum(["model", "structured"]).default("model"),
    fixedInput: z.record(z.unknown()).default({}),
    allowedSenders: z.array(z.string().trim().min(1).max(320)).max(200).default([]),
    autoThreshold: z.number().min(0).max(1).default(0.9),
    pollCron: z
      .string()
      .trim()
      .refine(isValidCron, "pollCron must be five cron fields (minute hour day month weekday), in UTC")
      .optional(),
    imap: imapSchema.optional(),
    webhook: webhookSchema.optional(),
  })
  .superRefine((value, context) => {
    if (!value.imap === !value.webhook) {
      context.addIssue({ code: "custom", message: "Give exactly one source: imap or webhook", path: ["imap"] });
    }
    if (value.imap && !value.pollCron) {
      context.addIssue({ code: "custom", message: "A mailbox source needs pollCron", path: ["pollCron"] });
    }
    if (value.imap && value.allowedSenders.length === 0) {
      context.addIssue({
        code: "custom",
        message: "A mailbox source needs at least one allowed sender: with none it hears no one",
        path: ["allowedSenders"],
      });
    }
    if (value.webhook && value.pollCron) {
      context.addIssue({ code: "custom", message: "A webhook source is not polled", path: ["pollCron"] });
    }
  });

export type DefinitionInput = z.infer<typeof definitionInputSchema>;

export interface DefinitionSummary {
  id: string;
  name: string;
  ownerId: string;
  agentUserId: string;
  sourceKind: AgentSourceKind;
  /** Where it listens, without anything secret. */
  source: Record<string, unknown>;
  extraction: AgentExtraction;
  targetCapability: string;
  fixedInput: Record<string, unknown>;
  allowedSenders: string[];
  autoThreshold: number;
  pollCron: string | null;
  isActive: boolean;
  lastRunAt: string | null;
  lastError: string | null;
  pending: number;
}

function parseObject(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function parseList(text: string): string[] {
  try {
    const value: unknown = JSON.parse(text);
    return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

type DefinitionRow = Awaited<ReturnType<typeof selectRow>>;

async function selectRow(where: { id?: string; name?: string }) {
  let query = getDb().selectFrom("agent_definitions").selectAll();
  if (where.id !== undefined) query = query.where("id", "=", where.id);
  if (where.name !== undefined) query = query.where("name", "=", where.name);
  return query.executeTakeFirst();
}

export function toPipelineDefinition(row: NonNullable<DefinitionRow>): PipelineDefinition {
  return {
    id: row.id,
    name: row.name,
    ownerId: row.owner_id,
    agentUserId: row.agent_user_id,
    sourceKind: row.source_kind,
    extraction: row.extraction,
    targetCapability: row.target_capability,
    fixedInput: parseObject(row.fixed_input),
    allowedSenders: parseList(row.allowed_senders),
    autoThreshold: Number(row.auto_threshold),
  };
}

export async function loadDefinition(where: { id?: string; name?: string }) {
  const row = await selectRow(where);
  return row ?? null;
}

/** The decrypted connection details. Server-side use only. */
export function readSourceConfig<T extends ImapConfig | WebhookConfig>(row: { source_config: string }): T {
  return JSON.parse(decrypt(row.source_config)) as T;
}

function summarize(row: NonNullable<DefinitionRow>, pending: number): DefinitionSummary {
  const config = parseObject(safeDecrypt(row.source_config));
  const source =
    row.source_kind === "imap"
      ? { host: config.host, port: config.port, secure: config.secure, username: config.username, mailbox: config.mailbox, hasPassword: typeof config.password === "string" }
      : { path: `/api/agent/hooks/${row.name}`, hasSecret: typeof config.secret === "string" };
  return {
    id: row.id,
    name: row.name,
    ownerId: row.owner_id,
    agentUserId: row.agent_user_id,
    sourceKind: row.source_kind,
    source,
    extraction: row.extraction,
    targetCapability: row.target_capability,
    fixedInput: parseObject(row.fixed_input),
    allowedSenders: parseList(row.allowed_senders),
    autoThreshold: Number(row.auto_threshold),
    pollCron: row.poll_cron,
    isActive: row.is_active,
    lastRunAt: row.last_run_at,
    lastError: row.last_error,
    pending,
  };
}

function safeDecrypt(text: string): string {
  try {
    return decrypt(text);
  } catch {
    return "{}";
  }
}

export async function listDefinitions(): Promise<DefinitionSummary[]> {
  const db = getDb();
  const rows = await db.selectFrom("agent_definitions").selectAll().orderBy("name").execute();
  const counts = await db
    .selectFrom("agent_run_items")
    .select(["definition_id"])
    .select((eb) => eb.fn.countAll<string>().as("n"))
    .where("status", "=", "pending_review")
    .groupBy("definition_id")
    .execute();
  const pending = new Map(counts.map((row) => [row.definition_id, Number(row.n)]));
  return rows.map((row) => summarize(row, pending.get(row.id) ?? 0));
}

export async function getDefinitionSummary(id: string): Promise<DefinitionSummary | null> {
  const row = await selectRow({ id });
  if (!row) return null;
  const pending = await getDb()
    .selectFrom("agent_run_items")
    .select((eb) => eb.fn.countAll<string>().as("n"))
    .where("definition_id", "=", id)
    .where("status", "=", "pending_review")
    .executeTakeFirst();
  return summarize(row, Number(pending?.n ?? 0));
}

/**
 * What this agent account may be told to do: the capability must exist for it, create or change
 * something, and not destroy it. Destructive work is never taken from a message.
 */
async function checkTarget(
  agent: SessionUser,
  targetCapability: string,
  fixedInput: Record<string, unknown>
): Promise<void> {
  const capability = await resolveCapability(targetCapability, agent);
  if (!capability) {
    throw appError("VALIDATION_ERROR", {
      message: `The agent account may not call "${targetCapability}", or there is no such capability`,
      details: { issues: [{ path: "targetCapability", message: "Not available to this agent account" }] },
    });
  }
  if (capability.effect !== "write") {
    throw appError("VALIDATION_ERROR", {
      message: "An ingestion agent can only call a capability that creates or changes something, never one that reads or deletes",
      details: { issues: [{ path: "targetCapability", message: `${capability.name} is ${capability.effect}` }] },
    });
  }
  const known = new Set(Object.keys((baseInputSchema(capability).properties ?? {}) as object));
  const unknown = Object.keys(fixedInput).filter((field) => !known.has(field));
  if (unknown.length > 0) {
    throw appError("VALIDATION_ERROR", {
      message: "fixedInput names fields the capability does not have",
      details: { issues: unknown.map((field) => ({ path: `fixedInput.${field}`, message: "Not a field of the capability" })) },
    });
  }
}

async function requireAgentAccount(agentUserId: string): Promise<SessionUser> {
  const user = await getDb().selectFrom("users").select(["id", "kind"]).where("id", "=", agentUserId).executeTakeFirst();
  if (!user || user.kind !== "agent") {
    throw appError("VALIDATION_ERROR", {
      message: "agentUserId is not an agent account",
      details: { issues: [{ path: "agentUserId", message: "Create an agent account first (Administration → Agents)" }] },
    });
  }
  const actor = await loadActor(agentUserId);
  if (!actor) {
    throw appError("VALIDATION_ERROR", {
      message: "The agent account is inactive",
      details: { issues: [{ path: "agentUserId", message: "Inactive" }] },
    });
  }
  if (isPrivilegedRole("", actor.permissions) || actor.roles.some((role) => isPrivilegedRole(role, []))) {
    throw appError("VALIDATION_ERROR", {
      message: "An agent account that holds an administrator role cannot run an ingestion agent",
      details: { issues: [{ path: "agentUserId", message: "Privileged" }] },
    });
  }
  return { ...actor, kind: "agent" };
}

export interface CreatedDefinition {
  summary: DefinitionSummary;
  /** A generated webhook secret, shown once. Null when the caller supplied it or the source is a mailbox. */
  webhookSecret: string | null;
}

export async function createDefinition(admin: SessionUser, input: DefinitionInput): Promise<CreatedDefinition> {
  const db = getDb();
  const agent = await requireAgentAccount(input.agentUserId);
  await checkTarget(agent, input.targetCapability, input.fixedInput);
  if (await selectRow({ name: input.name })) {
    throw appError("VALIDATION_ERROR", {
      message: `An agent named "${input.name}" already exists`,
      details: { issues: [{ path: "name", message: "Already used" }] },
    });
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  let webhookSecret: string | null = null;
  let config: ImapConfig | WebhookConfig;
  let kind: AgentSourceKind;
  if (input.imap) {
    kind = "imap";
    config = input.imap;
  } else {
    kind = "webhook";
    const supplied = input.webhook?.secret;
    webhookSecret = supplied ? null : generateSecureToken(MIN_WEBHOOK_SECRET);
    config = { secret: supplied ?? (webhookSecret as string) };
  }

  await db.transaction().execute(async (trx) => {
    let jobId: string | null = null;
    if (input.pollCron) {
      jobId = crypto.randomUUID();
      await trx
        .insertInto("job_definitions")
        .values({
          id: jobId,
          name: `agent:${input.name}`,
          job_type: "agent",
          target_id: id,
          schedule_cron: input.pollCron,
          parameters: "{}",
          notification_config: null,
          is_active: true,
          is_deleted: false,
          deleted_at: null,
          deleted_by: null,
          created_by: admin.id,
          created_at: now,
          updated_at: now,
        })
        .execute();
    }
    await trx
      .insertInto("agent_definitions")
      .values({
        id,
        name: input.name,
        owner_id: admin.id,
        agent_user_id: input.agentUserId,
        source_kind: kind,
        source_config: encrypt(JSON.stringify(config)),
        extraction: input.extraction,
        target_capability: input.targetCapability,
        fixed_input: JSON.stringify(input.fixedInput),
        allowed_senders: JSON.stringify(input.allowedSenders),
        auto_threshold: input.autoThreshold,
        poll_cron: input.pollCron ?? null,
        job_definition_id: jobId,
        is_active: true,
        mailbox_uid_validity: null,
        last_run_at: null,
        last_error: null,
        created_at: now,
        updated_at: now,
      })
      .execute();
  });

  await audit(
    { actor: admin },
    {
      action: "create",
      resourceType: "user",
      resourceId: id,
      details: { operation: "createIngestionAgent", name: input.name, source: kind, capability: input.targetCapability },
    }
  );
  const summary = await getDefinitionSummary(id);
  if (!summary) throw appError("INTERNAL_ERROR");
  return { summary, webhookSecret };
}

export const definitionPatchSchema = z.object({
  isActive: z.boolean().optional(),
  autoThreshold: z.number().min(0).max(1).optional(),
  allowedSenders: z.array(z.string().trim().min(1).max(320)).max(200).optional(),
  fixedInput: z.record(z.unknown()).optional(),
});

export async function updateDefinition(
  admin: SessionUser,
  id: string,
  patch: z.infer<typeof definitionPatchSchema>
): Promise<DefinitionSummary> {
  const row = await selectRow({ id });
  if (!row) throw appError("NOT_FOUND", { message: "Agent not found" });
  if (patch.fixedInput) {
    const agent = await requireAgentAccount(row.agent_user_id);
    await checkTarget(agent, row.target_capability, patch.fixedInput);
  }
  const now = new Date().toISOString();
  await getDb()
    .updateTable("agent_definitions")
    .set({
      ...(patch.isActive !== undefined && { is_active: patch.isActive }),
      ...(patch.autoThreshold !== undefined && { auto_threshold: patch.autoThreshold }),
      ...(patch.allowedSenders !== undefined && { allowed_senders: JSON.stringify(patch.allowedSenders) }),
      ...(patch.fixedInput !== undefined && { fixed_input: JSON.stringify(patch.fixedInput) }),
      updated_at: now,
    })
    .where("id", "=", id)
    .execute();
  if (patch.isActive !== undefined && row.job_definition_id) {
    await getDb()
      .updateTable("job_definitions")
      .set({ is_active: patch.isActive, updated_at: now })
      .where("id", "=", row.job_definition_id)
      .execute();
  }
  await audit(
    { actor: admin },
    { action: "update", resourceType: "user", resourceId: id, details: { operation: "updateIngestionAgent", fields: Object.keys(patch) } }
  );
  const summary = await getDefinitionSummary(id);
  if (!summary) throw appError("NOT_FOUND");
  return summary;
}

export async function deleteDefinition(admin: SessionUser, id: string): Promise<boolean> {
  const row = await selectRow({ id });
  if (!row) return false;
  await getDb().transaction().execute(async (trx) => {
    if (row.job_definition_id) {
      await trx.deleteFrom("job_definitions").where("id", "=", row.job_definition_id).execute();
    }
    await trx.deleteFrom("agent_definitions").where("id", "=", id).execute();
  });
  await audit(
    { actor: admin },
    { action: "delete", resourceType: "user", resourceId: id, details: { operation: "deleteIngestionAgent", name: row.name } }
  );
  return true;
}
