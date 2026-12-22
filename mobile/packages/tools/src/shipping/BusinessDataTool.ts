import type { z } from "zod";
import {
  AppError,
  type BusinessCache, type DataRequest, type RemoteAgentStore, type Tool, type ToolContext,
  type ToolDescriptor, type ToolResult, type Provenance,
} from "@lap/agent-domain";
import { type Clock, systemClock, withTimeout } from "@lap/shared-kernel";

export interface BusinessDataToolSpec {
  id: string;
  name: string;
  description: string;
  service: string;
  /** What a person calls this source, shown on the answer's provenance chip ("Shipping system"). */
  sourceTitle?: string;
  operation: string;
  permissions: readonly string[];
  input: z.ZodTypeAny;
  /** Part II §41 — how old a cached answer may be before it must be refetched. */
  maxAgeMs: number;
  timeoutMs?: number;
  version?: string;
  /** Cache key for the arguments, e.g. `container:MSCU1234567`. */
  cacheKey: (args: Record<string, unknown>) => string;
  /**
   * F3 (ADR-0014): the answer depends on *who* asks — the upstream applies that person's own
   * access. The cache key then carries the session's subject, so one person's records never
   * answer another on a shared device; with no subject the tool does not cache at all.
   */
  perSubject?: boolean;
}

export interface BusinessDataToolDeps {
  remote: RemoteAgentStore;
  cache?: BusinessCache | undefined;
  clock?: Clock;
}

/** What a service says when it was reached and will not answer, as opposed to not being reached. */
const REFUSALS: ReadonlySet<string> = new Set(["not_found", "policy_denied"]);

/**
 * Playbook P-2 in code: a business-fact tool goes to the service gateway for LIVE data, is
 * bounded (I-9), attaches provenance (I-6), and — when the network is gone — answers from the
 * local cache while marking the result `degraded` so the runtime discloses it (Part II §128).
 */
export class BusinessDataTool implements Tool {
  private readonly clock: Clock;

  constructor(
    private readonly spec: BusinessDataToolSpec,
    private readonly deps: BusinessDataToolDeps,
  ) {
    this.clock = deps.clock ?? systemClock;
  }

  descriptor(): ToolDescriptor {
    return {
      id: this.spec.id,
      name: this.spec.name,
      description: this.spec.description,
      inputSchema: toJsonSchema(this.spec.input),
      permissions: this.spec.permissions,
      version: this.spec.version ?? "1",
      timeoutMs: this.spec.timeoutMs ?? 4000,
    };
  }

  async execute(input: unknown, ctx: ToolContext): Promise<ToolResult> {
    const parsed = this.spec.input.safeParse(input);
    if (!parsed.success) {
      // I-4: a malformed proposal is rejected at the boundary, never "best-effort" executed.
      throw AppError.of("validation", `invalid input for ${this.spec.id}: ${parsed.error.message}`);
    }
    const args = parsed.data as Record<string, unknown>;
    const key = this.keyFor(args, ctx);
    const cache = key === undefined ? undefined : this.deps.cache;
    const now = this.clock.now();

    const cached = key === undefined ? undefined : await cache?.get(ctx.tenantId, key);
    const cacheAgeMs = cached === undefined
      ? Number.POSITIVE_INFINITY
      : now.getTime() - Date.parse(cached.retrievedAt);

    // Part II §67: fresh enough locally? Then no network call at all.
    //
    // Strictly less-than, so a `max_age: 0s` contract (container status, Part II §41) is never
    // satisfied by a cache entry — not even one written microseconds ago.
    if (cached !== undefined && cacheAgeMs < this.spec.maxAgeMs && !cached.stale) {
      return this.result(cached.payload, {
        sourceType: this.spec.service,
        sourceId: cached.source,
        retrievedAt: cached.retrievedAt,
        freshness: "cached",
      });
    }

    if (ctx.offline) return this.offlineResult(cached, cacheAgeMs);

    const request: DataRequest = {
      tenantId: ctx.tenantId,
      agentId: ctx.agentId,
      service: this.spec.service,
      operation: this.spec.operation,
      arguments: args,
      maxAgeMs: this.spec.maxAgeMs,
    };

    try {
      const result = await withTimeout(
        () => this.deps.remote.fetchBusinessData(request),
        this.spec.timeoutMs ?? 4000,
        `service:${this.spec.service}.${this.spec.operation}`,
      );
      if (!result.ok) throw result.error;

      const live = result.value;
      if (key !== undefined) await cache?.put({
        tenantId: ctx.tenantId,
        key,
        entityType: this.spec.service,
        payload: live.data,
        source: live.source,
        retrievedAt: live.retrievedAt,
        ...(live.expiresAt === undefined
          ? { expiresAt: new Date(now.getTime() + this.spec.maxAgeMs).toISOString() }
          : { expiresAt: live.expiresAt }),
      });

      return this.result(live.data, {
        sourceType: this.spec.service,
        sourceId: live.source,
        retrievedAt: live.retrievedAt,
        freshness: "live",     // I-5: this is the highest-authority tier
      });
    } catch (e) {
      const error = AppError.from(e, "unavailable");
      // The service was reached and said no: the record is gone, or this person may no longer see it
      // (a role taken away, a switch turned off, ADR-0019). An answer kept from before is not a
      // fallback for that, and must not come back offline either.
      if (REFUSALS.has(error.kind)) {
        if (cached !== undefined && key !== undefined) await cache?.remove(ctx.tenantId, key);
        return this.failed(error, now);
      }
      // I-9's defined fallback: stale-but-labelled beats nothing, and beats guessing (I-6).
      if (cached !== undefined) return this.offlineResult(cached, cacheAgeMs, error);
      return this.failed(error, now);
    }
  }

  private failed(error: AppError, now: Date): ToolResult {
    return {
      ok: false,
      provenance: {
        sourceType: this.spec.service, retrievedAt: now.toISOString(),
        ...(this.spec.sourceTitle === undefined ? {} : { title: this.spec.sourceTitle }),
      },
      error: { kind: error.kind, message: error.message },
    };
  }

  /** Undefined means "do not cache this call" (a per-subject answer with no subject). */
  private keyFor(args: Record<string, unknown>, ctx: ToolContext): string | undefined {
    const key = this.spec.cacheKey(args);
    if (this.spec.perSubject !== true) return key;
    const subject = ctx.session.subjectId;
    // I-8: a key that does not name the person would let it answer someone else.
    return subject === undefined || subject === "" ? undefined : `${key}|subject:${subject}`;
  }

  private offlineResult(
    cached: Awaited<ReturnType<BusinessCache["get"]>>,
    cacheAgeMs: number,
    cause?: AppError,
  ): ToolResult {
    if (cached === undefined) {
      return {
        ok: false,
        degraded: true,
        provenance: {
          sourceType: this.spec.service,
          retrievedAt: this.clock.now().toISOString(),
          ...(this.spec.sourceTitle === undefined ? {} : { title: this.spec.sourceTitle }),
        },
        error: {
          kind: cause?.kind ?? "unavailable",
          // For a person: the cache's own key names an account and a table (ISSUE-006).
          message: `there is no connection to the ${(this.spec.sourceTitle ?? `${this.spec.service} service`).toLowerCase()}, ` +
            "and this has not been read on this device before",
        },
      };
    }
    return {
      ...this.result(cached.payload, {
        sourceType: this.spec.service,
        sourceId: cached.source,
        retrievedAt: cached.retrievedAt,
        freshness: cacheAgeMs > this.spec.maxAgeMs ? "stale" : "cached",
      }),
      degraded: true,
    };
  }

  private result(data: unknown, provenance: Provenance): ToolResult {
    return {
      ok: true, data,
      provenance: this.spec.sourceTitle === undefined
        ? provenance : { ...provenance, title: this.spec.sourceTitle },
    };
  }
}

/** Minimal JSON Schema projection for the model prompt. Zod stays the runtime validator. */
export function toJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  const def = schema._def as { typeName?: string; shape?: () => Record<string, z.ZodTypeAny> };
  if (def.typeName !== "ZodObject" || def.shape === undefined) return { type: "object" };

  const shape = def.shape();
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const [key, value] of Object.entries(shape)) {
    properties[key] = { type: zodTypeName(value), description: value.description };
    if (!value.isOptional()) required.push(key);
  }
  return { type: "object", properties, required };
}

function zodTypeName(schema: z.ZodTypeAny): string {
  const typeName = (schema._def as { typeName?: string }).typeName;
  switch (typeName) {
    case "ZodNumber": return "number";
    case "ZodBoolean": return "boolean";
    case "ZodArray": return "array";
    case "ZodObject": return "object";
    default: return "string";
  }
}
