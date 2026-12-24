/**
 * A report is one statement, and no quoting trick makes a second one look like text.
 *
 * `SELECT 1 /* ' *\/ ; DROP TABLE t /* ' *\/` passed as a single query: the scan took the quote in the
 * comment for the start of a text value. The NestJS application runs a report with no parameters,
 * so the driver carried the second statement and the database ran it.
 */
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { checkSource } from "../../../../../common/language/checker";
import * as twin from "../../../templates/wasm/server/lib/statement-break.js";
import { parseReportDirective } from "../index";
import { hasStatementBreak } from "../statement-break";

const ROOT = resolve(__dirname, "../../../../..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

const TWO = [
  "SELECT 1; DROP TABLE t",
  "SELECT 'a'; DROP TABLE t",
  "SELECT 1 -- '\n; DROP TABLE t; SELECT 1 -- '",
  "SELECT 1 /* ' */ ; DROP TABLE t /* ' */",
  'SELECT 1 /* " */ ; DROP TABLE t /* " */',
  "SELECT 1 /* /* */ ' */ ; DROP TABLE t; -- '",
  String.raw`SELECT E'\'' ; DROP TABLE t; SELECT ''`,
  "SELECT $$ ' $$; DROP TABLE t; SELECT $$ ' $$",
  "SELECT $a$ ' $a$; DROP TABLE t; SELECT $a$ ' $a$",
  "SELECT 'open ; DROP TABLE t",
];

const ONE = [
  "SELECT 1",
  "SELECT 1;",
  "SELECT 1 ;\n",
  "SELECT 'a;b' AS \"c;d\" FROM t",
  "SELECT 'it''s; fine' FROM t",
  "SELECT 'a--b;', '/* ; */' FROM t",
  "SELECT 1 /* it's a note */ FROM t WHERE a = 'x;y'",
  "SELECT a FROM t WHERE a ~ '^\\d+$'",
];

describe.each([
  ["the compiler", hasStatementBreak],
  ["the browser application", twin.hasStatementBreak as (sql: string) => boolean],
])("%s", (_name, check) => {
  it.each(TWO)("sees the second statement in %j", (sql) => {
    expect(check(sql)).toBe(true);
  });
  it.each(ONE)("sees one statement in %j", (sql) => {
    expect(check(sql)).toBe(false);
  });
});

describe("a model's report", () => {
  it("is refused before it reaches a generated application", () => {
    const line = (sql: string) => `%%report r title: R sql: ${sql}`;
    expect(parseReportDirective(line("SELECT 1 /* ' */ ; DROP TABLE t /* ' */"))).toEqual({
      error: "sql: contains more than one statement",
    });
    expect(parseReportDirective(line("SELECT 'a;b' AS x"))).toMatchObject({ name: "r" });
  });
});

describe("the checker", () => {
  const found = (sql: string) =>
    checkSource(
      `%%meta name: T\nerDiagram\n    A {\n        string id PK\n    }\n%%report r title: R sql: ${sql}\n`
    ).issues.filter((issue) => issue.code === "EML293").length;

  it("reports a second statement, and only that", () => {
    expect(found("SELECT 1 /* ' */ ; DROP TABLE t /* ' */")).toBe(1);
    expect(found("SELECT 'a;b' AS x")).toBe(0);
    expect(found("SELECT 1;")).toBe(0);
  });
});

describe("the copies", () => {
  it.each([
    "common/language/statement-break.ts",
    "packages/generator/templates/tanstack-start-nestjs/backend/src/common/statement-break.ts",
  ])("%s is this file byte for byte", (copy) => {
    expect(read(copy)).toBe(read("packages/generator/src/reports/statement-break.ts"));
  });

  it("the reporting platform reads a quote's end the same way", () => {
    const ours = read("packages/generator/src/reports/statement-break.ts");
    const functions = ours.slice(ours.indexOf("function maskCertain")).trim();
    expect(read("reporting/src/lib/sql/sql-text.ts")).toContain(functions);
  });

  it("nothing that runs a report scans for the semicolon itself", () => {
    const templates = "packages/generator/templates";
    for (const file of [
      `${templates}/tanstack-start-nestjs/backend/src/modules/sys/services/sys-report.service.ts.hbs`,
      `${templates}/wasm/server/modules/reports.routes.js`,
      `${templates}/wasm/server/modules/reporting.routes.js`,
    ]) {
      const source = read(file);
      expect(source).toMatch(/if \(hasStatementBreak\(body\)\)/);
      expect(source).not.toMatch(/ch === ['"];['"]/);
    }
  });
});
