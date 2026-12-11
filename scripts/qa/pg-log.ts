/**
 * Read a PostgreSQL statement log written with log_statement = 'all' and
 * log_line_prefix = '%m [%p] %u@%d %a ' (timestamp, backend pid, user@database,
 * application_name). Shared by sql-log-analyse.ts and sql-profile-requests.ts.
 */

import { readFileSync } from "node:fs";

export interface Statement {
  at: number;
  pid: string;
  db: string;
  app: string;
  sql: string;
  shape: string;
}

const HEAD =
  /^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}) UTC \[(\d+)\] (\S*)@(\S*) (\S*) ?LOG:\s+(?:statement|execute [^:]*):\s?(.*)$/;
const ANY_HEAD = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3} UTC \[\d+\]/;

/** A statement with every literal, parameter, number and IN list collapsed. */
export function shapeOf(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, " ")
    .replace(/'(?:[^']|'')*'/g, "?")
    .replace(/\$\d+/g, "?")
    .replace(/\b\d+(\.\d+)?\b/g, "?")
    .replace(/\(\s*\?(\s*,\s*\?)*\s*\)/g, "(?…)")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Transaction control and session settings: round trips, but not queries. */
export const CONTROL = /^(begin|commit|rollback|start transaction|savepoint|release|set |show |listen |unlisten |select set_config|$)/;

export function readStatements(file: string): Statement[] {
  const out: Statement[] = [];
  let current: Statement | null = null;
  const flush = () => {
    if (current) {
      current.shape = shapeOf(current.sql);
      out.push(current);
    }
    current = null;
  };
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = HEAD.exec(line);
    if (m) {
      flush();
      current = {
        at: Date.parse(`${m[1]?.replace(" ", "T")}Z`),
        pid: m[2] ?? "",
        db: m[4] ?? "",
        app: m[5] === "[unknown]" ? "" : (m[5] ?? ""),
        sql: m[6] ?? "",
        shape: "",
      };
    } else if (ANY_HEAD.test(line)) {
      flush();
    } else if (current && line.startsWith("\t")) {
      current.sql += `\n${line.slice(1)}`;
    }
  }
  flush();
  return out;
}
