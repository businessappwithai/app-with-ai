/**
 * A capability: one operation on the platform, described once, for every agent surface.
 *
 * The MCP server (`tools/list`, `tools/call`), the JSON Schema endpoint, WebMCP on the
 * platform's own forms, the voice copilot and the ingestion agents all read the registry
 * (`registry.ts`) and call `dispatch` (`dispatch.ts`). None of them carries a second
 * description of what an operation takes or who may perform it.
 *
 * A capability's `handler` calls a service in `src/lib/services/` — the same function the REST
 * route calls — so an agent is refused exactly where a person using the screens would be.
 *
 * Input schemas are written with `zod/v4`, which this platform's zod 3.25 ships: it implements
 * Standard Schema (`~standard`) and converts to JSON Schema 2020-12 (`z.toJSONSchema`). The
 * existing request schemas in `src/lib/schemas/` are zod 3 and stay what the REST routes parse.
 */

import type { z } from "zod/v4";
import type { SessionUser } from "@/lib/auth/session";
import type { CallSurface } from "@/lib/services/service-call";
import type { ResourceType } from "@/types/database";

/**
 * What a call does to the platform. `read` changes nothing; `write` creates or changes;
 * `destructive` removes something that cannot be brought back. MCP clients are told this as
 * tool annotations (`readOnlyHint`, `destructiveHint`).
 */
export type Effect = "read" | "write" | "destructive";

export interface CapabilityContext {
  actor: SessionUser;
  surface: Exclude<CallSurface, "rest">;
  /** The person an agent account acts for, when it acts for one. */
  onBehalfOf?: string;
  /** The key the caller sent so that a retry of this write returns its result, not a second one. */
  idempotencyKey?: string;
}

/**
 * Values a field may take for this caller, keyed by the field's dotted path in the input
 * (`dataSourceId`, `parameters.format`). The published schema narrows the field to them and
 * `dispatch` refuses anything else, so an agent is never offered a choice it will be refused.
 */
export type CallerEnums = Readonly<Record<string, readonly string[]>>;

export interface Capability<I extends z.ZodType = z.ZodType, O = unknown> {
  /** Dotted, stable, and the MCP tool name: `report.create`. */
  name: string;
  /** A short label for a person: "Create a report". */
  title: string;
  /** What it does and when to use it, written for the model that chooses between tools. */
  description: string;
  input: I;
  /**
   * The role grant the caller must hold: `resource` and any one of `actions`. A caller without
   * it is not shown the capability at all, and calling it by name is answered as if it did not
   * exist.
   */
  permission: { resource: ResourceType; actions: readonly string[] };
  /**
   * Other grants that admit the caller as well, for a capability spanning several kinds of thing
   * (`catalog.search` reaches reports, charts, dashboards and queries, and is offered to a role
   * that may view any one of them). The handler still asks per kind.
   */
  alsoPermittedBy?: ReadonlyArray<{ resource: ResourceType; actions: readonly string[] }>;
  /** The service additionally refuses a change to a row that is not the caller's own. */
  ownership?: "owner-or-admin";
  /**
   * Dotted paths in the handler's result that are removed before it reaches an agent. An
   * `items.` prefix applies to every element of a list (`items.notification_config`).
   */
  sensitiveOutput?: readonly string[];
  effect: Effect;
  /** The caller must confirm before it runs: a person presses Save, an MCP client answers. */
  confirm: boolean;
  /** It may take longer than a request should wait; the MCP surface runs it as a task. */
  longRunning: boolean;
  /**
   * The JSON Schema of what the capability returns, when that depends on data rather than code:
   * a `record.*` capability returns rows of an entity whose columns the ingest learned.
   */
  outputSchema?: () => Promise<Record<string, unknown>>;
  /** This caller's allowed values for fields whose choices depend on who is asking. */
  callerEnums?: (actor: SessionUser) => Promise<CallerEnums>;
  handler: (input: z.output<I>, context: CapabilityContext) => Promise<O>;
}

/**
 * A capability as a list holds it: the input and output types are erased, because a registry
 * holds capabilities of every shape. `defineCapability` is where each one is type-checked.
 */
export type AnyCapability = Capability<z.ZodType, unknown>;

/** Type-check one capability's handler against its own input schema, then erase the types. */
export function defineCapability<I extends z.ZodType, O>(
  capability: Capability<I, O>
): AnyCapability {
  return capability as unknown as AnyCapability;
}
