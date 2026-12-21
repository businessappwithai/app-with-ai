/**
 * Checking what an agent or a voice wants to put into a form, before the form holds it.
 *
 * A form is the way a person calls a capability, so what may go into it is what the capability's
 * input allows, for this caller: the same schema `dispatch` parses and the same caller-dependent
 * values it holds a field to. This module asks that question of a *patch* (the fields somebody
 * wants to change) against the values already on the form, and answers with the fields that may
 * be set, the fields that may not and why, and what is still missing.
 *
 * Nothing here saves. The form's own Save is the only thing that does, and it runs `dispatch`'s
 * checks again through the service.
 *
 * Rules:
 *   - A key the capability's input does not have is refused (`NOT_A_FIELD`), which is also how a
 *     field removed from the published schema stays unsettable: the check is made against the
 *     schema an agent was shown, not against what the form happens to hold.
 *   - A refusal names the field and the rule, never the value, as `dispatch` does.
 *   - A field is accepted only when the merged form values raise no problem on that field; a
 *     problem on another field does not hold it back.
 */

import type { SessionUser } from "@/lib/auth/session";
import { callerEnumIssues } from "./dispatch";
import { baseInputSchema, callerEnumsFor } from "./json-schema";
import type { AnyCapability } from "./types";

export type FormValues = Record<string, unknown>;

export interface RejectedField {
  field: string;
  code: "NOT_A_FIELD" | "INVALID";
  message: string;
}

export interface PatchCheck {
  /** The fields that may be set, with their values as given. */
  accepted: FormValues;
  rejected: RejectedField[];
  /** Required fields the form would still lack after the accepted ones are set. */
  missing: string[];
}

/** A form fills a capability that creates or changes something and can be done at once. */
export function isFormCapability(capability: AnyCapability): boolean {
  // A `record.*` write takes its columns nested under `values`; no form is drawn for one.
  if (capability.name.startsWith("record.")) return false;
  return capability.effect === "write" && !capability.longRunning;
}

/**
 * The fields a form may be given: the capability's input, narrowed to the ones this form shows.
 * A form that identifies its record by `id` does not offer `id` for filling.
 */
export function fillableFields(capability: AnyCapability, offered?: readonly string[]): Set<string> {
  const properties = baseInputSchema(capability).properties as Record<string, unknown> | undefined;
  const names = Object.keys(properties ?? {});
  return new Set(offered ? names.filter((name) => offered.includes(name)) : names);
}

function isEmpty(value: unknown): boolean {
  return value === undefined || value === null || value === "";
}

export async function checkPatch(
  capability: AnyCapability,
  actor: SessionUser,
  current: FormValues,
  patch: FormValues,
  offered?: readonly string[]
): Promise<PatchCheck> {
  const known = fillableFields(capability, offered);
  // What the form holds beyond what it offers for filling (a record's `id`) still counts when the
  // merged values are validated: the capability needs it, the person is not asked for it.
  const held = fillableFields(capability);
  const rejected: RejectedField[] = [];
  const candidates: FormValues = {};

  for (const [field, value] of Object.entries(patch)) {
    if (known.has(field)) {
      candidates[field] = value;
    } else {
      rejected.push({
        field,
        code: "NOT_A_FIELD",
        message: "This form has no such field, or it is not one that can be filled in.",
      });
    }
  }

  const base: FormValues = {};
  for (const [field, value] of Object.entries(current)) {
    if (held.has(field) && !isEmpty(value)) base[field] = value;
  }
  const merged: FormValues = { ...base, ...candidates };

  const problems = new Map<string, string[]>();
  const note = (field: string, message: string) => {
    problems.set(field, [...(problems.get(field) ?? []), message]);
  };

  const parsed = capability.input.safeParse(merged);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const field = typeof issue.path[0] === "string" ? issue.path[0] : "";
      if (field) note(field, issue.message);
    }
  }
  for (const issue of callerEnumIssues(merged, await callerEnumsFor(capability, actor))) {
    note(issue.path.split(".")[0] ?? issue.path, issue.message);
  }

  const accepted: FormValues = {};
  for (const [field, value] of Object.entries(candidates)) {
    const found = problems.get(field);
    if (found) {
      rejected.push({ field, code: "INVALID", message: found.join("; ") });
    } else {
      accepted[field] = value;
    }
  }

  // What the form would still lack: a problem on a field nobody has given a value, which for a
  // required field is "expected …, received undefined".
  const missing = [...problems.keys()].filter(
    (field) => known.has(field) && !(field in candidates) && isEmpty(merged[field])
  );

  return { accepted, rejected, missing };
}
