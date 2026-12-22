/**
 * Records in an ingested entity: read-only, for the `record.*` agent capabilities.
 *
 * What an entity is — its table, its columns, whether it is offered at all — comes from the
 * ingest (`metadata_entity_header` / `metadata_entity_field`). Who may read it comes from the
 * data-source roles (`checkEntityAccess`, asked for `select`). Both are asked on every call, so a
 * grant taken away or an entity hidden since the capability was listed stops the next read.
 *
 * A read names the entity's schema and only the columns a grant allows, and it never asks for an
 * editable data source: a generated application's database is registered read-only by design, so
 * there is no write counterpart here at all.
 *
 * A grant that carries a row filter is refused rather than half-applied: the filter is a SQL
 * fragment written for the SQL paths, and ignoring it would disclose the rows it exists to hide.
 */

import { type ExpressionBuilder, sql } from "kysely";
import { isTextColumn, mapDataType } from "@/lib/agent/entity-schema";
import { getDb } from "@/lib/db/config";
import { getConnection } from "@/lib/db/connection-manager";
import type { DynamicDatabase } from "@/lib/db/dynamic-database";
import { appError } from "@/lib/errors/app-error";
import { EntityService } from "@/lib/metadata/entity-service";
import { checkEntityAccess } from "@/lib/permissions/ds-rbac";
import { assertPermission } from "@/lib/permissions/resource-guard";
import type { DataSource, MetadataEntityWithFields } from "@/types/database";
import { audit, type Page, type PageRequest, pageOf, type ServiceCall } from "./service-call";

const NOT_AVAILABLE = "That record type is not available";

/**
 * The role grant that reads records. Reading an entity's rows is what a natural-language question
 * over the same data source does, under the same data-source grants, so it takes the grant that
 * lets a role ask one (`nl_query`) rather than `metadata_entity:view`, which is the grant to edit
 * the dictionary's screens and which none of the pack's reporting roles holds.
 */
export const RECORD_READ = { resource: "nl_query", action: "execute" } as const;

export interface RecordListRequest extends PageRequest {
  /** Matched, case-insensitively where the database allows, against the text columns. */
  search?: string;
  /** A column the caller may read; the primary key when absent. */
  sort?: string;
  order?: "asc" | "desc";
}

export type RecordRow = Record<string, unknown>;

interface Target {
  entity: MetadataEntityWithFields;
  dataSource: DataSource;
  /** The columns this caller may read, in the entity's order. */
  columns: string[];
  primaryKey: MetadataEntityWithFields["fields"][number] | null;
}

/** The entities a caller is offered in one data source: active, shown, and readable by them. */
export interface OfferedEntity {
  id: string;
  name: string;
  schema: string | null;
  dataSourceId: string;
  dataSourceName: string;
  type: "table" | "view";
}

/** Escape what `LIKE` treats as a wildcard, in the dialect's own way. */
export function likePattern(term: string, clientType: string): string {
  if (clientType === "mssql") return `%${term.replace(/[[%_]/g, (c) => `[${c}]`)}%`;
  return `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

/**
 * What a grant is asked about. A grant names the table and, rarely, a schema; the SQL paths ask
 * about the table as written, which is unqualified, so a grant made on the Permissions screen
 * (schema left empty) must match here too. Passing the introspected schema (`public`) would
 * refuse every such grant — found by running it against a real PostgreSQL.
 */
export function accessSubject(name: string) {
  return { name, type: "table" as const };
}

async function loadTarget(call: ServiceCall, entityId: string): Promise<Target> {
  assertPermission(call.actor, RECORD_READ.resource, RECORD_READ.action);

  const entity = await EntityService.getById(entityId);
  if (!entity || !entity.is_active || entity.is_hidden) {
    throw appError("NOT_FOUND", { message: NOT_AVAILABLE });
  }

  const dataSource = (await getDb()
    .selectFrom("data_sources")
    .selectAll()
    .where("id", "=", entity.data_source_id)
    .where("is_deleted", "=", false)
    .executeTakeFirst()) as DataSource | undefined;
  if (!dataSource?.is_active) throw appError("NOT_FOUND", { message: NOT_AVAILABLE });

  const [access] = await checkEntityAccess(
    call.actor.id,
    dataSource.id,
    [accessSubject(entity.entity_name)],
    "select"
  );
  if (!access?.hasAccess) {
    throw appError("FORBIDDEN", { message: `You may not read ${entity.entity_name}` });
  }
  if (access.rowFilter) {
    throw appError("FORBIDDEN", {
      message: `Your access to ${entity.entity_name} is limited to some rows, which agents cannot read yet`,
    });
  }

  const allowed = access.columnRestrictions?.length ? new Set(access.columnRestrictions) : null;
  const fields = [...entity.fields].sort(
    (a, b) =>
      (a.display_order ?? Number.MAX_SAFE_INTEGER) - (b.display_order ?? Number.MAX_SAFE_INTEGER)
  );
  const columns = fields
    .map((field) => field.field_name)
    .filter((name) => !allowed || allowed.has(name));
  if (columns.length === 0) {
    throw appError("FORBIDDEN", {
      message: `You may not read any column of ${entity.entity_name}`,
    });
  }

  const keys = fields.filter((field) => field.is_primary_key);
  return { entity, dataSource, columns, primaryKey: keys.length === 1 ? (keys[0] ?? null) : null };
}

export function tableRef(entity: MetadataEntityWithFields): string {
  return entity.entity_schema
    ? `${entity.entity_schema}.${entity.entity_name}`
    : entity.entity_name;
}

/** One page of an entity's records, with only the columns the caller may read. */
export async function listRecords(
  call: ServiceCall,
  entityId: string,
  request: RecordListRequest
): Promise<Page<RecordRow>> {
  const target = await loadTarget(call, entityId);
  const { entity, dataSource, columns } = target;

  const sort = request.sort ?? target.primaryKey?.field_name ?? columns[0];
  if (!sort || !columns.includes(sort)) {
    throw appError("VALIDATION_ERROR", {
      message: `Cannot sort by "${request.sort}": it is not a column you may read`,
    });
  }

  const term = request.search?.trim();
  const searchable = term
    ? entity.fields.filter(
        (f) =>
          f.is_searchable !== false && columns.includes(f.field_name) && isTextColumn(f.data_type)
      )
    : [];
  if (term && searchable.length === 0) {
    throw appError("VALIDATION_ERROR", {
      message: `${entity.entity_name} has no text column you may search`,
    });
  }

  const connection = await getConnection(dataSource);
  const pattern = term ? likePattern(term, dataSource.client_type) : null;
  const matchesSearch = (eb: ExpressionBuilder<DynamicDatabase, string>) =>
    eb.or(searchable.map((f) => sql<boolean>`${sql.ref(f.field_name)} like ${pattern}`));

  const counted = await connection
    .selectFrom(tableRef(entity))
    .select(sql<number | string>`count(*)`.as("total"))
    .$if(pattern !== null, (qb) => qb.where(matchesSearch))
    .executeTakeFirst();
  const total = Number(counted?.total ?? 0);

  // The primary key breaks ties so a page boundary never repeats or skips a row.
  let query = connection
    .selectFrom(tableRef(entity))
    .select(columns)
    .$if(pattern !== null, (qb) => qb.where(matchesSearch))
    .orderBy(sort, request.order ?? "asc");
  if (
    target.primaryKey &&
    target.primaryKey.field_name !== sort &&
    columns.includes(target.primaryKey.field_name)
  ) {
    query = query.orderBy(target.primaryKey.field_name, "asc");
  }
  const rows = (await query
    .limit(request.pageSize)
    .offset(request.page * request.pageSize)
    .execute()) as RecordRow[];

  await audit(call, {
    action: "view",
    resourceType: "metadata_entity",
    resourceId: entity.id,
    details: { operation: "record.list", entity: entity.entity_name, rows: rows.length },
  });
  return pageOf(rows, total, request);
}

/** One record by primary key; entities with no single-column key have none to address. */
export async function getRecord(
  call: ServiceCall,
  entityId: string,
  id: string
): Promise<RecordRow> {
  const target = await loadTarget(call, entityId);
  const { entity, dataSource, columns, primaryKey } = target;
  if (!primaryKey || !columns.includes(primaryKey.field_name)) {
    throw appError("VALIDATION_ERROR", {
      message: `${entity.entity_name} has no single primary key you may read, so a record cannot be addressed by id`,
    });
  }

  const kind = mapDataType(primaryKey.data_type).type;
  const key = kind === "integer" || kind === "number" ? Number(id) : id;
  if (typeof key === "number" && !Number.isFinite(key)) {
    throw appError("VALIDATION_ERROR", {
      message: `"${id}" is not a valid ${primaryKey.field_name}`,
    });
  }

  const connection = await getConnection(dataSource);
  const row = (await connection
    .selectFrom(tableRef(entity))
    .select(columns)
    .where(primaryKey.field_name, "=", key)
    .executeTakeFirst()) as RecordRow | undefined;
  if (!row) throw appError("NOT_FOUND", { message: `${entity.entity_name} ${id} was not found` });

  await audit(call, {
    action: "view",
    resourceType: "metadata_entity",
    resourceId: entity.id,
    details: { operation: "record.get", entity: entity.entity_name, record: id },
  });
  return row;
}

/**
 * The entities this caller is offered: active, not hidden, in a data source they can use, and
 * granted `select` with no row filter. One access question per data source, not per entity.
 */
export async function offeredEntities(
  actor: ServiceCall["actor"],
  dataSourceIds: readonly string[]
): Promise<OfferedEntity[]> {
  if (dataSourceIds.length === 0) return [];
  const db = getDb();
  const headers = await db
    .selectFrom("metadata_entity_header")
    .innerJoin("data_sources", "data_sources.id", "metadata_entity_header.data_source_id")
    .select([
      "metadata_entity_header.id as id",
      "metadata_entity_header.entity_name as name",
      "metadata_entity_header.entity_schema as schema",
      "metadata_entity_header.entity_type as type",
      "metadata_entity_header.data_source_id as dataSourceId",
      "data_sources.name as dataSourceName",
    ])
    .where("metadata_entity_header.data_source_id", "in", [...dataSourceIds])
    .where("metadata_entity_header.is_active", "=", true)
    .where("metadata_entity_header.is_hidden", "=", false)
    .where("data_sources.is_deleted", "=", false)
    .orderBy("data_sources.name")
    .orderBy("metadata_entity_header.entity_name")
    .execute();

  const offered: OfferedEntity[] = [];
  for (const dataSourceId of dataSourceIds) {
    const own = headers.filter((h) => h.dataSourceId === dataSourceId);
    if (own.length === 0) continue;
    const results = await checkEntityAccess(
      actor.id,
      dataSourceId,
      own.map((h) => accessSubject(h.name)),
      "select"
    );
    own.forEach((header, index) => {
      const access = results[index];
      if (!access?.hasAccess || access.rowFilter) return;
      offered.push({
        id: header.id,
        name: header.name,
        schema: header.schema,
        dataSourceId: header.dataSourceId,
        dataSourceName: header.dataSourceName,
        type: header.type === "view" ? "view" : "table",
      });
    });
  }
  return offered;
}
