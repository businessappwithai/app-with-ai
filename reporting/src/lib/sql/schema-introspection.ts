/* eslint-disable @typescript-eslint/no-unused-vars */
import type { DynamicKysely } from "@/lib/db/dynamic-database";
import { type Kysely, sql as kyselySql } from "kysely";
import type {
  ColumnSchema,
  ForeignKeyInfo,
  IndexInfo,
  SchemaInfo,
  TableInfo,
  ViewInfo,
} from "@/types/api";
import { markUniqueColumns, parseMySqlEnum, parsePostgresCheckValues } from "./introspect-details";

// external data source connections have unknown schema
type AnyKysely = DynamicKysely;

interface IntrospectionResult {
  schema: SchemaInfo;
  logs: string[];
}

export async function introspectSchema(
  connection: AnyKysely,
  dialect: string
): Promise<IntrospectionResult> {
  const logs: string[] = [];

  const addLog = (message: string) => {
    logs.push(`[${new Date().toISOString()}] ${message}`);
  };

  const result = await introspectSchemaInternal(connection, dialect, addLog);

  return {
    schema: result,
    logs,
  };
}

async function introspectSchemaInternal(
  connection: AnyKysely,
  dialect: string,
  addLog: (msg: string) => void
): Promise<SchemaInfo> {
  switch (dialect) {
    case "pg":
    case "sqlite3":
      // sqlite3 connections use PGlite (PostgreSQL-compatible), so introspect as Postgres
      return introspectPostgres(connection, addLog);
    case "mysql":
      return introspectMySQL(connection, addLog);
    case "mssql":
      return introspectMSSQL(connection, addLog);
    default:
      return introspectGeneric(connection, addLog);
  }
}

async function introspectPostgres(
  connection: AnyKysely,
  _addLog: (msg: string) => void
): Promise<SchemaInfo> {
  const { rows: tables } = await kyselySql
    .raw(
      `
    SELECT table_name, table_schema
    FROM information_schema.tables
    WHERE table_schema NOT IN ('information_schema', 'pg_catalog')
    AND table_type = 'BASE TABLE'
    ORDER BY table_name
  `
    )
    .execute(connection);

  const { rows: views } = await kyselySql
    .raw(
      `
    SELECT table_name, table_schema, view_definition
    FROM information_schema.views
    WHERE table_schema NOT IN ('information_schema', 'pg_catalog')
    ORDER BY table_name
  `
    )
    .execute(connection);

  const tableInfos: TableInfo[] = await Promise.all(
    (tables as Array<{ table_name: string; table_schema: string }>).map(async (t) => {
      const columns = await getPostgresColumns(connection, t.table_schema, t.table_name);
      const primaryKey = await getPostgresPrimaryKey(connection, t.table_schema, t.table_name);
      const foreignKeys = await getPostgresForeignKeys(connection, t.table_schema, t.table_name);
      const indexes = await getPostgresIndexes(connection, t.table_schema, t.table_name);

      return {
        name: t.table_name,
        schema: t.table_schema,
        columns: markUniqueColumns(columns, indexes),
        primaryKey,
        foreignKeys,
        indexes,
      };
    })
  );

  const viewInfos: ViewInfo[] = await Promise.all(
    (views as Array<{ table_name: string; table_schema: string; view_definition: string }>).map(
      async (v) => {
        const columns = await getPostgresColumns(connection, v.table_schema, v.table_name);
        return {
          name: v.table_name,
          schema: v.table_schema,
          columns,
          definition: v.view_definition,
        };
      }
    )
  );

  return { tables: tableInfos, views: viewInfos };
}

async function getPostgresColumns(
  connection: AnyKysely,
  schema: string,
  table: string
): Promise<ColumnSchema[]> {
  const { rows } = await kyselySql`
    SELECT
      column_name,
      data_type,
      is_nullable,
      column_default,
      character_maximum_length
    FROM information_schema.columns
    WHERE table_schema = ${schema} AND table_name = ${table}
    ORDER BY ordinal_position
  `.execute(connection);

  const details = await getPostgresColumnDetails(connection, schema, table);

  return (
    rows as Array<{
      column_name: string;
      data_type: string;
      is_nullable: string;
      column_default: string | null;
      character_maximum_length: number | null;
    }>
  ).map((c) => {
    const extra = details.get(c.column_name);
    const column: ColumnSchema = {
      name: c.column_name,
      type: c.character_maximum_length
        ? `${c.data_type}(${c.character_maximum_length})`
        : c.data_type,
      nullable: c.is_nullable === "YES",
      defaultValue: c.column_default,
    };
    if (extra?.comment) column.comment = extra.comment;
    if (extra?.enumValues) column.enumValues = extra.enumValues;
    return column;
  });
}

interface PostgresColumnDetail {
  comment?: string;
  enumValues?: string[];
}

/**
 * What `information_schema.columns` does not carry: the column's comment, the labels of an enum
 * type, and the values a single-column CHECK restricts it to. An enum type's labels win over a
 * CHECK on the same column, since the type is what the database actually enforces first.
 */
async function getPostgresColumnDetails(
  connection: AnyKysely,
  schema: string,
  table: string
): Promise<Map<string, PostgresColumnDetail>> {
  const { rows: catalogue } = await kyselySql`
    SELECT
      a.attname::text AS column_name,
      col_description(a.attrelid, a.attnum) AS comment,
      (
        SELECT array_agg(e.enumlabel::text ORDER BY e.enumsortorder)
        FROM pg_enum e
        WHERE e.enumtypid = a.atttypid
      ) AS enum_labels
    FROM pg_attribute a
    JOIN pg_class c ON c.oid = a.attrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = ${schema}
    AND c.relname = ${table}
    AND a.attnum > 0
    AND NOT a.attisdropped
  `.execute(connection);

  const { rows: checks } = await kyselySql`
    SELECT
      a.attname::text AS column_name,
      pg_get_constraintdef(con.oid) AS definition
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_attribute a ON a.attrelid = con.conrelid AND a.attnum = con.conkey[1]
    WHERE con.contype = 'c'
    AND array_length(con.conkey, 1) = 1
    AND n.nspname = ${schema}
    AND c.relname = ${table}
  `.execute(connection);

  const details = new Map<string, PostgresColumnDetail>();
  for (const row of catalogue as Array<{
    column_name: string;
    comment: string | null;
    enum_labels: string[] | null;
  }>) {
    const detail: PostgresColumnDetail = {};
    if (row.comment?.trim()) detail.comment = row.comment.trim();
    if (row.enum_labels && row.enum_labels.length > 0) detail.enumValues = row.enum_labels;
    details.set(row.column_name, detail);
  }
  for (const row of checks as Array<{ column_name: string; definition: string }>) {
    const detail = details.get(row.column_name);
    if (!detail || detail.enumValues) continue;
    const values = parsePostgresCheckValues(row.definition, row.column_name);
    if (values) detail.enumValues = values;
  }
  return details;
}

async function getPostgresPrimaryKey(
  connection: AnyKysely,
  schema: string,
  table: string
): Promise<string[]> {
  const { rows } = await kyselySql`
    SELECT a.attname
    FROM pg_index i
    JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey)
    JOIN pg_class c ON c.oid = i.indrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE i.indisprimary
    AND n.nspname = ${schema}
    AND c.relname = ${table}
  `.execute(connection);

  return (rows as Array<{ attname: string }>).map((r) => r.attname);
}

async function getPostgresForeignKeys(
  connection: AnyKysely,
  schema: string,
  table: string
): Promise<ForeignKeyInfo[]> {
  const { rows } = await kyselySql`
    SELECT
      kcu.column_name,
      ccu.table_name AS referenced_table,
      ccu.column_name AS referenced_column
    FROM information_schema.table_constraints AS tc
    JOIN information_schema.key_column_usage AS kcu
      ON tc.constraint_name = kcu.constraint_name
    JOIN information_schema.constraint_column_usage AS ccu
      ON ccu.constraint_name = tc.constraint_name
    WHERE tc.constraint_type = 'FOREIGN KEY'
    AND tc.table_schema = ${schema}
    AND tc.table_name = ${table}
  `.execute(connection);

  return (
    rows as Array<{ column_name: string; referenced_table: string; referenced_column: string }>
  ).map((r) => ({
    column: r.column_name,
    referencedTable: r.referenced_table,
    referencedColumn: r.referenced_column,
  }));
}

async function getPostgresIndexes(
  connection: AnyKysely,
  schema: string,
  table: string
): Promise<IndexInfo[]> {
  const { rows } = await kyselySql`
    SELECT
      i.relname as index_name,
      ix.indisunique as is_unique,
      (ix.indpred IS NOT NULL OR ix.indexprs IS NOT NULL) as partial,
      array_agg(a.attname::text ORDER BY array_position(ix.indkey, a.attnum)) as columns
    FROM pg_index ix
    JOIN pg_class t ON t.oid = ix.indrelid
    JOIN pg_class i ON i.oid = ix.indexrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(ix.indkey)
    WHERE n.nspname = ${schema}
    AND t.relname = ${table}
    AND NOT ix.indisprimary
    GROUP BY i.relname, ix.indisunique, ix.indpred IS NOT NULL OR ix.indexprs IS NOT NULL
  `.execute(connection);

  return (
    rows as Array<{ index_name: string; is_unique: boolean; partial: boolean; columns: string[] }>
  ).map((r) => ({
    name: r.index_name,
    columns: r.columns,
    unique: r.is_unique,
    partial: r.partial,
  }));
}

async function introspectMySQL(
  connection: AnyKysely,
  _addLog: (msg: string) => void
): Promise<SchemaInfo> {
  const { rows: tables } = await kyselySql
    .raw(
      `
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = DATABASE()
    AND table_type = 'BASE TABLE'
  `
    )
    .execute(connection);

  const { rows: views } = await kyselySql
    .raw(
      `
    SELECT table_name, view_definition
    FROM information_schema.views
    WHERE table_schema = DATABASE()
  `
    )
    .execute(connection);

  const tableInfos: TableInfo[] = await Promise.all(
    (tables as Array<{ table_name: string }>).map(async (t) => {
      const columns = await getMySQLColumns(connection, t.table_name);
      const indexes = await getMySQLUniqueColumns(connection, t.table_name);
      return {
        name: t.table_name,
        columns: markUniqueColumns(columns, indexes),
        indexes,
      };
    })
  );

  const viewInfos: ViewInfo[] = (
    views as Array<{ table_name: string; view_definition: string }>
  ).map((v) => ({
    name: v.table_name,
    columns: [],
    definition: v.view_definition,
  }));

  return { tables: tableInfos, views: viewInfos };
}

async function getMySQLColumns(connection: AnyKysely, table: string): Promise<ColumnSchema[]> {
  const { rows } = await kyselySql`DESCRIBE ${kyselySql.raw(table)}`.execute(connection);
  const { rows: commentRows } = await kyselySql`
    SELECT column_name AS column_name, column_comment AS column_comment
    FROM information_schema.columns
    WHERE table_schema = DATABASE() AND table_name = ${table}
  `.execute(connection);
  const comments = new Map(
    (commentRows as Array<{ column_name: string; column_comment: string }>).map((r) => [
      r.column_name,
      r.column_comment,
    ])
  );

  return (
    rows as Array<{
      Field: string;
      Type: string;
      Null: string;
      Default: string | null;
      Key: string;
    }>
  ).map((c) => {
    const column: ColumnSchema = {
      name: c.Field,
      type: c.Type,
      nullable: c.Null === "YES",
      defaultValue: c.Default,
      isPrimaryKey: c.Key === "PRI",
    };
    const enumValues = parseMySqlEnum(c.Type);
    if (enumValues) column.enumValues = enumValues;
    const comment = comments.get(c.Field)?.trim();
    if (comment) column.comment = comment;
    return column;
  });
}

/**
 * Columns that a single-column, non-partial unique index covers. MySQL's `DESCRIBE` marks `UNI`
 * on the first column of a composite unique index too, so the answer comes from
 * `information_schema.statistics`, counting the columns of each unique index.
 */
async function getMySQLUniqueColumns(connection: AnyKysely, table: string): Promise<IndexInfo[]> {
  const { rows } = await kyselySql`
    SELECT index_name AS index_name, column_name AS column_name, seq_in_index AS seq
    FROM information_schema.statistics
    WHERE table_schema = DATABASE() AND table_name = ${table}
    AND non_unique = 0 AND index_name <> 'PRIMARY'
    ORDER BY index_name, seq_in_index
  `.execute(connection);
  const byIndex = new Map<string, string[]>();
  for (const r of rows as Array<{ index_name: string; column_name: string | null }>) {
    if (!r.column_name) continue;
    byIndex.set(r.index_name, [...(byIndex.get(r.index_name) ?? []), r.column_name]);
  }
  return [...byIndex].map(([name, columns]) => ({ name, columns, unique: true }));
}

async function introspectSQLite(
  connection: AnyKysely,
  addLog: (msg: string) => void
): Promise<SchemaInfo> {
  addLog("Starting SQLite schema introspection");

  try {
    await kyselySql.raw("SELECT 1").execute(connection);
    addLog("Database connection test successful");
  } catch (error) {
    addLog(`SQLite connection test failed: ${error}`);
    return { tables: [], views: [] };
  }

  const { rows: tableRows } = await kyselySql
    .raw(
      `
    SELECT name FROM sqlite_master
    WHERE type = 'table'
    AND name NOT LIKE 'sqlite_%'
    ORDER BY name
  `
    )
    .execute(connection);

  const { rows: viewRows } = await kyselySql
    .raw(
      `
    SELECT name, sql FROM sqlite_master
    WHERE type = 'view'
    ORDER BY name
  `
    )
    .execute(connection);

  const tableList = tableRows as Array<{ name: string }>;
  const viewList = viewRows as Array<{ name: string; sql: string }>;

  addLog(`Found ${tableList.length} tables, ${viewList.length} views`);

  const tableInfos: TableInfo[] = await Promise.all(
    tableList.map(async (t) => {
      addLog(`Processing table: ${t.name}`);
      const columns = await getSQLiteColumns(connection, t.name, addLog);
      return { name: t.name, columns };
    })
  );

  const viewInfos: ViewInfo[] = viewList.map((v) => ({
    name: v.name,
    columns: [],
    definition: v.sql,
  }));

  addLog(`Schema introspection complete: ${tableInfos.length} tables, ${viewInfos.length} views`);

  return { tables: tableInfos, views: viewInfos };
}

async function getSQLiteColumns(
  connection: AnyKysely,
  table: string,
  addLog: (msg: string) => void
): Promise<ColumnSchema[]> {
  addLog(`Fetching columns for table: ${table}`);

  const { rows } = await kyselySql`PRAGMA table_info(${kyselySql.raw(table)})`.execute(connection);

  addLog(`Found ${rows.length} columns for table: ${table}`);

  return (
    rows as Array<{
      name: string;
      type: string;
      notnull: number;
      dflt_value: string | null;
      pk: number;
    }>
  ).map((c) => ({
    name: c.name,
    type: c.type || "ANY",
    nullable: c.notnull === 0,
    defaultValue: c.dflt_value,
    isPrimaryKey: c.pk === 1,
  }));
}

async function introspectMSSQL(
  connection: AnyKysely,
  _addLog: (msg: string) => void
): Promise<SchemaInfo> {
  const { rows: tables } = await kyselySql
    .raw(
      `
    SELECT table_name, table_schema
    FROM information_schema.tables
    WHERE table_type = 'BASE TABLE'
    ORDER BY table_name
  `
    )
    .execute(connection);

  const { rows: views } = await kyselySql
    .raw(
      `
    SELECT table_name, table_schema, view_definition
    FROM information_schema.views
    ORDER BY table_name
  `
    )
    .execute(connection);

  const tableInfos: TableInfo[] = await Promise.all(
    (tables as Array<{ table_name: string; table_schema: string }>).map(async (t) => {
      const columns = await getMSSQLColumns(connection, t.table_schema, t.table_name);
      return {
        name: t.table_name,
        schema: t.table_schema,
        columns,
      };
    })
  );

  const viewInfos: ViewInfo[] = (
    views as Array<{
      table_name: string;
      table_schema: string;
      view_definition: string;
    }>
  ).map((v) => ({
    name: v.table_name,
    schema: v.table_schema,
    columns: [],
    definition: v.view_definition,
  }));

  return { tables: tableInfos, views: viewInfos };
}

async function getMSSQLColumns(
  connection: AnyKysely,
  schema: string,
  table: string
): Promise<ColumnSchema[]> {
  const { rows } = await kyselySql`
    SELECT
      column_name,
      data_type,
      is_nullable,
      column_default,
      character_maximum_length
    FROM information_schema.columns
    WHERE table_schema = ${schema} AND table_name = ${table}
    ORDER BY ordinal_position
  `.execute(connection);

  return (
    rows as Array<{
      column_name: string;
      data_type: string;
      is_nullable: string;
      column_default: string | null;
      character_maximum_length: number | null;
    }>
  ).map((c) => ({
    name: c.column_name,
    type: c.character_maximum_length
      ? `${c.data_type}(${c.character_maximum_length})`
      : c.data_type,
    nullable: c.is_nullable === "YES",
    defaultValue: c.column_default,
  }));
}

async function introspectGeneric(
  _connection: AnyKysely,
  _addLog: (msg: string) => void
): Promise<SchemaInfo> {
  return { tables: [], views: [] };
}
