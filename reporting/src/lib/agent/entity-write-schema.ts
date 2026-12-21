/**
 * What a record write may carry, as a zod schema built from the entity's dictionary.
 *
 * `buildEntitySchema` (entity-schema.ts) publishes the same facts as JSON Schema for an agent to
 * read; this is the validator the service runs, so the body that is written is the schema's
 * output and never the request itself (report §4.5, R4):
 *
 *   - a key outside the schema is refused (strict object), and the columns the database or the
 *     application fills — primary keys, audit columns, generated defaults — are not in it;
 *   - a value is coerced to its column's type (a number or boolean arriving as text), then checked
 *     against the type, length, allowed values and range;
 *   - a refusal names the field and the rule, never the value: what an email said may be private.
 */

import { z } from "zod/v4";
import {
  type EntityDictionary,
  type FieldDictionary,
  isSystemManaged,
  mapDataType,
  parseStringList,
  readConstraints,
} from "./entity-schema";

export type WriteMode = "create" | "update";

/** A number or boolean that arrived as text becomes one; anything else is left for the type check. */
function coerce(kind: string, value: unknown): unknown {
  if (typeof value !== "string") return value;
  const text = value.trim();
  if (kind === "integer" || kind === "number") {
    return text !== "" && Number.isFinite(Number(text)) ? Number(text) : value;
  }
  if (kind === "boolean") {
    if (/^(true|t|yes|y|1)$/i.test(text)) return true;
    if (/^(false|f|no|n|0)$/i.test(text)) return false;
  }
  return value;
}

/** A format's shape, which a JSON Schema reader can see, and its stricter check. */
const FORMATS: Record<string, { pattern: RegExp; valid?: (text: string) => boolean }> = {
  date: {
    pattern: /^\d{4}-\d{2}-\d{2}$/,
    valid: (text) => !Number.isNaN(Date.parse(`${text}T00:00:00Z`)),
  },
  "date-time": {
    pattern: /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/,
    valid: (text) => !Number.isNaN(Date.parse(text)),
  },
  time: { pattern: /^\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/ },
  uuid: { pattern: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i },
};

function fieldValidator(field: FieldDictionary): z.ZodType {
  const mapped = mapDataType(field.dataType);
  const constraints = readConstraints(field.constraints);
  const allowed = parseStringList(field.enumValues) ?? constraints.enum ?? null;

  let base: z.ZodType;
  switch (mapped.type) {
    case "integer": {
      let number = z.number().int();
      if (constraints.minimum !== undefined) number = number.min(constraints.minimum);
      if (constraints.maximum !== undefined) number = number.max(constraints.maximum);
      base = number;
      break;
    }
    case "number": {
      let number = z.number();
      if (constraints.minimum !== undefined) number = number.min(constraints.minimum);
      if (constraints.maximum !== undefined) number = number.max(constraints.maximum);
      base = number;
      break;
    }
    case "boolean":
      base = z.boolean();
      break;
    case "object":
      base = z.record(z.string(), z.unknown());
      break;
    case "array":
      base = z.array(z.unknown());
      break;
    default: {
      if (allowed && allowed.length > 0) {
        base = z.enum(allowed as [string, ...string[]]);
        break;
      }
      let text = z.string();
      if (mapped.maxLength !== undefined) text = text.max(mapped.maxLength);
      const format = mapped.format ? FORMATS[mapped.format] : undefined;
      if (format) {
        const shaped = text.regex(format.pattern, { message: `must be a ${mapped.format}` });
        base = format.valid
          ? shaped.refine(format.valid, { message: `must be a real ${mapped.format}` })
          : shaped;
      } else {
        base = text;
      }
    }
  }

  const numericAllowed =
    allowed && (mapped.type === "integer" || mapped.type === "number") ? allowed : null;
  const coerced = z.preprocess((value) => coerce(mapped.type, value), base);
  const restricted = numericAllowed
    ? coerced.refine((value) => numericAllowed.includes(String(value)), {
        message: `must be one of: ${numericAllowed.join(", ")}`,
      })
    : coerced;
  const described = [field.description, field.instructionDescription, field.businessMeaning].find(
    (text) => text?.trim()
  );
  const typed = field.nullable ? restricted.nullable() : restricted;
  return described ? typed.describe(described.trim()) : typed;
}

/** The columns a caller may name when writing: everything the database does not fill itself. */
export function writableFields(entity: EntityDictionary): FieldDictionary[] {
  return entity.fields.filter((field) => !isSystemManaged(field));
}

/**
 * The validator for one write. A create requires what the table requires (not null, no default);
 * an update takes any subset, and at least one column.
 */
export function buildWriteSchema(
  entity: EntityDictionary,
  mode: WriteMode,
  columns?: ReadonlySet<string> | null
) {
  const shape: Record<string, z.ZodType> = {};
  for (const field of writableFields(entity)) {
    if (columns && !columns.has(field.name)) continue;
    const validator = fieldValidator(field);
    const required = mode === "create" && !field.nullable && field.defaultValue === null;
    shape[field.name] = required ? validator : validator.optional();
  }
  const object = z.strictObject(shape);
  return mode === "update"
    ? object.refine((value) => Object.keys(value).length > 0, {
        message: "name at least one column to change",
      })
    : object;
}
