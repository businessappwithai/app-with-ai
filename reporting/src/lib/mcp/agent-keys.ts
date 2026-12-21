/**
 * Agent accounts and their bearer keys.
 *
 * An agent account is a `users` row with `kind = 'agent'`: it has roles like anyone, but no
 * password (so it cannot sign in on the screens) and a key, sent as `Authorization: Bearer`,
 * that stands for it on `/api/mcp`. The same identity tables serve people and agents, so the
 * audit log, `resource_permissions` and `ds_user_roles` need nothing new.
 *
 * What an agent is not allowed to be:
 *   - **An administrator.** `isAdminUser` refuses `kind: "agent"`, and an account whose roles
 *     carry a wildcard or an administrator role name is refused at sign-in and at creation. An
 *     agent that reads email and drafts reports should not hold the keys to the installation.
 *
 * A key is 256 random bits, so only its SHA-256 is stored: it cannot be read back, and a fast
 * hash is enough because there is nothing to guess. It is shown once, when it is issued.
 */

import { roleKey } from "@/lib/chat/statement";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { loadRolesAndPermissions, type SessionUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db/config";
import { appError } from "@/lib/errors/app-error";

export const KEY_PREFIX = "ersk_";
/** How much of a key is kept in the clear, to tell keys apart on a screen. */
const SHOWN_LENGTH = KEY_PREFIX.length + 8;
/** `last_used_at` is written at most this often per key. */
const LAST_USED_GRANULARITY_MS = 60_000;

const KEY_SHAPE = /^ersk_[A-Za-z0-9_-]{8,}$/;

export function hashKey(key: string): string {
  return createHash("sha256").update(key).digest("hex");
}

export function generateKey(): { key: string; prefix: string; hash: string } {
  const key = `${KEY_PREFIX}${randomBytes(33).toString("base64url")}`;
  return { key, prefix: key.slice(0, SHOWN_LENGTH), hash: hashKey(key) };
}

/** The key in an `Authorization: Bearer <key>` header, or null when there is not one. */
export function bearerKey(header: string | null | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  const token = match?.[1];
  return token !== undefined && KEY_SHAPE.test(token) ? token : null;
}

/** Whether a role would make its holder an administrator. */
export function isPrivilegedRole(name: string, permissions: readonly string[]): boolean {
  return (
    name.toLowerCase().includes("admin") ||
    permissions.includes("*:*") ||
    permissions.includes("admin:*")
  );
}

function rolePermissions(json: string): string[] {
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((p): p is string => typeof p === "string") : [];
  } catch {
    return [];
  }
}

export type KeyRefusal = "unknown" | "revoked" | "expired" | "inactive" | "not_agent" | "privileged";

export type KeyResult = { ok: true; user: SessionUser; keyId: string } | { ok: false; reason: KeyRefusal };

/**
 * The agent a key stands for, with the roles and permissions it holds now. Roles are read on
 * every call, as for a person, so taking one away takes effect on the next request.
 */
export async function authenticateKey(key: string, now: number = Date.now()): Promise<KeyResult> {
  const db = getDb();
  const row = await db
    .selectFrom("agent_keys")
    .innerJoin("users", "users.id", "agent_keys.user_id")
    .select([
      "agent_keys.id as key_id",
      "agent_keys.revoked_at",
      "agent_keys.expires_at",
      "agent_keys.last_used_at",
      "users.id as user_id",
      "users.email",
      "users.display_name",
      "users.is_active",
      "users.kind",
    ])
    .where("agent_keys.key_hash", "=", hashKey(key))
    .executeTakeFirst();

  if (!row) return { ok: false, reason: "unknown" };
  if (row.revoked_at) return { ok: false, reason: "revoked" };
  if (row.expires_at && Date.parse(row.expires_at) <= now) return { ok: false, reason: "expired" };
  if (row.is_active === false) return { ok: false, reason: "inactive" };
  if (row.kind !== "agent") return { ok: false, reason: "not_agent" };

  const { roles, permissions } = await loadRolesAndPermissions(row.user_id);
  if (isPrivilegedRole("", permissions) || roles.some((role) => isPrivilegedRole(role, []))) {
    return { ok: false, reason: "privileged" };
  }

  const lastUsed = row.last_used_at ? Date.parse(row.last_used_at) : 0;
  if (now - lastUsed >= LAST_USED_GRANULARITY_MS) {
    await db
      .updateTable("agent_keys")
      .set({ last_used_at: new Date(now).toISOString() })
      .where("id", "=", row.key_id)
      .execute();
  }

  return {
    ok: true,
    keyId: row.key_id,
    user: {
      id: row.user_id,
      email: row.email,
      name: row.display_name,
      roles,
      permissions,
      kind: "agent",
    },
  };
}

export interface AgentKeyRow {
  id: string;
  userId: string;
  agent: string;
  name: string;
  prefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  expiresAt: string | null;
  revokedAt: string | null;
}

export async function listKeys(): Promise<AgentKeyRow[]> {
  const rows = await getDb()
    .selectFrom("agent_keys")
    .innerJoin("users", "users.id", "agent_keys.user_id")
    .select([
      "agent_keys.id",
      "agent_keys.user_id",
      "users.display_name as agent",
      "agent_keys.name",
      "agent_keys.prefix",
      "agent_keys.created_at",
      "agent_keys.last_used_at",
      "agent_keys.expires_at",
      "agent_keys.revoked_at",
    ])
    .orderBy("agent_keys.created_at", "desc")
    .execute();
  return rows.map((row) => ({
    id: row.id,
    userId: row.user_id,
    agent: row.agent,
    name: row.name,
    prefix: row.prefix,
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
  }));
}

export interface CreateAgentInput {
  name: string;
  roleIds: string[];
  keyName: string;
  expiresAt?: string | undefined;
  createdBy: string;
}

/**
 * Create an agent account with the given roles, and its first key. Refuses a role that would
 * make the agent an administrator, and a role that does not exist.
 */
export async function createAgentAccount(
  input: CreateAgentInput
): Promise<{ userId: string; key: string; keyId: string; prefix: string }> {
  const db = getDb();
  const roles =
    input.roleIds.length === 0
      ? []
      : await db.selectFrom("roles").selectAll().where("id", "in", input.roleIds).execute();
  if (roles.length !== new Set(input.roleIds).size) {
    throw appError("VALIDATION_ERROR", { message: "One of the roles does not exist" });
  }
  const privileged = roles.find((role) => isPrivilegedRole(role.name, rolePermissions(role.permissions)));
  if (privileged) {
    throw appError("FORBIDDEN", {
      message: `An agent account cannot hold the role "${privileged.name}": it would make the agent an administrator`,
    });
  }

  const userId = randomUUID();
  const now = new Date().toISOString();
  await db.transaction().execute(async (trx) => {
    await trx
      .insertInto("users")
      .values({
        id: userId,
        email: `agent-${userId}@agents.invalid`,
        password_hash: null,
        display_name: input.name,
        avatar_url: null,
        is_active: true,
        kind: "agent",
        created_at: now,
        updated_at: now,
      })
      .execute();
    for (const role of roles) {
      await trx
        .insertInto("user_roles")
        .values({ user_id: userId, role_id: role.id, assigned_at: now })
        .execute();
    }

    // The per-data-source roles carry the table permissions, and they are matched to the
    // platform roles by name exactly as a delegated sign-in matches them (`roleKey`).
    const wanted = new Set(roles.map((role) => roleKey(role.name)));
    const dsRoles = await trx.selectFrom("ds_roles").select(["id", "data_source_id", "name"]).execute();
    const matched = dsRoles.filter((role) => wanted.has(roleKey(role.name)));
    if (matched.length > 0) {
      await trx
        .insertInto("ds_user_roles")
        .values(
          matched.map((role) => ({
            data_source_id: role.data_source_id,
            user_id: userId,
            ds_role_id: role.id,
            assigned_at: now,
          }))
        )
        .execute();
    }
  });
  const issued = await issueKey(userId, input.keyName, input.createdBy, input.expiresAt);
  return { userId, ...issued };
}

/** Issue another key for an existing agent account. The key is returned once and never again. */
export async function issueKey(
  userId: string,
  name: string,
  createdBy: string,
  expiresAt?: string
): Promise<{ key: string; keyId: string; prefix: string }> {
  const db = getDb();
  const agent = await db
    .selectFrom("users")
    .select(["kind"])
    .where("id", "=", userId)
    .executeTakeFirst();
  if (!agent || agent.kind !== "agent") {
    throw appError("NOT_FOUND", { message: "No agent account with that id" });
  }
  const { key, prefix, hash } = generateKey();
  const keyId = randomUUID();
  await db
    .insertInto("agent_keys")
    .values({
      id: keyId,
      user_id: userId,
      name,
      prefix,
      key_hash: hash,
      created_by: createdBy,
      created_at: new Date().toISOString(),
      last_used_at: null,
      expires_at: expiresAt ?? null,
      revoked_at: null,
    })
    .execute();
  return { key, keyId, prefix };
}

/** Revoke a key. Revoking one already revoked is not an error and keeps the first time. */
export async function revokeKey(keyId: string): Promise<boolean> {
  const db = getDb();
  const row = await db
    .selectFrom("agent_keys")
    .select(["id", "revoked_at"])
    .where("id", "=", keyId)
    .executeTakeFirst();
  if (!row) return false;
  if (!row.revoked_at) {
    await db
      .updateTable("agent_keys")
      .set({ revoked_at: new Date().toISOString() })
      .where("id", "=", keyId)
      .execute();
  }
  return true;
}
