/**
 * A time limit on one statement, enforced by the database that runs it.
 *
 * A timer in this process cannot stop a query: the promise would settle while the database kept
 * working, holding a pooled connection and the locks it took. So each dialect is asked to stop the
 * statement itself:
 *
 *   - PostgreSQL: `statement_timeout`, set for one transaction with `set_config(…, true)`, so the
 *     pooled connection goes back with its own setting untouched.
 *   - MySQL: `max_execution_time` on the session for the one statement, then put back. It applies
 *     to SELECT, which is all a query run through here may be.
 *   - SQLite runs in this process and has no statement limit; the statement runs unbounded, which
 *     on a local file is bounded by the file.
 */

import { sql, type QueryResult } from "kysely";
import type { DynamicKysely } from "@/lib/db/dynamic-database";
import type { DatabaseClientType } from "@/types/database";

/**
 * The narrowest limit, and the widest an interactive caller may ask for, in milliseconds. A
 * background job states its own ceiling (`maxMs`), set by its operator rather than its caller.
 */
export const QUERY_TIMEOUT_MIN_MS = 1_000;
export const QUERY_TIMEOUT_MAX_MS = 120_000;

export function clampQueryTimeout(ms: number, maxMs: number = QUERY_TIMEOUT_MAX_MS): number {
  if (!Number.isFinite(ms)) return maxMs;
  return Math.min(maxMs, Math.max(QUERY_TIMEOUT_MIN_MS, Math.round(ms)));
}

export async function executeWithTimeout<Row>(
  connection: DynamicKysely,
  clientType: DatabaseClientType,
  statement: string,
  timeoutMs: number,
  options: { maxMs?: number } = {}
): Promise<QueryResult<Row>> {
  const limit = clampQueryTimeout(timeoutMs, options.maxMs);
  switch (clientType) {
    case "pg":
      return connection.transaction().execute(async (trx) => {
        await sql`SELECT set_config('statement_timeout', ${String(limit)}, true)`.execute(trx);
        return sql.raw<Row>(statement).execute(trx);
      });
    case "mysql":
      return connection.connection().execute(async (session) => {
        await sql`SET SESSION max_execution_time = ${sql.lit(limit)}`.execute(session);
        try {
          return await sql.raw<Row>(statement).execute(session);
        } finally {
          await sql`SET SESSION max_execution_time = 0`.execute(session);
        }
      });
    default:
      return sql.raw<Row>(statement).execute(connection);
  }
}
