/**
 * Saved queries: the one implementation behind `GET`/`POST /api/queries`,
 * `POST /api/queries/:id/execute` and the `query.*` agent capabilities.
 *
 * A saved query is SQL something else runs later, so it is checked as strictly when it is
 * saved as the SQL editor checks what it runs — one read-only statement, every table one the
 * caller may read — and checked again when it is run, because the person running it is often
 * not the person who saved it and permissions change in between.
 *
 * See `service-call.ts` for why the checks are here rather than in each caller.
 */

import { sql as kyselySql, type ExpressionBuilder, type Selectable } from "kysely";
import { v4 as uuidv4 } from "uuid";
import { getDb } from "@/lib/db/config";
import type { Database, SavedQueriesTable } from "@/lib/db/kysely-db";
import { appError } from "@/lib/errors/app-error";
import { createLogger } from "@/lib/logging/logger";
import { validateQueryAccess } from "@/lib/permissions/query-access-validator";
import { assertPermission } from "@/lib/permissions/resource-guard";
import { isReadOnlyQuery } from "@/lib/sql/validator";
import { AUDIT_ACTIONS } from "@/types/actions";
import { LOG_COMPONENTS } from "@/types/components";
import type { DataSource, User } from "@/types/database";
import { audit, type PageRequest, type ServiceCall } from "./service-call";

export type SavedQueryRow = Selectable<SavedQueriesTable>;

/** The most rows a run returns when the statement names no `LIMIT` of its own. */
export const SAVED_QUERY_RUN_LIMIT = 1000;

const NOT_FOUND = "Query not found";

export interface ListSavedQueriesRequest extends PageRequest {
  /** Matched against the name, the description and the data source's name. */
  search?: string;
}

export interface SavedQueryPage {
  items: SavedQueryRow[];
  meta: { total: number; page: number; pageSize: number };
}

export interface CreateSavedQueryFields {
  name: string;
  description?: string;
  dataSourceId: string;
  sqlContent: string;
}

export interface SavedQueryResult {
  rows: Record<string, unknown>[];
  columns: string[];
  rowCount: number;
}

function logger() {
  return createLogger({ component: LOG_COMPONENTS.SAVED_QUERIES_API });
}

export async function listSavedQueries(
  call: ServiceCall,
  request: ListSavedQueriesRequest
): Promise<SavedQueryPage> {
  assertPermission(call.actor, "query", "view");
  const search = (request.search ?? "").trim();
  const like = `%${search}%`;
  const db = getDb();

  // The data source's name is reachable from the search because the browser-side filter this
  // replaced matched on it too.
  const matches = (eb: ExpressionBuilder<Database, "saved_queries">) =>
    eb.or([
      eb("name", "ilike", like),
      eb("description", "ilike", like),
      eb.exists(
        eb
          .selectFrom("data_sources")
          .select("data_sources.id")
          .whereRef("data_sources.id", "=", "saved_queries.data_source_id")
          .where("data_sources.name", "ilike", like)
      ),
    ]);

  let rowsQuery = db
    .selectFrom("saved_queries")
    .selectAll()
    .orderBy("created_at", "desc")
    // A tie-breaker: rows seeded together share a timestamp, and without one the order of equal
    // rows is not stable between pages, so offset pagination skips some and repeats others.
    .orderBy("id", "desc")
    .limit(request.pageSize)
    .offset(request.page * request.pageSize);
  let countQuery = db.selectFrom("saved_queries").select(db.fn.count<number>("id").as("count"));
  if (search) {
    rowsQuery = rowsQuery.where(matches);
    countQuery = countQuery.where(matches);
  }

  const items = await rowsQuery.execute();
  const total = Number((await countQuery.executeTakeFirstOrThrow()).count);

  logger().info("Queries list retrieved", {
    userId: call.actor.id,
    email: call.actor.email,
    userName: call.actor.name,
    queriesCount: items.length,
    action: AUDIT_ACTIONS.QUERIES.LIST_RETRIEVED,
    timestamp: new Date().toISOString(),
  });

  return { items, meta: { total, page: request.page, pageSize: request.pageSize } };
}

export async function getSavedQuery(call: ServiceCall, id: string): Promise<SavedQueryRow> {
  assertPermission(call.actor, "query", "view");
  const query = await getDb()
    .selectFrom("saved_queries")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();
  if (!query) throw appError("NOT_FOUND", { message: NOT_FOUND });
  return query;
}

export async function createSavedQuery(
  call: ServiceCall,
  fields: CreateSavedQueryFields
): Promise<{ id: string }> {
  assertPermission(call.actor, "query", "create");
  const log = logger();
  const startTime = Date.now();

  if (!isReadOnlyQuery(fields.sqlContent)) {
    log.warn("Non-read-only SQL rejected at save time", {
      userId: call.actor.id,
      email: call.actor.email,
      dataSourceId: fields.dataSourceId,
      sqlPreview: fields.sqlContent.substring(0, 100),
      timestamp: new Date().toISOString(),
    });
    throw appError("FORBIDDEN", {
      message: "A saved query must be a single SELECT, WITH, EXPLAIN, SHOW or DESCRIBE statement.",
    });
  }

  const access = await validateQueryAccess(
    call.actor as unknown as User,
    fields.sqlContent,
    fields.dataSourceId
  );
  if (!access.allowed) {
    log.warn("Query save denied by entity access rules", {
      userId: call.actor.id,
      email: call.actor.email,
      dataSourceId: fields.dataSourceId,
      deniedTables: access.deniedTables,
      reason: access.reason,
      timestamp: new Date().toISOString(),
    });
    throw appError("FORBIDDEN", {
      message: access.reason || "You do not have access to every table in this query",
    });
  }

  const id = uuidv4();
  log.info("Query creation started", {
    userId: call.actor.id,
    email: call.actor.email,
    queryName: fields.name,
    dataSourceId: fields.dataSourceId,
    action: AUDIT_ACTIONS.QUERIES.CREATE_STARTED,
    timestamp: new Date().toISOString(),
  });

  const now = new Date().toISOString();
  await getDb()
    .insertInto("saved_queries")
    .values({
      id,
      created_by: call.actor.id,
      is_validated: false,
      name: fields.name,
      description: fields.description || null,
      data_source_id: fields.dataSourceId,
      sql_content: fields.sqlContent,
      created_at: now,
      updated_at: now,
    })
    .execute();

  log.info("Query created successfully", {
    userId: call.actor.id,
    email: call.actor.email,
    userName: call.actor.name,
    queryId: id,
    queryName: fields.name,
    dataSourceId: fields.dataSourceId,
    sqlLength: fields.sqlContent.length,
    description: fields.description,
    action: AUDIT_ACTIONS.QUERIES.CREATE_SUCCESS,
    executionTime: Date.now() - startTime,
    timestamp: new Date().toISOString(),
  });

  // The REST route has never written an audit row for a saved query; an agent's is written,
  // so that a row written by an agent always says so.
  if (call.origin) {
    await audit(call, {
      action: "create",
      resourceType: "query",
      resourceId: id,
      details: { name: fields.name, dataSourceId: fields.dataSourceId },
    });
  }
  return { id };
}

/**
 * Run a saved query for the caller, as `POST /api/queries/:id/execute` does: the statement must
 * still be one read-only statement, the caller must be able to read every table it names on
 * its data source now, and the data source must be active. At most `SAVED_QUERY_RUN_LIMIT` rows
 * come back when the statement sets no limit of its own.
 */
export async function runSavedQuery(call: ServiceCall, id: string): Promise<SavedQueryResult> {
  const db = getDb();
  const query = await db
    .selectFrom("saved_queries")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();
  if (!query) throw appError("NOT_FOUND", { message: NOT_FOUND });

  const dataSource = await db
    .selectFrom("data_sources")
    .selectAll()
    .where("id", "=", query.data_source_id)
    .where("is_active", "=", true)
    .executeTakeFirst();
  if (!dataSource) throw appError("NOT_FOUND", { message: "Data source not found or inactive" });

  // Both repeated here rather than trusted from save time: rows predate the save-time check,
  // `sql_content` is an ordinary column, and permissions change.
  if (!isReadOnlyQuery(query.sql_content)) {
    throw appError("FORBIDDEN", {
      message: "This saved query is not a single read-only statement and was not run.",
    });
  }
  const access = await validateQueryAccess(
    call.actor as unknown as User,
    query.sql_content,
    query.data_source_id
  );
  if (!access.allowed) {
    throw appError("FORBIDDEN", {
      message: access.reason || "You do not have access to every table in this query",
    });
  }

  const { getConnection } = await import("@/lib/db/connection-manager");
  const connection = await getConnection(dataSource as unknown as DataSource);
  const statement = query.sql_content.trim().replace(/;$/, "");
  const sqlToRun = /\bLIMIT\s+\d+/i.test(statement)
    ? statement
    : `${statement} LIMIT ${SAVED_QUERY_RUN_LIMIT}`;
  const { rows } = await kyselySql.raw(sqlToRun).execute(connection);
  const typedRows = rows as Record<string, unknown>[];
  const columns = typedRows.length > 0 ? Object.keys(typedRows[0] ?? {}) : [];

  if (call.origin) {
    await audit(call, {
      action: "execute",
      resourceType: "query",
      resourceId: id,
      details: { rowCount: typedRows.length },
    });
  }
  return { rows: typedRows, columns, rowCount: typedRows.length };
}
