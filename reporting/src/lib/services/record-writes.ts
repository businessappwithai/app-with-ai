/**
 * Writing records into an ingested entity: the one path the record screen and the `record.*`
 * agent capabilities share (report §4.5).
 *
 * Who may write is three questions, asked on every call, so a setting changed since a capability
 * was listed stops the next write:
 *
 *   1. May this data source be written at all? A generated application's database never may: its
 *      rules, record lifecycle, field logic and optimistic locking are enforced by the
 *      application's API and not by its tables, so an INSERT from here would skip every one of
 *      them. Any other source is off until an administrator sets `agent_writes`.
 *   2. Does this caller hold a data-source grant that covers the operation (`insert`, `update`,
 *      `delete`) on this entity? A grant limited to some rows or columns is honoured as far as it
 *      can be: a row filter is refused (it is a SQL fragment written for the read paths), and a
 *      column list limits which columns may be named.
 *   3. Is the body valid? It is checked against the entity's dictionary (`buildWriteSchema`) and
 *      what is written is the checked output, never the request.
 *
 * A refusal says which of the three it was and never repeats a value.
 */

import { buildWriteSchema, type WriteMode } from "@/lib/agent/entity-write-schema";
import { isSystemManaged, loadEntityDictionary, mapDataType } from "@/lib/agent/entity-schema";
import { getDb } from "@/lib/db/config";
import { getConnection } from "@/lib/db/connection-manager";
import { appError } from "@/lib/errors/app-error";
import { EntityService } from "@/lib/metadata/entity-service";
import { checkEntityAccess, type EntityOperation } from "@/lib/permissions/ds-rbac";
import { assertPermission } from "@/lib/permissions/resource-guard";
import type { DataSource, MetadataEntityWithFields } from "@/types/database";
import { accessSubject, type OfferedEntity, RECORD_READ, type RecordRow, tableRef } from "./records";
import { audit, type ServiceCall } from "./service-call";

const NOT_AVAILABLE = "That record type is not available";

export type WriteOperation = Extract<EntityOperation, "insert" | "update" | "delete">;
type AgentWrites = NonNullable<DataSource["agent_writes"]>;

/** Why a data source refuses a write, or null when its own settings allow it. */
export function writeRefusal(
  dataSource: Pick<DataSource, "name" | "agent_writes" | "is_generated_application">,
  operation: WriteOperation
): string | null {
  if (dataSource.is_generated_application) {
    return `"${dataSource.name}" is a generated application's database. Create and change its records through the application itself (its own MCP endpoint, /api/mcp), which enforces its rules and record lifecycle.`;
  }
  const mode: AgentWrites = dataSource.agent_writes ?? "none";
  if (mode === "none") {
    return `Writing records is off for "${dataSource.name}". An administrator can turn it on for this data source.`;
  }
  if (operation === "delete" && mode !== "all") {
    return `"${dataSource.name}" allows inserts and updates but not deletes.`;
  }
  return null;
}

/** Whether a data source's own settings could allow `operation`, for listing capabilities. */
export function writesAllowed(
  dataSource: Pick<DataSource, "name" | "agent_writes" | "is_generated_application">,
  operation: WriteOperation
): boolean {
  return writeRefusal(dataSource, operation) === null;
}

interface WriteTarget {
  entity: MetadataEntityWithFields;
  dataSource: DataSource;
  /** The columns the grant lets the caller name; null when it names no restriction. */
  columns: ReadonlySet<string> | null;
  primaryKey: MetadataEntityWithFields["fields"][number] | null;
}

async function loadWriteTarget(
  call: ServiceCall,
  entityId: string,
  operation: WriteOperation,
  dataSourceId?: string
): Promise<WriteTarget> {
  assertPermission(call.actor, RECORD_READ.resource, RECORD_READ.action);

  const entity = await EntityService.getById(entityId);
  if (!entity || !entity.is_active || entity.is_hidden) {
    throw appError("NOT_FOUND", { message: NOT_AVAILABLE });
  }
  if (dataSourceId && entity.data_source_id !== dataSourceId) {
    throw appError("NOT_FOUND", { message: NOT_AVAILABLE });
  }

  const dataSource = (await getDb()
    .selectFrom("data_sources")
    .selectAll()
    .where("id", "=", entity.data_source_id)
    .where("is_deleted", "=", false)
    .executeTakeFirst()) as DataSource | undefined;
  if (!dataSource?.is_active) throw appError("NOT_FOUND", { message: NOT_AVAILABLE });

  const refusal = writeRefusal(dataSource, operation);
  if (refusal) throw appError("FORBIDDEN", { message: refusal });

  if (entity.entity_type === "view") {
    throw appError("VALIDATION_ERROR", {
      message: `${entity.entity_name} is a view; its records cannot be written`,
    });
  }

  const [access] = await checkEntityAccess(
    call.actor.id,
    dataSource.id,
    [accessSubject(entity.entity_name)],
    operation
  );
  if (!access?.hasAccess) {
    throw appError("FORBIDDEN", {
      message: `You may not ${operation} ${entity.entity_name} records`,
    });
  }
  if (access.rowFilter) {
    throw appError("FORBIDDEN", {
      message: `Your access to ${entity.entity_name} is limited to some rows, which writes cannot honour yet`,
    });
  }

  const keys = entity.fields.filter((field) => field.is_primary_key);
  return {
    entity,
    dataSource,
    columns: access.columnRestrictions?.length ? new Set(access.columnRestrictions) : null,
    primaryKey: keys.length === 1 ? (keys[0] ?? null) : null,
  };
}

async function parseBody(
  entityId: string,
  mode: WriteMode,
  body: unknown,
  columns: ReadonlySet<string> | null,
  entityName: string
): Promise<Record<string, unknown>> {
  const dictionary = await loadEntityDictionary(entityId);
  if (!dictionary) throw appError("NOT_FOUND", { message: NOT_AVAILABLE });
  const parsed = buildWriteSchema(dictionary, mode, columns).safeParse(body);
  if (parsed.success) return parsed.data as Record<string, unknown>;
  const problems = parsed.error.issues.map((issue) => {
    const field = issue.path.join(".");
    if (issue.code === "unrecognized_keys") {
      return `${(issue as { keys: string[] }).keys.join(", ")}: not a column you may set`;
    }
    return field ? `${field}: ${issue.message}` : issue.message;
  });
  throw appError("VALIDATION_ERROR", {
    message: `${entityName} was not written. ${problems.join("; ")}`,
  });
}

/**
 * The record screen sends back the whole record it loaded, key and audit columns included. Those
 * are never written from here, so the screen's route drops them and keeps the rest; the service
 * itself stays strict, which is what an agent is held to.
 */
export async function withoutSystemColumns(entityId: string, body: unknown): Promise<unknown> {
  if (typeof body !== "object" || body === null || Array.isArray(body)) return body;
  const dictionary = await loadEntityDictionary(entityId);
  if (!dictionary) return body;
  const system = new Set(dictionary.fields.filter(isSystemManaged).map((field) => field.name));
  return Object.fromEntries(Object.entries(body).filter(([name]) => !system.has(name)));
}

function keyValue(target: WriteTarget, id: string): string | number {
  const { primaryKey, entity } = target;
  if (!primaryKey) {
    throw appError("VALIDATION_ERROR", {
      message: `${entity.entity_name} has no single primary key, so a record cannot be addressed by id`,
    });
  }
  const kind = mapDataType(primaryKey.data_type).type;
  if (kind !== "integer" && kind !== "number") return id;
  const number = Number(id);
  if (!Number.isFinite(number)) {
    throw appError("VALIDATION_ERROR", { message: `"${id}" is not a valid ${primaryKey.field_name}` });
  }
  return number;
}

/** What a response may carry: the columns the caller may read, from a row the write returned. */
function readable(row: RecordRow, columns: ReadonlySet<string> | null): RecordRow {
  if (!columns) return row;
  return Object.fromEntries(Object.entries(row).filter(([name]) => columns.has(name)));
}

export async function createRecord(
  call: ServiceCall,
  entityId: string,
  body: unknown,
  options: { dataSourceId?: string } = {}
): Promise<RecordRow> {
  const target = await loadWriteTarget(call, entityId, "insert", options.dataSourceId);
  const values = await parseBody(entityId, "create", body, target.columns, target.entity.entity_name);

  const connection = await getConnection(target.dataSource);
  const row = (await connection
    .insertInto(tableRef(target.entity))
    .values(values)
    .returningAll()
    .executeTakeFirstOrThrow()) as RecordRow;

  const key = target.primaryKey ? row[target.primaryKey.field_name] : undefined;
  await audit(call, {
    action: "create",
    resourceType: "metadata_entity",
    resourceId: target.entity.id,
    details: {
      operation: "record.create",
      entity: target.entity.entity_name,
      record: key === undefined ? undefined : String(key),
      fields: Object.keys(values),
    },
  });
  return readable(row, target.columns);
}

export async function updateRecord(
  call: ServiceCall,
  entityId: string,
  id: string,
  body: unknown,
  options: { dataSourceId?: string } = {}
): Promise<RecordRow> {
  const target = await loadWriteTarget(call, entityId, "update", options.dataSourceId);
  const key = keyValue(target, id);
  const values = await parseBody(entityId, "update", body, target.columns, target.entity.entity_name);

  const connection = await getConnection(target.dataSource);
  const row = (await connection
    .updateTable(tableRef(target.entity))
    .set(values)
    .where(target.primaryKey!.field_name, "=", key)
    .returningAll()
    .executeTakeFirst()) as RecordRow | undefined;
  if (!row) {
    throw appError("NOT_FOUND", { message: `${target.entity.entity_name} ${id} was not found` });
  }

  await audit(call, {
    action: "update",
    resourceType: "metadata_entity",
    resourceId: target.entity.id,
    details: {
      operation: "record.update",
      entity: target.entity.entity_name,
      record: id,
      fields: Object.keys(values),
    },
  });
  return readable(row, target.columns);
}

export async function deleteRecord(
  call: ServiceCall,
  entityId: string,
  id: string,
  options: { dataSourceId?: string } = {}
): Promise<{ deleted: true; id: string }> {
  const target = await loadWriteTarget(call, entityId, "delete", options.dataSourceId);
  const key = keyValue(target, id);

  const connection = await getConnection(target.dataSource);
  const result = await connection
    .deleteFrom(tableRef(target.entity))
    .where(target.primaryKey!.field_name, "=", key)
    .executeTakeFirst();
  if (Number(result?.numDeletedRows ?? 0) === 0) {
    throw appError("NOT_FOUND", { message: `${target.entity.entity_name} ${id} was not found` });
  }

  await audit(call, {
    action: "delete",
    resourceType: "metadata_entity",
    resourceId: target.entity.id,
    details: { operation: "record.delete", entity: target.entity.entity_name, record: id },
  });
  return { deleted: true, id };
}

const OPERATIONS: readonly WriteOperation[] = ["insert", "update", "delete"];

export interface WritableEntity {
  entity: OfferedEntity;
  /** The operations the data source allows and the caller's grants cover, in a fixed order. */
  operations: WriteOperation[];
}

/**
 * The tables this caller could write right now: in a data source whose settings allow a write
 * and under a grant that covers it, with no row filter. Asked when capabilities are listed, and
 * asked again by the service when one is called.
 */
export async function writableEntities(
  actor: ServiceCall["actor"],
  dataSourceIds: readonly string[]
): Promise<WritableEntity[]> {
  if (dataSourceIds.length === 0) return [];
  const db = getDb();
  const headers = await db
    .selectFrom("metadata_entity_header")
    .innerJoin("data_sources", "data_sources.id", "metadata_entity_header.data_source_id")
    .select([
      "metadata_entity_header.id as id",
      "metadata_entity_header.entity_name as name",
      "metadata_entity_header.entity_schema as schema",
      "metadata_entity_header.data_source_id as dataSourceId",
      "data_sources.name as dataSourceName",
      "data_sources.agent_writes as agentWrites",
      "data_sources.is_generated_application as isGeneratedApplication",
    ])
    .where("metadata_entity_header.data_source_id", "in", [...dataSourceIds])
    .where("metadata_entity_header.is_active", "=", true)
    .where("metadata_entity_header.is_hidden", "=", false)
    .where("metadata_entity_header.entity_type", "=", "table")
    .where("data_sources.is_deleted", "=", false)
    .where("data_sources.is_active", "=", true)
    .where("data_sources.is_generated_application", "=", false)
    .where("data_sources.agent_writes", "<>", "none")
    .orderBy("data_sources.name")
    .orderBy("metadata_entity_header.entity_name")
    .execute();

  const writable: WritableEntity[] = [];
  for (const dataSourceId of dataSourceIds) {
    const own = headers.filter((h) => h.dataSourceId === dataSourceId);
    const first = own[0];
    if (!first) continue;
    const allowedHere = OPERATIONS.filter((operation) =>
      writesAllowed(
        {
          name: first.dataSourceName,
          agent_writes: first.agentWrites,
          is_generated_application: first.isGeneratedApplication,
        },
        operation
      )
    );
    const covered = new Map<WriteOperation, Awaited<ReturnType<typeof checkEntityAccess>>>();
    for (const operation of allowedHere) {
      covered.set(
        operation,
        await checkEntityAccess(
          actor.id,
          dataSourceId,
          own.map((h) => accessSubject(h.name)),
          operation
        )
      );
    }
    own.forEach((header, index) => {
      const operations = allowedHere.filter((operation) => {
        const access = covered.get(operation)?.[index];
        return access?.hasAccess === true && !access.rowFilter;
      });
      if (operations.length === 0) return;
      writable.push({
        entity: {
          id: header.id,
          name: header.name,
          schema: header.schema,
          dataSourceId: header.dataSourceId,
          dataSourceName: header.dataSourceName,
          type: "table",
        },
        operations,
      });
    });
  }
  return writable;
}
