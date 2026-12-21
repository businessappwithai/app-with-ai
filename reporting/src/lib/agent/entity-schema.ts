/**
 * An entity's record shape as JSON Schema 2020-12, built from what the ingest learned about it.
 *
 * The ingest (`SyncService.applySchema`) writes what the database declares into
 * `metadata_entity_field` — type, nullability, keys, default, enum values, uniqueness, comment —
 * and an administrator adds meaning in `schema_field_instructions` / `schema_table_instructions`.
 * This module is the one place those become a schema, so an agent is told the same thing about a
 * column that the database and the people who run it say.
 *
 * `llm_instructions` is never read here. It is text written to steer the SQL-writing model, it is
 * editable by administrators, and a schema is handed to arbitrary clients: the loader selects
 * explicit columns and `FieldDictionary` has no place to put it.
 */

import { getDb } from "@/lib/db/config";
import type { JsonSchema } from "./json-schema";

export const JSON_SCHEMA_DIALECT_2020_12 = "https://json-schema.org/draft/2020-12/schema";

/** One column, as the dictionary knows it. */
export interface FieldDictionary {
  name: string;
  /** The database's own type text: `integer`, `character varying(80)`, `enum('a','b')`, … */
  dataType: string;
  nullable: boolean;
  isPrimaryKey: boolean;
  isForeignKey: boolean;
  foreignKeyTable: string | null;
  foreignKeyColumn: string | null;
  defaultValue: string | null;
  isUnique: boolean;
  /** JSON array text, as stored by the ingest. */
  enumValues: string | null;
  /** `metadata_entity_field.description`: a column comment or an administrator's words. */
  description: string | null;
  /** `schema_field_instructions` — what the column means, in the business's words. */
  instructionDescription: string | null;
  businessMeaning: string | null;
  /** JSON array text, or free text that is not used. */
  exampleValues: string | null;
  /** A JSON array of allowed values, `a..b`, `>= n` or `<= n`; anything else is not read. */
  constraints: string | null;
  displayOrder: number | null;
  sectionName: string | null;
}

export interface EntityDictionary {
  /** The entity's table or view name in its data source. */
  name: string;
  schema: string | null;
  entityType: "table" | "view";
  description: string | null;
  businessDomain: string | null;
  fields: FieldDictionary[];
}

/** The schema fragment a database type maps to. */
export interface TypeMapping {
  type: "string" | "integer" | "number" | "boolean" | "object" | "array";
  format?: string;
  maxLength?: number;
}

const AUDIT_COLUMNS = new Set([
  "created_at",
  "updated_at",
  "created_by",
  "updated_by",
  "modified_at",
  "modified_by",
]);

/** A default the database computes, so the caller never supplies the value. */
const GENERATED_DEFAULT =
  /^(nextval\(|gen_random_uuid\(|uuid_generate_v\d|uuid\(|newid\(|newsequentialid\(|now\(|current_timestamp|current_date|localtimestamp|statement_timestamp|clock_timestamp|getdate\(|sysdatetime|auto_increment)/i;

function baseType(dataType: string): { name: string; length: number | null; args: string } {
  const text = dataType.trim().toLowerCase();
  const open = text.indexOf("(");
  if (open === -1) return { name: text, length: null, args: "" };
  const name = text.slice(0, open).trim();
  const args = text.slice(open + 1, text.lastIndexOf(")")).trim();
  const length = /^\d+$/.test(args) ? Number(args) : null;
  return { name, length, args };
}

/** Map a database type, as any of the three dialects spells it, to a JSON Schema type. */
export function mapDataType(dataType: string): TypeMapping {
  const { name, length, args } = baseType(dataType);

  if (name === "uuid" || name === "uniqueidentifier") return { type: "string", format: "uuid" };
  if (name === "tinyint" && args === "1") return { type: "boolean" };
  if (name === "boolean" || name === "bool" || name === "bit") return { type: "boolean" };
  if (/^(smallint|integer|int|int2|int4|int8|bigint|tinyint|mediumint|smallserial|serial|bigserial)$/.test(name)) {
    return { type: "integer" };
  }
  if (
    /^(numeric|decimal|real|double precision|double|float|float4|float8|money|smallmoney)$/.test(name)
  ) {
    return { type: "number" };
  }
  if (name === "date") return { type: "string", format: "date" };
  if (name === "time" || name.startsWith("time without") || name.startsWith("time with")) {
    return { type: "string", format: "time" };
  }
  if (name.startsWith("timestamp") || name.startsWith("datetime")) {
    return { type: "string", format: "date-time" };
  }
  if (name === "json" || name === "jsonb") return { type: "object" };
  if (name === "array" || name.endsWith("[]")) return { type: "array" };
  if (/^(character varying|varchar|nvarchar|char|character|nchar|bpchar)$/.test(name) && length) {
    return { type: "string", maxLength: length };
  }
  return { type: "string" };
}

/**
 * A column a text search can run `LIKE` against on every dialect: a character type, not an enum,
 * a uuid or a number (PostgreSQL refuses `LIKE` on those without a cast).
 */
export function isTextColumn(dataType: string): boolean {
  const { name } = baseType(dataType);
  if (name === "text" || name === "citext" || name === "ntext" || name === "tinytext") return true;
  if (name === "mediumtext" || name === "longtext") return true;
  return /^(character varying|varchar|nvarchar|char|character|nchar|bpchar)$/.test(name);
}

/** Parse a stored JSON array of strings; anything else is not a list. */
export function parseStringList(text: string | null): string[] | null {
  if (!text) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (Array.isArray(parsed) && parsed.every((v) => typeof v === "string" || typeof v === "number")) {
      return parsed.map(String);
    }
  } catch {
    // not JSON: not a list
  }
  return null;
}

interface ConstraintReading {
  enum?: string[];
  minimum?: number;
  maximum?: number;
}

const NUMBER = "-?\\d+(?:\\.\\d+)?";
const RANGE = new RegExp(`^(${NUMBER})\\s*(?:\\.\\.|to|-)\\s*(${NUMBER})$`, "i");
const LOWER_BOUND = new RegExp(`^>=\\s*(${NUMBER})$`);
const UPPER_BOUND = new RegExp(`^<=\\s*(${NUMBER})$`);

/** What a `constraints` text says, when it says something this module knows how to read. */
export function readConstraints(text: string | null): ConstraintReading {
  const trimmed = text?.trim();
  if (!trimmed) return {};
  const list = parseStringList(trimmed);
  if (list) return { enum: list };
  const range = RANGE.exec(trimmed);
  if (range) return { minimum: Number(range[1]), maximum: Number(range[2]) };
  const lower = LOWER_BOUND.exec(trimmed);
  if (lower) return { minimum: Number(lower[1]) };
  const upper = UPPER_BOUND.exec(trimmed);
  if (upper) return { maximum: Number(upper[1]) };
  return {};
}

/** True for a column the database or the application fills, so a caller never supplies it. */
export function isSystemManaged(field: FieldDictionary): boolean {
  if (field.isPrimaryKey) return true;
  if (AUDIT_COLUMNS.has(field.name.toLowerCase())) return true;
  return field.defaultValue !== null && GENERATED_DEFAULT.test(field.defaultValue.trim());
}

function describeField(field: FieldDictionary): string | undefined {
  for (const text of [field.description, field.instructionDescription, field.businessMeaning]) {
    if (text?.trim()) return text.trim();
  }
  return undefined;
}

function fieldSchema(field: FieldDictionary): JsonSchema {
  const mapped = mapDataType(field.dataType);
  const constraints = readConstraints(field.constraints);
  const allowed = parseStringList(field.enumValues) ?? constraints.enum ?? null;

  const property: JsonSchema = {};
  property.type = field.nullable ? [mapped.type, "null"] : mapped.type;
  if (mapped.format) property.format = mapped.format;
  if (mapped.maxLength !== undefined) property.maxLength = mapped.maxLength;

  if (allowed) {
    const numeric = mapped.type === "integer" || mapped.type === "number";
    const values: Array<string | number | null> = numeric ? allowed.map(Number) : allowed;
    // A nullable column also accepts null; the enum keyword compares values, so name it.
    property.enum = field.nullable ? [...values, null] : values;
  }
  if (mapped.type === "integer" || mapped.type === "number") {
    if (constraints.minimum !== undefined) property.minimum = constraints.minimum;
    if (constraints.maximum !== undefined) property.maximum = constraints.maximum;
  }

  const description = describeField(field);
  if (description) property.description = description;

  const examples = parseStringList(field.exampleValues);
  if (examples && examples.length > 0) {
    property.examples = mapped.type === "integer" || mapped.type === "number"
      ? examples.map(Number).filter((n) => Number.isFinite(n))
      : examples;
  }

  if (field.isForeignKey && field.foreignKeyTable) {
    property["x-lookup"] = {
      entity: field.foreignKeyTable,
      ...(field.foreignKeyColumn ? { column: field.foreignKeyColumn } : {}),
    };
  }
  if (field.isUnique) property["x-unique"] = true;
  if (field.sectionName) property["x-section"] = field.sectionName;
  if (isSystemManaged(field)) property.readOnly = true;
  return property;
}

/**
 * The record schema for one entity: one property per column, in the order an administrator set
 * (columns with no order keep the database's), `required` the columns a create must carry.
 * A view has no keys to supply and nothing to create, so none of its columns is required.
 */
export function buildEntitySchema(entity: EntityDictionary): JsonSchema {
  const ordered = entity.fields
    .map((field, index) => ({ field, index }))
    .sort((a, b) => {
      const left = a.field.displayOrder ?? Number.MAX_SAFE_INTEGER;
      const right = b.field.displayOrder ?? Number.MAX_SAFE_INTEGER;
      return left - right || a.index - b.index;
    })
    .map(({ field }) => field);

  const properties: Record<string, JsonSchema> = {};
  const required: string[] = [];
  for (const field of ordered) {
    properties[field.name] = fieldSchema(field);
    const mustSupply =
      entity.entityType === "table" &&
      !field.nullable &&
      field.defaultValue === null &&
      !isSystemManaged(field);
    if (mustSupply) required.push(field.name);
  }

  const description = [entity.description?.trim(), entity.businessDomain?.trim()]
    .filter((part): part is string => Boolean(part))
    .join(" — ");

  return {
    $schema: JSON_SCHEMA_DIALECT_2020_12,
    title: entity.name,
    ...(description ? { description } : {}),
    type: "object",
    properties,
    ...(required.length > 0 ? { required } : {}),
    additionalProperties: false,
  };
}

/** Read an entity's dictionary: the ingest's rows and the administrator's instructions. */
export async function loadEntityDictionary(entityId: string): Promise<EntityDictionary | null> {
  const db = getDb();
  const header = await db
    .selectFrom("metadata_entity_header")
    .select(["id", "data_source_id", "entity_name", "entity_schema", "entity_type", "description"])
    .where("id", "=", entityId)
    .executeTakeFirst();
  if (!header) return null;

  const fields = await db
    .selectFrom("metadata_entity_field")
    .selectAll()
    .where("entity_header_id", "=", entityId)
    .execute();

  // Explicit columns: `llm_instructions` is not selected, so it cannot reach a schema.
  const fieldInstructions = await db
    .selectFrom("schema_field_instructions")
    .select(["field_name", "description", "business_meaning", "example_values", "constraints"])
    .where("data_source_id", "=", header.data_source_id)
    .where("table_name", "=", header.entity_name)
    .execute();
  const tableInstructions = await db
    .selectFrom("schema_table_instructions")
    .select(["description", "business_domain"])
    .where("data_source_id", "=", header.data_source_id)
    .where("table_name", "=", header.entity_name)
    .executeTakeFirst();
  const byName = new Map(fieldInstructions.map((row) => [row.field_name, row]));

  return {
    name: header.entity_name,
    schema: header.entity_schema,
    entityType: header.entity_type === "view" ? "view" : "table",
    description: header.description ?? tableInstructions?.description ?? null,
    businessDomain: tableInstructions?.business_domain ?? null,
    fields: fields.map((row) => {
      const instruction = byName.get(row.field_name);
      return {
        name: row.field_name,
        dataType: row.data_type,
        nullable: row.is_nullable !== false,
        isPrimaryKey: row.is_primary_key === true,
        isForeignKey: row.is_foreign_key === true,
        foreignKeyTable: row.foreign_key_table,
        foreignKeyColumn: row.foreign_key_column,
        defaultValue: row.default_value,
        isUnique: row.is_unique === true,
        enumValues: row.enum_values,
        description: row.description,
        instructionDescription: instruction?.description ?? null,
        businessMeaning: instruction?.business_meaning ?? null,
        exampleValues: instruction?.example_values ?? null,
        constraints: instruction?.constraints ?? null,
        displayOrder: row.display_order,
        sectionName: row.section_name,
      };
    }),
  };
}
