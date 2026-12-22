import type { LocalDatabase } from "./database.js";

/**
 * Part II §61–62, §126 — PGlite live queries push local table changes into the UI and the
 * memory manager without polling. Kept behind this helper so callers never touch the PGlite
 * namespace directly (I-1); the returned handle is a plain unsubscribe function.
 */
export interface LiveQueryHandle {
  unsubscribe(): Promise<void>;
}

export async function liveQuery<T>(
  db: LocalDatabase,
  sql: string,
  params: unknown[],
  onRows: (rows: T[]) => void,
): Promise<LiveQueryHandle> {
  const sub = await db.live.query<T>(sql, params, (result) => onRows(result.rows));
  return { unsubscribe: async () => { await sub.unsubscribe(); } };
}
