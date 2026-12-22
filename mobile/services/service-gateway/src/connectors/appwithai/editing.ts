import { AppError } from "@lap/agent-domain";
import {
  SAFE_ID, SAFE_NAME, SYSTEM_COLUMNS, type FieldInfo, type LifecycleInfo, type ReferenceLabels,
} from "./dictionary.js";

/**
 * ADR-0017, ADR-0018 — which of a record's fields a person may fill in from the phone, and how.
 *
 * The phone offers a field only when the application would let the person's own form change it:
 * displayed, updateable, not read-only, not computed, not the lifecycle status (a record moves only
 * by its buttons) nor a time its moves stamp (`<state>_at`), not a key, an encrypted or a masked value (editing one would show it unmasked).
 * A reference is chosen from the records it may point at, by their display value, read as the
 * person. A **new** record also takes what is fixed once it is saved (`updatable: false`), and a
 * masked or encrypted value, which nobody has yet to be shown.
 * Everything the application judges beyond that — field logic, rules, the lock on a final record —
 * it judges when the change is saved, and its refusal is passed on.
 */

export type EditKind = "text" | "long-text" | "number" | "date" | "datetime" | "yesno" | "choice" | "reference";
export type FormMode = "edit" | "new";

export interface EditableField {
  label: string;
  kind: EditKind;
  value: string | boolean | null;
  required?: true;
  help?: string;
  options?: { value: string; label: string }[];
  /** A reference's chosen record, by its display value; `value` is its id. */
  shown?: string;
  /** Typed as a password is: the application stores it encrypted. */
  secret?: true;
}

/** The Application Dictionary's reference types (`sys_reference`), by what a person types. */
const NUMBER_REFS = new Set([11, 12, 22, 29, 37]);
const LONG_TEXT_REFS = new Set([14, 34, 36]);
const DATE = 15;
const DATETIME = 16;
const YES_NO = 20;
/** A default the application fills in itself: a context variable (`@#Date@`) or a database function. */
const APPLICATION_DEFAULT = /^@|\(.*\)$|^(now|current_(date|timestamp))$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?$/;
/** The longest text a phone form sends for one field; the application holds its own limit. */
const MAX_TEXT = 4_000;
/** At most this many fields changed in one save. */
export const MAX_CHANGES = 60;

/**
 * The columns the record's moves stamp: `<state>_at` for every state of its lifecycle. The
 * application writes one when an action button moves the record there (TransitionService), so it is
 * the record's history, not something a person types — editing it from the phone would rewrite when
 * the record was admitted or approved.
 */
export function moveStamps(fields: readonly FieldInfo[], lifecycle: LifecycleInfo): ReadonlySet<string> {
  const state = fields.find((f) => f.is_state_field === true);
  const states = [...lifecycle.states, ...(state?.options ?? []).map((o) => o.value)];
  return new Set(states.map((value) => `${value.toLowerCase()}_at`));
}

/** How the field is edited, or undefined when the phone does not offer it. */
export function editKind(
  field: FieldInfo, stamped: ReadonlySet<string> = new Set(), mode: FormMode = "edit",
): EditKind | undefined {
  if (SYSTEM_COLUMNS.has(field.column_name) || field.is_key === true) return undefined;
  if (stamped.has(field.column_name)) return undefined;
  if (field.is_displayed === false) return undefined;
  if (field.is_state_field === true) return undefined;
  if (mode === "edit") {
    if (field.is_encrypted === true) return undefined;
    if (typeof field.obscure_type === "string" && field.obscure_type !== "") return undefined;
    if (field.is_read_only === true || field.is_updateable === false) return undefined;
  }
  if (typeof field.computed_kind === "string" && field.computed_kind !== "") return undefined;
  if (typeof field.ref_table_name === "string" && field.ref_table_name !== "") {
    // Only a business record can be looked up; the application serves no list of its own tables here.
    return SAFE_NAME.test(field.ref_table_name) && field.ref_table_name.startsWith("bus_") ? "reference" : undefined;
  }
  if (Array.isArray(field.options) && field.options.length > 0) return "choice";
  const ref = field.sys_reference_id ?? undefined;
  if (ref === YES_NO) return "yesno";
  if (ref === DATE) return "date";
  if (ref === DATETIME) return "datetime";
  if (ref !== undefined && NUMBER_REFS.has(ref)) return "number";
  if ((ref !== undefined && LONG_TEXT_REFS.has(ref)) || (field.num_lines ?? 1) > 1) return "long-text";
  return "text";
}

/** The stored value as a phone input holds it. */
export function formValue(kind: EditKind, stored: unknown): string | boolean | null {
  if (stored === null || stored === undefined) return kind === "yesno" ? false : null;
  if (kind === "yesno") return stored === true || stored === "Y" || stored === "true";
  const text = stored instanceof Date ? stored.toISOString() : String(stored);
  if (kind === "date") return text.slice(0, 10);
  if (kind === "datetime") return text.slice(0, 16);
  return text;
}

/** The field as the edit form offers it. */
export function editableField(
  field: FieldInfo, kind: EditKind, stored: unknown, refs: ReferenceLabels = new Map(),
): EditableField {
  const shown = kind === "reference" && stored !== null && stored !== undefined
    ? refs.get(field.column_name)?.get(String(stored)) ?? "A record you cannot see" : undefined;
  const help = typeof field.help === "string" && field.help !== "" ? field.help
    : typeof field.description === "string" && field.description !== "" ? field.description : undefined;
  return {
    label: field.name,
    kind,
    value: formValue(kind, stored),
    ...(field.is_mandatory === true ? { required: true as const } : {}),
    ...(help === undefined ? {} : { help: help.slice(0, 300) }),
    ...(kind === "choice" ? { options: (field.options ?? []).slice(0, 100) } : {}),
    ...(shown === undefined ? {} : { shown }),
    ...(field.is_encrypted === true ? { secret: true as const } : {}),
  };
}

/**
 * The field as an empty form offers it: a literal default already filled in, and one the
 * application works out itself left empty and not asked for (`create` fills it, bus.service).
 */
export function newField(field: FieldInfo, kind: EditKind): EditableField {
  const written = typeof field.default_value === "string" ? field.default_value.trim() : "";
  const bare = /^'(.*)'$/.exec(written)?.[1] ?? written;
  const computed = written !== "" && APPLICATION_DEFAULT.test(written);
  const value = computed || bare === "" ? null
    : kind === "yesno" ? /^(y|yes|true|1)$/i.test(bare) : kind === "reference" ? null : bare;
  const empty = editableField(field, kind, value);
  if (!computed) return empty;
  const { required: _required, ...rest } = empty;
  return { ...rest, help: rest.help ?? "Filled in by the application if left empty." };
}

/**
 * What the person typed, as the application stores it — or a `validation` error naming the
 * field by its label, before anything is sent. An emptied number, date or choice is null, as the
 * application's own form sends it; whether it may be empty is the application's to say.
 */
export function storedValue(field: FieldInfo, kind: EditKind, typed: unknown): unknown {
  const refuse = (why: string): AppError => AppError.of("validation", `${field.name}: ${why}`);
  if (kind === "yesno") {
    if (typeof typed !== "boolean") throw refuse("answer yes or no");
    return typed;
  }
  if (typed === null) return null;
  if (typeof typed !== "string") throw refuse("expected text");
  const text = typed.trim();
  if (text.length > MAX_TEXT) throw refuse(`at most ${MAX_TEXT} characters`);
  if (kind === "text" || kind === "long-text") return text;
  if (text === "") return null;
  switch (kind) {
    case "reference":
      if (!SAFE_ID.test(text)) throw refuse("choose one from the list");
      return text;
    case "number": {
      const n = Number(text.replace(/,/g, ""));
      if (!Number.isFinite(n)) throw refuse(`"${text.slice(0, 40)}" is not a number`);
      return n;
    }
    case "date":
      if (!DATE_RE.test(text) || Number.isNaN(Date.parse(text))) throw refuse("expected a date such as 2026-12-31");
      return text;
    case "datetime":
      if (!DATETIME_RE.test(text) || Number.isNaN(Date.parse(text))) {
        throw refuse("expected a date and time such as 2026-12-31T09:30");
      }
      return text;
    case "choice": {
      const option = field.options?.find((o) => o.value === text || o.label.toLowerCase() === text.toLowerCase());
      if (option === undefined) {
        throw refuse(`choose one of ${(field.options ?? []).map((o) => o.label).slice(0, 12).join(", ")}`);
      }
      return option.value;
    }
  }
}
