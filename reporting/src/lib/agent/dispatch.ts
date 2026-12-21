/**
 * Call a capability: the one path every agent surface takes.
 *
 *   1. Find it, among those the caller's roles allow. An unknown name and a refused one get the
 *      same answer.
 *   2. Parse the input against its schema: unknown fields, wrong types and out-of-range values
 *      are refused with the path of each problem, never the value.
 *   3. Hold each caller-dependent field to this caller's values.
 *   4. A capability that asks for confirmation is not run until the call says it is confirmed;
 *      the answer says what would happen, so a person can be asked.
 *   5. Run its handler: a service, which asks the role and ownership questions again and any
 *      query-access question, and writes the audit row with the surface and the capability.
 *   6. Remove the capability's sensitive output fields before the result leaves.
 *
 * Refusals are thrown as the platform's errors (`appError`), so each surface answers them in
 * its own envelope: an HTTP status, a JSON-RPC error, a spoken sentence.
 */

import { appError } from "@/lib/errors/app-error";
import { callerEnumsFor } from "./json-schema";
import { resolveCapability } from "./registry";
import type { AnyCapability, CallerEnums, CapabilityContext } from "./types";

/** The most input problems reported at once; the rest are found on the next attempt. */
export const MAX_REPORTED_ISSUES = 20;

export interface DispatchOptions {
  /** The caller has confirmed this exact input: a person pressed Save, or answered yes. */
  confirmed?: boolean;
}

export type DispatchOutcome =
  | { status: "completed"; capability: string; result: unknown }
  | {
      status: "confirmation_required";
      capability: string;
      title: string;
      effect: AnyCapability["effect"];
      /** The input as it will run: parsed, with defaults filled in. */
      input: unknown;
    };

export interface InputIssue {
  path: string;
  message: string;
}

function notFound(name: string): never {
  throw appError("NOT_FOUND", { message: `No capability named "${name}" is available to you` });
}

function readPath(value: unknown, path: string): unknown {
  let node: unknown = value;
  for (const segment of path.split(".")) {
    if (node === null || typeof node !== "object") return undefined;
    node = (node as Record<string, unknown>)[segment];
  }
  return node;
}

/** The caller-dependent fields whose given value is not one this caller may choose. */
export function callerEnumIssues(input: unknown, enums: CallerEnums): InputIssue[] {
  const issues: InputIssue[] = [];
  for (const [path, allowed] of Object.entries(enums)) {
    const given = readPath(input, path);
    if (given === undefined || given === null) continue;
    if (typeof given !== "string" || !allowed.includes(given)) {
      issues.push({ path, message: "Not one of the values available to you" });
    }
  }
  return issues;
}

function removePath(value: unknown, segments: readonly string[]): void {
  if (value === null || typeof value !== "object") return;
  const [head, ...rest] = segments;
  if (head === undefined) return;
  const record = value as Record<string, unknown>;
  if (rest.length === 0) {
    delete record[head];
    return;
  }
  const next = record[head];
  if (Array.isArray(next)) {
    for (const element of next) removePath(element, rest);
  } else {
    removePath(next, rest);
  }
}

/**
 * The result with each sensitive path removed. `items.x` removes `x` from every element of the
 * `items` list. The handler's own object is not modified: a service may have returned a row it
 * also holds.
 */
export function redact(result: unknown, paths: readonly string[] | undefined): unknown {
  if (!paths || paths.length === 0 || result === null || typeof result !== "object") return result;
  const copy: unknown = structuredClone(result);
  for (const path of paths) removePath(copy, path.split("."));
  return copy;
}

export async function dispatch(
  name: string,
  rawInput: unknown,
  context: CapabilityContext,
  options: DispatchOptions = {}
): Promise<DispatchOutcome> {
  const capability = await resolveCapability(name, context.actor);
  if (!capability) notFound(name);

  const parsed = await capability.input.safeParseAsync(rawInput ?? {});
  if (!parsed.success) {
    const issues: InputIssue[] = parsed.error.issues.slice(0, MAX_REPORTED_ISSUES).map((issue) => ({
      path: issue.path.map(String).join("."),
      message: issue.message,
    }));
    throw appError("VALIDATION_ERROR", {
      message: `The input for ${name} is not valid`,
      details: { issues },
    });
  }

  const enumIssues = callerEnumIssues(parsed.data, await callerEnumsFor(capability, context.actor));
  if (enumIssues.length > 0) {
    throw appError("VALIDATION_ERROR", {
      message: `The input for ${name} is not valid`,
      details: { issues: enumIssues },
    });
  }

  if (capability.confirm && options.confirmed !== true) {
    return {
      status: "confirmation_required",
      capability: capability.name,
      title: capability.title,
      effect: capability.effect,
      input: parsed.data,
    };
  }

  const result = await capability.handler(parsed.data, context);
  return {
    status: "completed",
    capability: capability.name,
    result: redact(result, capability.sensitiveOutput),
  };
}
