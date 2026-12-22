// Shared migration loading + parity checking, used by scripts/migrate.ts, the mobile bundle
// generator, and the integration tests (§III.6, Playbook P-3/P-4).
import { readdir, readFile } from "node:fs/promises";
import { EMBEDDING_DIM } from "@lap/agent-domain";

export const SERVER_MIGRATIONS_DIR = "infrastructure/postgres/migrations";
export const MOBILE_MIGRATIONS_DIR = "infrastructure/pglite/migrations";

export interface Migration {
  name: string;
  sql: string;
}

/**
 * I-10: migrations declare `vector(${EMBEDDING_DIM})`; the dimension is substituted here from
 * the single-sourced constant so the literal never appears in SQL or anywhere else.
 */
export function renderSql(sql: string): string {
  return sql.replaceAll("${EMBEDDING_DIM}", String(EMBEDDING_DIM));
}

export async function loadMigrations(dir: string): Promise<Migration[]> {
  const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
  const out: Migration[] = [];
  for (const name of files) {
    out.push({ name, sql: renderSql(await readFile(`${dir}/${name}`, "utf8")) });
  }
  return out;
}

const CREATE_TABLE_RE = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([a-z_][a-z0-9_]*)/gi;

export function tablesIn(migrations: readonly Migration[]): Set<string> {
  const tables = new Set<string>();
  for (const m of migrations) {
    for (const match of m.sql.matchAll(CREATE_TABLE_RE)) {
      const t = match[1];
      if (t) tables.add(t.toLowerCase());
    }
  }
  return tables;
}

const COLUMN_LINE_RE = /^\s*([a-z_][a-z0-9_]*)\s+([a-z][a-z0-9_ ()]*?)(?:\s+(?:NOT\s+NULL|DEFAULT|PRIMARY|REFERENCES|UNIQUE).*)?,?\s*$/i;
const SQL_KEYWORDS = new Set([
  "primary", "unique", "foreign", "constraint", "check", "create", "index", "on", "using",
]);

/** Column name -> declared type, per table, for semantic parity checks (Playbook P-3 step 1). */
export function columnsIn(migrations: readonly Migration[]): Map<string, Map<string, string>> {
  const result = new Map<string, Map<string, string>>();
  for (const m of migrations) {
    const statements = m.sql.split(";");
    for (const stmt of statements) {
      const head = CREATE_TABLE_RE.exec(stmt);
      CREATE_TABLE_RE.lastIndex = 0;
      if (!head?.[1]) continue;
      const table = head[1].toLowerCase();
      const body = stmt.slice(stmt.indexOf("(") + 1);
      const cols = result.get(table) ?? new Map<string, string>();
      for (const line of body.split("\n")) {
        const match = COLUMN_LINE_RE.exec(line);
        const name = match?.[1]?.toLowerCase();
        const type = match?.[2]?.trim().toLowerCase();
        if (!name || !type || SQL_KEYWORDS.has(name)) continue;
        cols.set(name, type.replace(/\s+/g, " "));
      }
      result.set(table, cols);
    }
  }
  return result;
}

export interface ParityViolation {
  table: string;
  problem: string;
}

/**
 * I-2: every synced table must exist on both sides with matching column semantics.
 * Mobile may carry extra device-only columns (e.g. `last_used_at`); it may not disagree
 * about the type of a shared column, and it may not be missing one.
 */
export function checkParity(
  syncedTables: readonly string[],
  server: Map<string, Map<string, string>>,
  mobile: Map<string, Map<string, string>>,
): ParityViolation[] {
  const violations: ParityViolation[] = [];
  for (const table of syncedTables) {
    const s = server.get(table);
    const m = mobile.get(table);
    if (!s || !m) {
      violations.push({
        table,
        problem: `missing (server:${s !== undefined} mobile:${m !== undefined})`,
      });
      continue;
    }
    for (const [col, type] of s) {
      const mobileType = m.get(col);
      if (mobileType === undefined) {
        violations.push({ table, problem: `mobile is missing column ${col}` });
      } else if (normalizeType(mobileType) !== normalizeType(type)) {
        violations.push({
          table,
          problem: `column ${col} type differs (server:${type} mobile:${mobileType})`,
        });
      }
    }
  }
  return violations;
}

function normalizeType(type: string): string {
  return type
    .replace(/\breferences\b.*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}
