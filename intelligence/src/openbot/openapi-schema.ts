/**
 * The parts of OpenBot's `api/openapi.yaml` this service reads: the schema and
 * operation objects, and `$ref` resolution. `scripts/openbot-operations.ts` builds
 * the operations table from them, and the contract test checks answers against
 * them, so the two read the document the same way.
 */

/** The members of an OpenAPI schema (or response) object that are read here. */
export interface Schema {
  $ref?: string;
  const?: unknown;
  type?: string | string[];
  nullable?: boolean;
  enum?: unknown[];
  allOf?: Schema[];
  oneOf?: Schema[];
  anyOf?: Schema[];
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  format?: string;
  minLength?: number;
  minimum?: number;
  content?: Record<string, { schema?: Schema }>;
}

export interface OperationObject {
  operationId: string;
  responses?: Record<string, Schema>;
}

export interface OpenApiDocument {
  paths: Record<string, Record<string, OperationObject | undefined>>;
}

/** One step down a `$ref` path: the member of an object, else nothing. */
const member = (node: unknown, key: string): unknown =>
  node !== null && typeof node === "object" ? (node as Record<string, unknown>)[key] : undefined;

/** The schema a `$ref` chain ends at (at most 32 hops); an empty schema when it leads nowhere. */
export function resolveRef(schema: Schema | undefined, document: OpenApiDocument): Schema {
  let current: Schema = schema ?? {};
  for (let guard = 0; current.$ref && guard < 32; guard += 1) {
    const target = current.$ref.replace(/^#\//, "").split("/").reduce<unknown>(member, document);
    current = (target ?? {}) as Schema;
  }
  return current;
}
