/**
 * A capability's input as JSON Schema 2020-12, for one caller.
 *
 * The wire shape matches what the generated application publishes from its Application
 * Dictionary (`templates/common/mcp-schema.ts`): a 2020-12 object schema with `title`,
 * `description` and per-property descriptions. One client can read both products.
 *
 * Two things differ per caller, and both are decided here:
 *   - a field whose allowed values depend on who is asking (`callerEnums`) is narrowed to this
 *     caller's values; with none, the field accepts nothing and says why;
 *   - which capabilities are described at all (the registry's `capabilitiesFor`).
 */

import { z } from "zod/v4";
import type { SessionUser } from "@/lib/auth/session";
import type { AnyCapability, CallerEnums, Effect } from "./types";

export const JSON_SCHEMA_DIALECT = "https://json-schema.org/draft/2020-12/schema";

export type JsonSchema = { [keyword: string]: unknown };

export interface CapabilityAnnotations {
  effect: Effect;
  /** MCP tool annotations, derived from `effect`. */
  readOnlyHint: boolean;
  destructiveHint: boolean;
  /** The caller must confirm before it runs. */
  confirm: boolean;
  /** It may run as a task rather than within the request. */
  longRunning: boolean;
  /** A change to a row the caller does not own is refused (an administrator may change any). */
  ownerOnly: boolean;
}

export interface CapabilityDescription {
  name: string;
  title: string;
  description: string;
  annotations: CapabilityAnnotations;
  inputSchema: JsonSchema;
  /** What a call returns, for capabilities whose result shape is data (`record.*`). */
  outputSchema?: JsonSchema;
}

function annotationsOf(capability: AnyCapability): CapabilityAnnotations {
  return {
    effect: capability.effect,
    readOnlyHint: capability.effect === "read",
    destructiveHint: capability.effect === "destructive",
    confirm: capability.confirm,
    longRunning: capability.longRunning,
    ownerOnly: capability.ownership === "owner-or-admin",
  };
}

/** The input schema as the caller sends it: defaults are optional, as `io: "input"` reads them. */
export function baseInputSchema(capability: AnyCapability): JsonSchema {
  return z.toJSONSchema(capability.input, {
    target: "draft-2020-12",
    io: "input",
    // `z.unknown()` (a stored editor configuration) is any JSON value: `{}`.
    unrepresentable: "any",
  }) as JsonSchema;
}

function propertySchema(schema: JsonSchema, path: string): JsonSchema | undefined {
  let node: JsonSchema | undefined = schema;
  for (const segment of path.split(".")) {
    const properties = node?.properties as Record<string, JsonSchema> | undefined;
    node = properties?.[segment];
    if (!node) return undefined;
  }
  return node;
}

/**
 * Narrow each listed field to the caller's values. A path the schema does not have is a
 * mistake in the capability's definition, not in the request, and is reported as one.
 */
export function narrowToCaller(
  schema: JsonSchema,
  enums: CallerEnums,
  capabilityName: string
): JsonSchema {
  for (const [path, values] of Object.entries(enums)) {
    const node = propertySchema(schema, path);
    if (!node) {
      throw new Error(`Capability ${capabilityName} narrows "${path}", which its input does not have`);
    }
    if (values.length > 0) {
      node.enum = [...values];
    } else {
      // Nothing is allowed: say so, rather than publish an `enum` the dialect says should not be empty.
      node.not = {};
      node.description = `${node.description ? `${node.description} ` : ""}None is available to you.`;
    }
  }
  return schema;
}

/** The values this caller may give each narrowed field; none when the capability narrows none. */
export async function callerEnumsFor(
  capability: AnyCapability,
  actor: SessionUser
): Promise<CallerEnums> {
  return capability.callerEnums ? capability.callerEnums(actor) : {};
}

/** Everything an agent needs to call the capability, for this caller. */
export async function describeCapability(
  capability: AnyCapability,
  actor: SessionUser
): Promise<CapabilityDescription> {
  const schema = narrowToCaller(
    baseInputSchema(capability),
    await callerEnumsFor(capability, actor),
    capability.name
  );
  const outputSchema = capability.outputSchema ? await capability.outputSchema() : undefined;
  return {
    name: capability.name,
    title: capability.title,
    description: capability.description,
    annotations: annotationsOf(capability),
    ...(outputSchema !== undefined && { outputSchema }),
    inputSchema: {
      ...schema,
      $schema: JSON_SCHEMA_DIALECT,
      title: capability.title,
      description: capability.description,
    },
  };
}
