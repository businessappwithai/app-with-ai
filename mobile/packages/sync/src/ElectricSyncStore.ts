import {
  AppError, isUuid, protectedColumnAad,
  type FieldCipher, type LocalAgentStore, type NetworkMonitor, type SyncQueue, type SyncShape,
  type SyncStatus, type SyncStore, type SyncSubscription,
} from "@lap/agent-domain";
import { type AppConfig, type Logger, withRetry, withTimeout } from "@lap/shared-kernel";
import type { ShapeMessage, ShapeTransport } from "./transport.js";

/**
 * Primary key columns per synced table, used to build the local upsert. Adding a shape without
 * adding its key here fails loudly rather than silently duplicating rows (Playbook P-3).
 */
const PRIMARY_KEYS: Record<string, readonly string[]> = {
  agent: ["id"],
  agent_type: ["id"],
  agent_memory: ["id"],
  conversation: ["id"],
  conversation_turn: ["id"],
  document_chunk: ["id"],
  local_business_cache: ["tenant_id", "key"],
};

/** Columns the device must never accept from a shape, even if the server sends them. */
const IGNORED_COLUMNS = new Set(["_electric_lsn"]);

/** Postgres types that must be bound as JSON text rather than as a raw value. */
const JSON_TYPES = new Set(["json", "jsonb"]);

export interface SyncPusher {
  /** Push one queued device write to the server. Rejects on failure (I-2). */
  push(item: { entity: string; entityId: string; operation: string;
    payload: Record<string, unknown>; tenantId: string }): Promise<void>;
}

export interface ElectricSyncOptions {
  transport: ShapeTransport;
  local: LocalAgentStore;
  queue: SyncQueue;
  network: NetworkMonitor;
  pusher?: SyncPusher | undefined;
  /** ADR-0012: seals sensitive columns of incoming rows before they reach the device database. */
  cipher?: FieldCipher | undefined;
  /** Overrides cfg.syncPollMs; mainly a test seam. */
  pollMs?: number | undefined;
}

interface ShapeRuntime {
  id: string;
  shape: SyncShape;
  handle?: string | undefined;
  offset: string;
  rows: number;
  stopped: boolean;
  loop?: Promise<void> | undefined;
  /** Cuts the poll interval short so shutdown is immediate, not up to `syncPollMs` away. */
  wake?: (() => void) | undefined;
}

/**
 * §III.10 — the ONLY package that talks to Electric (I-1). Incoming rows are written through
 * `LocalAgentStore`, never through a PGlite handle.
 */
export class ElectricSyncStore implements SyncStore {
  private readonly shapes = new Map<string, ShapeRuntime>();
  private readonly jsonColumns = new Map<string, Set<string>>();
  private lastSyncedAt: string | undefined;

  constructor(
    private readonly cfg: AppConfig,
    private readonly log: Logger,
    private readonly opts: ElectricSyncOptions,
  ) {}

  async subscribe(shape: SyncShape): Promise<SyncSubscription> {
    if (!isUuid(shape.tenantId)) {
      throw AppError.of("unauthorized", "sync shapes must be tenant-scoped", { invariant: "I-7" });
    }
    const key = shapeKey(shape);
    const existing = this.shapes.get(key);
    if (existing !== undefined && !existing.stopped) {
      return this.toSubscription(existing);
    }

    const persisted = await this.loadShapeState(shape);
    const runtime: ShapeRuntime = {
      id: `shape:${key}`,
      shape,
      handle: persisted?.handle,
      offset: persisted?.offset ?? "-1",
      rows: persisted?.rows ?? 0,
      stopped: false,
    };
    this.shapes.set(key, runtime);

    // Prime synchronously so the caller can rely on an initial batch having landed, then keep
    // streaming in the background.
    await this.pump(runtime, false);
    runtime.loop = this.runLoop(runtime);
    return this.toSubscription(runtime);
  }

  async unsubscribe(subscriptionId: string): Promise<void> {
    for (const runtime of this.shapes.values()) {
      if (runtime.id !== subscriptionId) continue;
      runtime.stopped = true;
      runtime.wake?.();
      await runtime.loop?.catch(() => undefined);
      this.shapes.delete(shapeKey(runtime.shape));
    }
  }

  async getStatus(): Promise<SyncStatus> {
    const shapes: Record<string, { rows: number; lastOffset?: string | undefined }> = {};
    for (const [name, r] of this.shapes) shapes[name] = { rows: r.rows, lastOffset: r.offset };
    return {
      online: this.opts.network.isOnline(),
      pending: await this.opts.queue.size(),
      lastSyncedAt: this.lastSyncedAt,
      shapes,
    };
  }

  /** Part II §125 — drain the outbox to the server. Safe to call when offline: it no-ops. */
  async flushPendingChanges(): Promise<void> {
    const pusher = this.opts.pusher;
    if (pusher === undefined || !this.opts.network.isOnline()) return;

    for (const item of await this.opts.queue.pending(50)) {
      try {
        await withRetry(
          () => withTimeout(
            () => pusher.push({
              entity: item.entity, entityId: item.entityId, operation: item.operation,
              payload: item.payload, tenantId: item.tenantId,
            }),
            this.cfg.agentApiTimeoutMs,
            `sync.push:${item.entity}`,
          ),
          { attempts: 3, baseDelayMs: 200 },
          `sync.push:${item.entity}`,
        );
        await this.opts.queue.markSent(item.id);
      } catch (e) {
        const error = AppError.from(e, "unavailable");
        await this.opts.queue.markFailed(item.id, error.message);
        this.log.warn("sync push failed", { entity: item.entity, error: error.message });
        // Preserve ordering: stop at the first failure rather than reordering device writes.
        break;
      }
    }
  }

  /** Stop every shape loop. Called by the composition root on dispose. */
  async stop(): Promise<void> {
    for (const runtime of this.shapes.values()) {
      runtime.stopped = true;
      runtime.wake?.();
    }
    await Promise.all([...this.shapes.values()].map((r) => r.loop?.catch(() => undefined)));
    this.shapes.clear();
  }

  private toSubscription(runtime: ShapeRuntime): SyncSubscription {
    return {
      id: runtime.id,
      shape: runtime.shape.name,
      cancel: async () => { await this.unsubscribe(runtime.id); },
    };
  }

  private async runLoop(runtime: ShapeRuntime): Promise<void> {
    const pollMs = this.opts.pollMs ?? this.cfg.syncPollMs;
    while (!runtime.stopped) {
      try {
        if (this.opts.network.isOnline()) await this.pump(runtime, true);
      } catch (e) {
        // I-13: a sync failure degrades to offline; it never takes the app down.
        this.log.warn("shape pump failed", {
          shape: runtime.shape.name, error: AppError.from(e).message,
        });
      }
      // Re-check before sleeping: a stop that arrives while `pump` is in flight would otherwise
      // find no timer to cancel and the loop would sleep out the full interval anyway.
      if (runtime.stopped) break;

      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, pollMs);
        runtime.wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      runtime.wake = undefined;
    }
  }

  private async pump(runtime: ShapeRuntime, live: boolean): Promise<void> {
    const res = await this.opts.transport.fetchShape({
      name: runtime.shape.name,
      tenantId: runtime.shape.tenantId,
      ...(runtime.shape.agentId === undefined ? {} : { agentId: runtime.shape.agentId }),
      table: runtime.shape.table,
      where: runtime.shape.where,
      offset: runtime.offset,
      handle: runtime.handle,
      live,
    });

    if (res.mustRefetch) {
      // Part II §124: the server is authoritative — drop the local copy and re-prime (I-2).
      this.log.info("shape refetch requested", { shape: runtime.shape.name });
      // An agent-scoped shape only owns its own agent's rows: a refetch of one agent must not wipe
      // what its siblings have already synced (I-8).
      await this.opts.local.execute(
        runtime.shape.agentId === undefined
          ? `DELETE FROM ${quoteIdent(runtime.shape.table)} WHERE tenant_id = $1`
          : `DELETE FROM ${quoteIdent(runtime.shape.table)} WHERE tenant_id = $1 AND agent_id = $2`,
        runtime.shape.agentId === undefined
          ? [runtime.shape.tenantId]
          : [runtime.shape.tenantId, runtime.shape.agentId],
      );
      runtime.offset = "-1";
      runtime.handle = undefined;
      runtime.rows = 0;
      await this.saveShapeState(runtime);
      return;
    }

    if (res.messages.length > 0) {
      await this.opts.local.transaction(async () => {
        for (const message of res.messages) await this.applyMessage(runtime, message);
      });
      runtime.rows += res.messages.length;
    }

    runtime.offset = res.offset;
    runtime.handle = res.handle === "" ? runtime.handle : res.handle;
    if (res.upToDate || res.messages.length > 0) this.lastSyncedAt = new Date().toISOString();
    await this.saveShapeState(runtime);
  }

  private async applyMessage(runtime: ShapeRuntime, message: ShapeMessage): Promise<void> {
    const table = runtime.shape.table;
    const keys = PRIMARY_KEYS[table];
    if (keys === undefined) {
      throw AppError.of("internal", `no primary key registered for synced table ${table}`, {
        invariant: "I-2",
      });
    }

    // I-7 (defense in depth): a row for another tenant is dropped even if the server sent it.
    const rowTenant = message.value["tenant_id"];
    if (typeof rowTenant === "string" && rowTenant !== runtime.shape.tenantId) {
      this.log.warn("dropped cross-tenant row", { table, shape: runtime.shape.name });
      return;
    }

    const columns = Object.keys(message.value).filter((c) => !IGNORED_COLUMNS.has(c));
    if (columns.length === 0) return;

    // A `jsonb` column has to be bound as JSON *text*: the server sends `"ABC Logistics"` as the
    // string `ABC Logistics`, and binding that straight into jsonb fails with "invalid input
    // syntax for type json". The local schema is the authority on which columns those are.
    const jsonColumns = await this.jsonColumnsFor(table);

    if (message.operation === "delete") {
      const predicates = keys.map((k, i) => `${quoteIdent(k)} = $${i + 1}`);
      await this.opts.local.execute(
        `DELETE FROM ${quoteIdent(table)} WHERE ${predicates.join(" AND ")}`,
        keys.map((k) => message.value[k]),
      );
      return;
    }

    const placeholders = columns.map(
      (c, i) => (jsonColumns.has(c) ? `$${i + 1}::jsonb` : `$${i + 1}`),
    );
    const updates = columns
      .filter((c) => !keys.includes(c))
      .map((c) => `${quoteIdent(c)} = EXCLUDED.${quoteIdent(c)}`);
    const conflict = updates.length === 0
      ? "DO NOTHING"
      : `DO UPDATE SET ${updates.join(", ")}`;

    await this.opts.local.execute(
      `INSERT INTO ${quoteIdent(table)} (${columns.map(quoteIdent).join(", ")})
       VALUES (${placeholders.join(", ")})
       ON CONFLICT (${keys.map(quoteIdent).join(", ")}) ${conflict}`,
      await Promise.all(columns.map((c) => this.bindValue(table, c, message.value, jsonColumns.has(c)))),
    );
  }

  /** The value to bind for a column; sensitive ones are sealed when the device has a key (ADR-0012). */
  private async bindValue(
    table: string, column: string, row: Record<string, unknown>, isJson: boolean,
  ): Promise<unknown> {
    const encoded = encodeValue(row[column], isJson);
    const cipher = this.opts.cipher;
    const aad = protectedColumnAad(table, column, row);
    if (cipher === undefined || aad === undefined || encoded === null || encoded === undefined) {
      return encoded;
    }
    // A jsonb column holds the envelope as a JSON string; a text column would hold it bare.
    const sealed = await cipher.seal(String(encoded), aad);
    return isJson ? JSON.stringify(sealed) : sealed;
  }

  /** Column types are read once per table from the device's own schema and cached. */
  private async jsonColumnsFor(table: string): Promise<Set<string>> {
    const cached = this.jsonColumns.get(table);
    if (cached !== undefined) return cached;

    const rows = await this.opts.local.query<{ column_name: string; data_type: string }>(
      `SELECT column_name, data_type FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = $1`,
      [table],
    );
    const columns = new Set(
      rows.filter((r) => JSON_TYPES.has(r.data_type)).map((r) => r.column_name),
    );
    this.jsonColumns.set(table, columns);
    return columns;
  }

  private async loadShapeState(
    shape: SyncShape,
  ): Promise<{ handle?: string | undefined; offset: string; rows: number } | undefined> {
    const rows = await this.opts.local.query<{
      handle: string | null; offset_token: string | null; rows_seen: number;
    }>("SELECT handle, offset_token, rows_seen FROM sync_state WHERE shape = $1 AND tenant_id = $2",
      [shapeKey(shape), shape.tenantId]);
    const r = rows[0];
    return r === undefined ? undefined : {
      handle: r.handle ?? undefined,
      offset: r.offset_token ?? "-1",
      rows: r.rows_seen,
    };
  }

  private async saveShapeState(runtime: ShapeRuntime): Promise<void> {
    await this.opts.local.execute(
      `INSERT INTO sync_state (shape, tenant_id, offset_token, handle, rows_seen, updated_at)
       VALUES ($1,$2,$3,$4,$5,now())
       ON CONFLICT (shape) DO UPDATE SET offset_token = EXCLUDED.offset_token,
                                         handle = EXCLUDED.handle,
                                         rows_seen = EXCLUDED.rows_seen,
                                         updated_at = EXCLUDED.updated_at`,
      [shapeKey(runtime.shape), runtime.shape.tenantId, runtime.offset, runtime.handle ?? null,
        runtime.rows],
    );
  }
}

/**
 * One subscription per (shape, agent). Keyed on both, so two agents' `agent_memory` shapes keep
 * separate offsets, handles and resume state; a tenant-scoped shape keeps its plain name, so state
 * persisted before agent scoping still resumes.
 */
export function shapeKey(shape: SyncShape): string {
  return shape.agentId === undefined ? shape.name : `${shape.name}:${shape.agentId}`;
}

/** Serializes a shape value for binding: JSON columns take text, everything else passes through. */
function encodeValue(value: unknown, isJson: boolean): unknown {
  if (!isJson) return value;
  if (value === null || value === undefined) return null;
  return typeof value === "string" && isJsonText(value) ? value : JSON.stringify(value);
}

/** A jsonb column may already arrive as JSON text (some servers stringify it); do not double-encode. */
function isJsonText(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed === "") return false;
  if (!/^[[{"]|^-?\d|^true$|^false$|^null$/.test(trimmed)) return false;
  try {
    JSON.parse(trimmed);
    return true;
  } catch {
    return false;
  }
}

/** Table and column names come from the shape catalogue, never from user input; quoting them
 *  keeps the generated DDL-free SQL unambiguous and rejects anything unexpected (§0.7). */
function quoteIdent(name: string): string {
  if (!/^[a-z_][a-z0-9_]*$/i.test(name)) {
    throw AppError.of("validation", `unsafe identifier from sync payload: ${name}`);
  }
  return `"${name}"`;
}
