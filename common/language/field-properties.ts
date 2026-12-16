/**
 * Field properties — the `%%field` keys that set an Application Dictionary
 * property of a column or of the field that places it on a screen.
 *
 *   %%field Patient.national_id obscure: A04
 *   %%field Invoice.discount_percent min: 0
 *   %%field Invoice.discount_percent max: 100
 *   %%field Admission.admitted_on default: @#Date@
 *   %%field Admission.notes lines: 4
 *   %%field Admission.admitted_on sort: -1
 *
 * One key per line, like every other `%%field` key: the value runs to the end
 * of the line. The checker, the fixer and the generator all read through this
 * module, so the three cannot disagree about what a key means or which values
 * it takes. Every key here lands in a column the generated application reads
 * (`bus.service` serves it, the form or the API acts on it); a property the
 * runtime ignores is not offered, because a key that changes nothing is a
 * promise the application does not keep.
 *
 * Pure — no node:fs, no imports — because the browser bundles reach it, and
 * because every generated backend carries a byte copy
 * (templates/tanstack-start-nestjs/backend/src/common/field-properties.ts,
 * held by dictionary-round-trip.test.ts): its model sync reads the dictionary
 * back into `%%field` lines with `propertiesFromDictionary`. Edit this file,
 * then `cp` it there.
 */

/** Which dictionary table the property lands on. */
export type FieldPropertyLayer = "column" | "field";

export type FieldPropertyKind =
  | "boolean"
  | "positiveInteger"
  | "nonZeroInteger"
  | "number"
  | "text"
  | "obscure"
  | "grid";

export interface FieldPropertySpec {
  /** The `%%field` key, as written. */
  key: string;
  layer: FieldPropertyLayer;
  /** The dictionary column it is written to. */
  target: string;
  kind: FieldPropertyKind;
  /** One sentence: what the running application does with it. */
  effect: string;
}

export const FIELD_PROPERTIES: readonly FieldPropertySpec[] = [
  {
    key: "default",
    layer: "column",
    target: "sys_column.default_value",
    kind: "text",
    effect:
      "Filled in by the form on create and by the API when a create leaves the column out: a literal, Y/N, or @#Date@ for today.",
  },
  {
    key: "min",
    layer: "column",
    target: "sys_column.value_min",
    kind: "number",
    effect: "The smallest value the API accepts (400 below it); the form's input carries it as min.",
  },
  {
    key: "max",
    layer: "column",
    target: "sys_column.value_max",
    kind: "number",
    effect: "The largest value the API accepts (400 above it); the form's input carries it as max.",
  },
  {
    key: "length",
    layer: "column",
    target: "sys_column.field_length",
    kind: "positiveInteger",
    effect: "The longest text the API accepts (400 beyond it); the input stops typing there.",
  },
  {
    key: "updatable",
    layer: "column",
    target: "sys_column.is_updateable",
    kind: "boolean",
    effect:
      "false: the value is written on create and refused on every later change (the input is read-only once saved).",
  },
  {
    key: "obscure",
    layer: "field",
    target: "sys_field.obscure_type",
    kind: "obscure",
    effect:
      "Masks the value in view mode and in the list, never while typing: 904, 944, A04 or A44, as iDempiere masks.",
  },
  {
    key: "encrypted",
    layer: "field",
    target: "sys_field.is_encrypted",
    kind: "boolean",
    effect: "true: a password input, masked in view and in the list.",
  },
  {
    key: "lines",
    layer: "field",
    target: "sys_field.num_lines",
    kind: "positiveInteger",
    effect: "A text field drawn that many lines tall.",
  },
  {
    key: "width",
    layer: "field",
    target: "sys_field.display_length",
    kind: "positiveInteger",
    effect: "The input's width, and the list column's, in characters.",
  },
  {
    key: "grid",
    layer: "field",
    target: "sys_field.is_displayed_grid",
    kind: "grid",
    effect: "shown or hidden: whether the column is a column of the entity's list.",
  },
  {
    key: "sort",
    layer: "field",
    target: "sys_field.sort_no",
    kind: "nonZeroInteger",
    effect:
      "The list's default order: the smallest magnitude sorts first, a negative number sorts descending.",
  },
  {
    key: "heading",
    layer: "field",
    target: "sys_field.is_heading",
    kind: "boolean",
    effect: "true: the field is drawn as a heading with no input.",
  },
  {
    key: "labelless",
    layer: "field",
    target: "sys_field.is_field_only",
    kind: "boolean",
    effect: "true: the input is drawn with no visible label (it is still read out).",
  },
  {
    key: "active",
    layer: "field",
    target: "sys_field.is_active",
    kind: "boolean",
    effect: "false: the field is on no form and in no list; the column keeps its data.",
  },
];

const BY_KEY = new Map(FIELD_PROPERTIES.map((spec) => [spec.key, spec]));

/** The keys this module reads. */
export const FIELD_PROPERTY_KEYS: ReadonlySet<string> = new Set(BY_KEY.keys());

export function fieldPropertySpec(key: string): FieldPropertySpec | undefined {
  return BY_KEY.get(key);
}

/** iDempiere's four masks. */
export const OBSCURE_TYPES = ["904", "944", "A04", "A44"] as const;

/**
 * Words a modeller reaches for instead of the code. Accepted by
 * `normalizeObscure`, so the fixer can rewrite them (EML603); the generator
 * writes only the code.
 */
const OBSCURE_ALIASES: Record<string, string> = {
  "digits-last4": "904",
  "digits-last-4": "904",
  "digits-first-last4": "944",
  "digits-first-last-4": "944",
  "last4": "A04",
  "last-4": "A04",
  "all-last4": "A04",
  "all-last-4": "A04",
  "first-last4": "A44",
  "first-last-4": "A44",
  "all-first-last4": "A44",
  "all-first-last-4": "A44",
};

/** The canonical code for a mask spelled any way we recognise, else undefined. */
export function normalizeObscure(raw: string): string | undefined {
  const text = raw.trim();
  const upper = text.toUpperCase();
  if ((OBSCURE_TYPES as readonly string[]).includes(upper)) return upper;
  return OBSCURE_ALIASES[text.toLowerCase()];
}

const TRUE_WORDS = new Set(["true", "yes", "y"]);
const FALSE_WORDS = new Set(["false", "no", "n"]);

export type FieldPropertyValue = string | number | boolean;

export type FieldPropertyReading =
  | { ok: true; value: FieldPropertyValue }
  | { ok: false; reason: string };

/** Read one key's value, or say why it cannot be read. */
export function readFieldProperty(key: string, raw: string): FieldPropertyReading {
  const spec = BY_KEY.get(key);
  if (!spec) return { ok: false, reason: `"${key}" is not a field property` };
  const text = raw.trim();
  if (text === "") return { ok: false, reason: `${key}: needs a value` };
  switch (spec.kind) {
    case "boolean": {
      const lower = text.toLowerCase();
      if (TRUE_WORDS.has(lower)) return { ok: true, value: true };
      if (FALSE_WORDS.has(lower)) return { ok: true, value: false };
      return { ok: false, reason: `${key}: takes true or false, not "${text}"` };
    }
    case "positiveInteger": {
      const n = Number(text);
      if (Number.isInteger(n) && n > 0) return { ok: true, value: n };
      return { ok: false, reason: `${key}: takes a whole number above zero, not "${text}"` };
    }
    case "nonZeroInteger": {
      const n = Number(text);
      if (Number.isInteger(n) && n !== 0) return { ok: true, value: n };
      return {
        ok: false,
        reason: `${key}: takes a whole number other than zero (negative sorts descending), not "${text}"`,
      };
    }
    case "number": {
      const n = Number(text);
      if (Number.isFinite(n)) return { ok: true, value: n };
      return { ok: false, reason: `${key}: takes a number, not "${text}"` };
    }
    case "obscure": {
      const code = (OBSCURE_TYPES as readonly string[]).includes(text) ? text : undefined;
      if (code) return { ok: true, value: code };
      return {
        ok: false,
        reason: `${key}: takes one of ${OBSCURE_TYPES.join(", ")}, not "${text}"`,
      };
    }
    case "grid": {
      const lower = text.toLowerCase();
      if (lower === "shown" || lower === "hidden") return { ok: true, value: lower === "shown" };
      return { ok: false, reason: `${key}: takes shown or hidden, not "${text}"` };
    }
    default:
      return { ok: true, value: text };
  }
}

export interface FieldPropertyLine {
  entity: string;
  column: string;
  key: string;
  raw: string;
}

const FIELD_LINE = /^\s*%%field\s+([A-Za-z_]\w*)\.([A-Za-z_]\w*)\s+([A-Za-z_]\w*)\s*:\s*(.*)$/;

/** A `%%field` line whose key is a field property, else null. */
export function parseFieldPropertyLine(line: string): FieldPropertyLine | null {
  const match = line.match(FIELD_LINE);
  if (!match?.[1] || !match[2] || !match[3] || !BY_KEY.has(match[3])) return null;
  return { entity: match[1], column: match[2], key: match[3], raw: (match[4] ?? "").trim() };
}

/** Properties of one column, keyed by `%%field` key, the last declaration winning. */
export type FieldProperties = Partial<Record<string, FieldPropertyValue>>;

/**
 * Every readable property in a document, by `Entity.column`. A value that does
 * not read is left out — the checker reports it (EML600) and the generator
 * writes what it always wrote.
 */
export function collectFieldProperties(source: string): Map<string, FieldProperties> {
  const out = new Map<string, FieldProperties>();
  for (const line of source.split("\n")) {
    const parsed = parseFieldPropertyLine(line);
    if (!parsed) continue;
    const reading = readFieldProperty(parsed.key, parsed.raw);
    if (!reading.ok) continue;
    const id = `${parsed.entity}.${parsed.column}`;
    const props = out.get(id) ?? {};
    props[parsed.key] = reading.value;
    out.set(id, props);
  }
  return out;
}

/** Write one property back as the line that declares it. */
export function formatFieldProperty(
  entity: string,
  column: string,
  key: string,
  value: FieldPropertyValue
): string {
  const spec = BY_KEY.get(key);
  const text =
    spec?.kind === "grid" ? (value ? "shown" : "hidden") : typeof value === "boolean" ? String(value) : String(value);
  return `%%field ${entity}.${column} ${key}: ${text}`;
}

/**
 * The dictionary values a column's properties set, split by table. Only what
 * the model declared is returned, so a column with none is written as before.
 * The NestJS seed (templates/common/seeds/sys-dictionary.ts.hbs) carries a
 * copy of this mapping, because a template cannot import; the generator's
 * field-properties test holds the two together.
 */
export function dictionaryValues(props: FieldProperties | undefined): {
  column: Record<string, unknown>;
  field: Record<string, unknown>;
} {
  const column: Record<string, unknown> = {};
  const field: Record<string, unknown> = {};
  if (!props) return { column, field };
  if (props.default !== undefined) column.default_value = String(props.default);
  if (props.min !== undefined) column.value_min = String(props.min);
  if (props.max !== undefined) column.value_max = String(props.max);
  if (props.length !== undefined) column.field_length = Number(props.length);
  if (props.updatable === false) column.is_updateable = false;
  if (props.obscure !== undefined) field.obscure_type = String(props.obscure);
  if (props.encrypted !== undefined) field.is_encrypted = props.encrypted === true;
  if (props.lines !== undefined) field.num_lines = Number(props.lines);
  if (props.width !== undefined) field.display_length = Number(props.width);
  if (props.grid !== undefined) field.is_displayed_grid = props.grid === true;
  if (props.sort !== undefined) field.sort_no = Number(props.sort);
  if (props.heading !== undefined) field.is_heading = props.heading === true;
  if (props.labelless !== undefined) field.is_field_only = props.labelless === true;
  if (props.active !== undefined) field.is_active = props.active === true;
  return { column, field };
}

/**
 * The inverse of `dictionaryValues`: what a column's `sys_column` and `sys_field`
 * rows say about its properties, as the `%%field` keys that would set them. A
 * value at the generator's own default (none, off, on for Active, shown in the
 * list) is not a declaration and is left out, so a column nobody touched reads
 * back as nothing. The generated backend's model sync calls this to write an
 * administrator's change into the model.
 */
export function propertiesFromDictionary(
  column: Record<string, unknown>,
  field: Record<string, unknown> | undefined
): FieldProperties {
  const props: FieldProperties = {};
  const present = (value: unknown) => value !== null && value !== undefined && value !== "";
  const asNumber = (value: unknown) => Number(value);
  if (present(column.default_value)) props.default = String(column.default_value);
  if (present(column.value_min)) props.min = asNumber(column.value_min);
  if (present(column.value_max)) props.max = asNumber(column.value_max);
  if (present(column.field_length)) props.length = asNumber(column.field_length);
  if (column.is_updateable === false) props.updatable = false;
  if (!field) return props;
  if (present(field.obscure_type)) props.obscure = String(field.obscure_type);
  if (field.is_encrypted === true) props.encrypted = true;
  if (present(field.num_lines)) props.lines = asNumber(field.num_lines);
  if (present(field.display_length)) props.width = asNumber(field.display_length);
  if (field.is_displayed_grid === false) props.grid = false;
  if (present(field.sort_no) && asNumber(field.sort_no) !== 0) props.sort = asNumber(field.sort_no);
  if (field.is_heading === true) props.heading = true;
  if (field.is_field_only === true) props.labelless = true;
  if (field.is_active === false) props.active = false;
  return props;
}
