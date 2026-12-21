/**
 * What the ingest reads out of a database's own declarations, apart from names and types: the
 * values a column is restricted to and the columns that must be unique. Each function here is pure
 * and takes the text or rows a dialect's catalogue returned, so the readings can be held to real
 * catalogue output in tests without a connection.
 */

import type { ColumnSchema, IndexInfo } from "@/types/api";

const QUOTED_LITERAL = /'((?:[^']|'')*)'/g;

/** Every single-quoted literal in `text`, in order, with doubled quotes (`it''s`) undone. */
function quotedLiterals(text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(QUOTED_LITERAL)) {
    out.push((match[1] ?? "").replace(/''/g, "'"));
  }
  return out;
}

/**
 * The values in a MySQL/MariaDB column type such as `enum('a','b','it''s')`; `null` for any other
 * type. `SET(…)` is not an enumeration of single values and is not read.
 */
export function parseMySqlEnum(columnType: string): string[] | null {
  const match = /^enum\s*\((.*)\)\s*$/is.exec(columnType.trim());
  if (!match) return null;
  const values = quotedLiterals(match[1] ?? "");
  return values.length > 0 ? values : null;
}

/**
 * The values a PostgreSQL CHECK constraint restricts one column to, read from
 * `pg_get_constraintdef`. PostgreSQL rewrites `col IN ('a','b')` to
 * `((col)::text = ANY ((ARRAY['a'::character varying, 'b'::character varying])::text[]))`, so the
 * array form is the one to read. Returns `null` when the constraint is anything else — a range,
 * a pattern, a comparison between columns — because those are not a list of values.
 */
export function parsePostgresCheckValues(definition: string, column: string): string[] | null {
  if (!/^\s*CHECK\b/i.test(definition)) return null;
  const quotedColumn = column.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // The constraint must be about this one column: `(col)::text = ANY (…ARRAY[…]…)`.
  const shape = new RegExp(
    `^\\s*CHECK\\s*\\(+\\s*\\(?"?${quotedColumn}"?\\)?(?:::[a-z ]+)?\\s*=\\s*ANY\\s*\\(+\\s*(?:\\()?ARRAY\\[(.*?)\\]`,
    "is"
  );
  const match = shape.exec(definition);
  if (!match) return null;
  const values = quotedLiterals(match[1] ?? "");
  return values.length > 0 ? values : null;
}

/**
 * Marks each column that a single non-partial unique index covers alone. A composite unique index
 * does not make any one of its columns unique, and the primary key is already `isPrimaryKey`.
 */
export function markUniqueColumns(columns: ColumnSchema[], indexes: IndexInfo[]): ColumnSchema[] {
  const alone = new Set<string>();
  for (const index of indexes) {
    const [only] = index.columns;
    if (index.unique && !index.partial && index.columns.length === 1 && only) alone.add(only);
  }
  return columns.map((column) => (alone.has(column.name) ? { ...column, isUnique: true } : column));
}
