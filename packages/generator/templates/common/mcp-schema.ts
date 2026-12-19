/**
 * Application Dictionary → JSON Schema 2020-12.
 *
 * One function, `metadataToJsonSchema`, converts an entity's field metadata
 * (from `BusService.getEntityMetadata`) into a JSON Schema object that any
 * consumer can use: the MCP `tools/list` input schemas, the REST
 * `GET /api/bus/:entity/schema` endpoint, and the browser's WebMCP
 * `document.modelContext.registerTool()`.
 *
 * One copy, written to the backend as `src/common/mcp-schema.ts` and to
 * the front end as `src/lib/mcp-schema.ts`. Both read the same
 * `FieldMetadata` shape that `getEntityMetadata` returns.
 */

const REFERENCE_TYPE = {
  STRING: 10,
  INTEGER: 11,
  AMOUNT: 12,
  ID: 13,
  TEXT: 14,
  DATE: 15,
  DATETIME: 16,
  LIST: 17,
  TABLE: 18,
  TABLE_DIRECT: 19,
  YES_NO: 20,
  LOCATION: 21,
  NUMBER: 22,
  BINARY: 23,
  URL: 24,
  LOCATOR: 25,
  FILENAME: 26,
  MEMO: 27,
  JSON: 28,
  PASSWORD: 29,
  EMAIL: 30,
  PHONE: 31,
} as const;

interface SchemaFieldMeta {
  column_name: string;
  name: string;
  sys_reference_id: number;
  is_mandatory: boolean;
  is_updateable: boolean;
  is_key: boolean;
  is_identifier: boolean;
  is_state_field?: boolean;
  field_length?: number;
  default_value?: string;
  value_min?: number | null;
  value_max?: number | null;
  help?: string;
  ref_table_name?: string;
  options?: { value: string; label: string }[];
  display_logic?: string | null;
  read_only_logic?: string | null;
}

interface JsonSchemaProperty {
  type: string;
  title?: string;
  description?: string;
  format?: string;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  enum?: string[];
  pattern?: string;
  default?: unknown;
  readOnly?: boolean;
  items?: { type: string };
}

interface JsonSchema {
  $schema: string;
  $id?: string;
  title: string;
  description?: string;
  type: "object";
  required: string[];
  properties: Record<string, JsonSchemaProperty>;
  additionalProperties: boolean;
}

const AUTO_MANAGED = new Set([
  "id", "created_at", "updated_at", "created_by", "updated_by", "version",
  "doc_status", "doc_status_message",
]);

function referenceToSchema(
  refId: number,
  field: SchemaFieldMeta
): Omit<JsonSchemaProperty, "title" | "description" | "readOnly"> {
  switch (refId) {
    case REFERENCE_TYPE.YES_NO:
      return { type: "boolean" };

    case REFERENCE_TYPE.INTEGER:
      return {
        type: "integer",
        ...(field.value_min != null ? { minimum: field.value_min } : {}),
        ...(field.value_max != null ? { maximum: field.value_max } : {}),
      };

    case REFERENCE_TYPE.AMOUNT:
    case REFERENCE_TYPE.NUMBER:
      return {
        type: "number",
        ...(field.value_min != null ? { minimum: field.value_min } : {}),
        ...(field.value_max != null ? { maximum: field.value_max } : {}),
      };

    case REFERENCE_TYPE.ID:
      return { type: "string", format: "uuid" };

    case REFERENCE_TYPE.DATE:
      return { type: "string", format: "date" };

    case REFERENCE_TYPE.DATETIME:
      return { type: "string", format: "date-time" };

    case REFERENCE_TYPE.LIST:
      if (field.options && field.options.length > 0) {
        return { type: "string", enum: field.options.map((o) => o.value) };
      }
      return { type: "string" };

    case REFERENCE_TYPE.TABLE:
    case REFERENCE_TYPE.TABLE_DIRECT: {
      const desc = field.ref_table_name
        ? `Foreign key to ${field.ref_table_name}`
        : undefined;
      return { type: "string", format: "uuid", ...(desc ? { description: desc } : {}) };
    }

    case REFERENCE_TYPE.URL:
      return {
        type: "string",
        format: "uri",
        ...(field.field_length ? { maxLength: field.field_length } : {}),
      };

    case REFERENCE_TYPE.EMAIL:
      return {
        type: "string",
        format: "email",
        ...(field.field_length ? { maxLength: field.field_length } : {}),
      };

    case REFERENCE_TYPE.PHONE:
      return {
        type: "string",
        pattern: "^[+\\d\\s\\-().]*$",
        ...(field.field_length ? { maxLength: field.field_length } : {}),
      };

    case REFERENCE_TYPE.PASSWORD:
      return {
        type: "string",
        format: "password",
        ...(field.field_length ? { maxLength: field.field_length } : {}),
      };

    case REFERENCE_TYPE.JSON:
      return { type: "object" };

    case REFERENCE_TYPE.BINARY:
      return { type: "string", format: "binary" };

    case REFERENCE_TYPE.MEMO:
    case REFERENCE_TYPE.TEXT:
      return { type: "string" };

    default:
      return {
        type: "string",
        ...(field.field_length ? { maxLength: field.field_length } : {}),
      };
  }
}

/**
 * Convert an entity's Application Dictionary metadata into a JSON Schema
 * 2020-12 object. The schema describes what a create or update payload
 * looks like — auto-managed columns (id, timestamps, version) are excluded
 * from `required` and marked `readOnly`.
 */
export function metadataToJsonSchema(
  entityName: string,
  fields: SchemaFieldMeta[],
  opts?: { basePath?: string; windowHelp?: string; mode?: "create" | "update" }
): JsonSchema {
  const mode = opts?.mode ?? "create";
  const properties: Record<string, JsonSchemaProperty> = {};
  const required: string[] = [];

  for (const field of fields) {
    if (field.is_state_field) continue;

    const col = field.column_name;
    const isAuto = AUTO_MANAGED.has(col);
    const base = referenceToSchema(field.sys_reference_id, field);

    const prop: JsonSchemaProperty = {
      ...base,
      title: field.name,
    };

    if (field.help) {
      prop.description = prop.description
        ? `${prop.description}. ${field.help}`
        : field.help;
    }

    if (isAuto || (mode === "update" && !field.is_updateable)) {
      prop.readOnly = true;
    }

    if (field.default_value && !isAuto) {
      const dv = field.default_value;
      if (field.sys_reference_id === REFERENCE_TYPE.YES_NO) {
        prop.default = dv === "Y" || dv === "true";
      } else if (
        field.sys_reference_id === REFERENCE_TYPE.INTEGER ||
        field.sys_reference_id === REFERENCE_TYPE.AMOUNT ||
        field.sys_reference_id === REFERENCE_TYPE.NUMBER
      ) {
        const n = Number(dv);
        if (Number.isFinite(n)) prop.default = n;
      } else if (!/^@/.test(dv)) {
        prop.default = dv;
      }
    }

    properties[col] = prop;

    if (field.is_mandatory && !isAuto && !field.default_value && mode === "create") {
      required.push(col);
    }
  }

  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    ...(opts?.basePath ? { $id: `${opts.basePath}/${entityName}/schema` } : {}),
    title: entityName.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
    ...(opts?.windowHelp ? { description: opts.windowHelp } : {}),
    type: "object",
    required,
    properties,
    additionalProperties: false,
  };
}
