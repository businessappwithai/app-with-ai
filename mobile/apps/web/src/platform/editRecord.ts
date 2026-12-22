import { AppError, err, ok, type RemoteAgentStore, type Result } from "@lap/agent-domain";
import type { PressTarget } from "../copilot/a2ui.js";

/**
 * ADR-0017 — editing one record of a generated application from the phone.
 *
 * The form comes from the application (`edit_form`): the fields this person may change, as the
 * Application Dictionary names them, with the record version it was read at. Saving sends only
 * what changed (`update_record`) through the save route, as the signed-in person; the application
 * judges it as it judges its own form. Nothing here is the model's: the person opens the form,
 * fills it in and presses Save (I-4). A new record (`new_form`, `create_record`), an action button
 * (`press_action`) and choosing a reference (`reference_search`) work the same way (ADR-0018).
 */

export const APPWITHAI_WRITE = "appwithai:write";

export type FieldKind = "text" | "long-text" | "number" | "date" | "datetime" | "yesno" | "choice" | "reference";
export type FieldValue = string | boolean | null;

export interface EditField {
  label: string;
  kind: FieldKind;
  value: FieldValue;
  required?: boolean;
  help?: string;
  options?: { value: string; label: string }[];
  /** A reference's chosen record by its display value; `value` is its id. */
  shown?: string;
  /** Typed as a password is. */
  secret?: boolean;
}

export interface NewForm { entity: string; fields: EditField[] }

export interface EditForm {
  entity: string;
  id: string;
  title?: string;
  version: number;
  fields: EditField[];
  fixed: { label: string; value: unknown }[];
}

export interface EditTarget { entity: string; id: string; title?: string }
export interface EditScope { tenantId: string; agentId: string }

const KINDS = new Set<FieldKind>(["text", "long-text", "number", "date", "datetime", "yesno", "choice", "reference"]);

export async function loadEditForm(
  remote: RemoteAgentStore, scope: EditScope, target: EditTarget,
): Promise<Result<EditForm>> {
  const result = await remote.fetchBusinessData({
    ...scope, service: "appwithai", operation: "edit_form",
    arguments: { entity: target.entity, id: target.id },
  });
  if (!result.ok) return result;
  const form = parseForm(result.value.data);
  return form === undefined
    ? err(AppError.of("unavailable", "The application sent a form this app cannot read."))
    : ok(form);
}

/** ADR-0018: an empty form for one more record of this type, with the application's defaults filled in. */
export async function loadNewForm(
  remote: RemoteAgentStore, scope: EditScope, entity: string,
): Promise<Result<NewForm>> {
  const result = await remote.fetchBusinessData({
    ...scope, service: "appwithai", operation: "new_form", arguments: { entity },
  });
  if (!result.ok) return result;
  const named = result.value.data["entity"];
  return typeof named !== "string"
    ? err(AppError.of("unavailable", "The application sent a form this app cannot read."))
    : ok({ entity: named, fields: parseFields(result.value.data["fields"]) });
}

/**
 * What a new record is sent with: every field that holds something. A yes/no nobody touched is left
 * out, so the application applies its own default rather than a "no" nobody said.
 */
export function newValues(form: NewForm, draft: Readonly<Record<string, FieldValue>>): Record<string, FieldValue> {
  const values: Record<string, FieldValue> = {};
  for (const field of form.fields) {
    const now = draft[field.label] ?? null;
    if (normalise(now) === "" || (now === false && field.value !== true)) continue;
    values[field.label] = now;
  }
  return values;
}

/** Required fields still empty. The application checks again; this saves the person a round trip. */
export function missingFields(form: NewForm, draft: Readonly<Record<string, FieldValue>>): string[] {
  return form.fields
    .filter((f) => f.required === true && f.kind !== "yesno" && normalise(draft[f.label] ?? null) === "")
    .map((f) => f.label);
}

export async function createRecord(
  remote: RemoteAgentStore, scope: EditScope, form: NewForm, values: Record<string, FieldValue>,
): Promise<Result<EditTarget>> {
  if (Object.keys(values).length === 0) return err(AppError.of("validation", "There is nothing to save."));
  const result = await remote.updateBusinessData({
    ...scope, service: "appwithai", operation: "create_record", arguments: { entity: form.entity, values },
  });
  if (!result.ok) return result;
  const { id, title } = result.value.data;
  return typeof id !== "string"
    ? err(AppError.of("unavailable", "The application did not say which record it added."))
    : ok({ entity: form.entity, id, ...(typeof title === "string" ? { title } : {}) });
}

/** ADR-0018: presses one of a record's action buttons, at the version the button was drawn at. */
export async function pressAction(
  remote: RemoteAgentStore, scope: EditScope, target: PressTarget,
): Promise<Result<EditTarget>> {
  const result = await remote.updateBusinessData({
    ...scope, service: "appwithai", operation: "press_action",
    arguments: { entity: target.entity, id: target.id, version: target.version, event: target.event },
  });
  return result.ok
    ? ok({ entity: target.entity, id: target.id, ...(target.title === undefined ? {} : { title: target.title }) })
    : result;
}

export interface Choices { choices: { value: string; label: string }[]; total: number }

/** ADR-0018: the records a reference may point at, by display value, as this person sees them. */
export async function findReferences(
  remote: RemoteAgentStore, scope: EditScope, entity: string, field: string, search: string,
): Promise<Result<Choices>> {
  const words = search.trim();
  const result = await remote.fetchBusinessData({
    ...scope, service: "appwithai", operation: "reference_search",
    arguments: { entity, field, ...(words === "" ? {} : { search: words }) },
  });
  if (!result.ok) return result;
  const choices = parseOptions(result.value.data["choices"]);
  const total = result.value.data["total"];
  return ok({ choices, total: typeof total === "number" ? total : choices.length });
}

/** Only the fields whose value the person changed, by label. */
export function changedValues(form: EditForm, draft: Readonly<Record<string, FieldValue>>): Record<string, FieldValue> {
  const changes: Record<string, FieldValue> = {};
  for (const field of form.fields) {
    if (!(field.label in draft)) continue;
    const now = draft[field.label] ?? null;
    if (normalise(now) !== normalise(field.value)) changes[field.label] = now;
  }
  return changes;
}

export interface Saved { version: number; title?: string }

export async function saveEdit(
  remote: RemoteAgentStore, scope: EditScope, form: EditForm, changes: Record<string, FieldValue>,
): Promise<Result<Saved>> {
  if (Object.keys(changes).length === 0) return err(AppError.of("validation", "There is nothing to save."));
  const result = await remote.updateBusinessData({
    ...scope, service: "appwithai", operation: "update_record",
    arguments: { entity: form.entity, id: form.id, version: form.version, changes },
  });
  if (!result.ok) return result;
  const data = result.value.data;
  const version = typeof data["version"] === "number" ? data["version"] : form.version + 1;
  const title = typeof data["title"] === "string" ? data["title"] : form.title;
  return ok({ version, ...(title === undefined ? {} : { title }) });
}

/**
 * What a person said into a field, as that field holds it: a choice matches an option by its
 * label; a number keeps digits and one decimal point; text keeps the words, and a long text adds
 * them after what is already there.
 */
export function spokenValue(field: EditField, current: FieldValue, said: string): FieldValue {
  const words = said.trim();
  if (words === "") return current;
  switch (field.kind) {
    case "choice": {
      const key = (t: string): string => t.toLowerCase().replace(/[\s_-]+/g, " ").trim();
      const option = field.options?.find((o) => key(o.label) === key(words) || key(o.value) === key(words));
      return option === undefined ? current : option.value;
    }
    case "number": {
      const n = words.replace(/,/g, "").match(/-?\d+(?:\.\d+)?/);
      return n === null ? current : n[0];
    }
    case "long-text":
      return typeof current === "string" && current.trim() !== "" ? `${current.trimEnd()} ${words}` : words;
    case "text":
      return words;
    default:
      return current;
  }
}

/** Whether a field takes speech: words, numbers and choices do; dates and yes/no are tapped. */
export function takesSpeech(field: EditField): boolean {
  return field.kind === "text" || field.kind === "long-text" || field.kind === "number" || field.kind === "choice";
}

function normalise(v: FieldValue): string {
  if (v === null) return "";
  if (typeof v === "boolean") return v ? "true" : "false";
  return v.trim();
}

function parseForm(data: Record<string, unknown>): EditForm | undefined {
  const { entity, id, version } = data;
  if (typeof entity !== "string" || typeof id !== "string" || typeof version !== "number") return undefined;
  const fields = parseFields(data["fields"]);
  const fixed = Array.isArray(data["fixed"]) ? data["fixed"].flatMap((f) => {
    const r = f as { label?: unknown; value?: unknown } | null;
    return r !== null && typeof r === "object" && typeof r.label === "string" ? [{ label: r.label, value: r.value }] : [];
  }) : [];
  const title = data["title"];
  return { entity, id, version, fields, fixed, ...(typeof title === "string" ? { title } : {}) };
}

function parseOptions(value: unknown): { value: string; label: string }[] {
  return (Array.isArray(value) ? value : []).filter((o): o is { value: string; label: string } =>
    o !== null && typeof o === "object" && typeof (o as { value?: unknown }).value === "string"
    && typeof (o as { label?: unknown }).label === "string");
}

function parseFields(value: unknown): EditField[] {
  return (Array.isArray(value) ? value : []).flatMap((f): EditField[] => {
    if (f === null || typeof f !== "object") return [];
    const r = f as Record<string, unknown>;
    if (typeof r["label"] !== "string" || !KINDS.has(r["kind"] as FieldKind)) return [];
    const v = r["value"];
    const value: FieldValue = typeof v === "string" || typeof v === "boolean" ? v : null;
    const options = Array.isArray(r["options"]) ? parseOptions(r["options"]) : undefined;
    return [{
      label: r["label"], kind: r["kind"] as FieldKind, value,
      ...(r["required"] === true ? { required: true } : {}),
      ...(typeof r["help"] === "string" ? { help: r["help"] } : {}),
      ...(options === undefined ? {} : { options }),
      ...(typeof r["shown"] === "string" ? { shown: r["shown"] } : {}),
      ...(r["secret"] === true ? { secret: true } : {}),
    }];
  });
}
