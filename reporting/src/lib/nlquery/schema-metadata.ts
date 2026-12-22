/**
 * Database Schema Metadata Extraction
 *
 * Reads the tables, views and columns of a data source for NL→SQL generation and validation,
 * through Kysely's own introspection, which speaks each dialect the connection manager opens
 * (PostgreSQL, MySQL and SQLite). A schema that cannot be read is an error for the caller to
 * report: generating SQL against an empty schema would only produce a query that names nothing.
 */

import { getConnection } from "@/lib/db/connection-manager";
import type { SchemaMetadata } from "@/lib/validation/translation-validator";
import type { DataSource } from "@/types/database";

/** How long a data source's schema is reused before it is read again. */
const SCHEMA_CACHE_TTL_MS = 60 * 60 * 1000;

const schemaCache = new Map<string, { schema: SchemaMetadata; expiresAt: number }>();

export async function getSchemaMetadata(dataSource: DataSource): Promise<SchemaMetadata> {
  const cached = schemaCache.get(dataSource.id);
  if (cached && cached.expiresAt > Date.now()) return cached.schema;

  const connection = await getConnection(dataSource);
  const tables = await connection.introspection.getTables();
  const schema: SchemaMetadata = {
    tables: tables.map((table) => ({
      name:
        table.schema && table.schema !== "public" ? `${table.schema}.${table.name}` : table.name,
      columns: table.columns.map((column) => ({ name: column.name, type: column.dataType })),
    })),
  };

  schemaCache.set(dataSource.id, { schema, expiresAt: Date.now() + SCHEMA_CACHE_TTL_MS });
  return schema;
}

/** Forget every cached schema, so the next request reads each data source again. */
export function clearSchemaCache(): void {
  schemaCache.clear();
}
