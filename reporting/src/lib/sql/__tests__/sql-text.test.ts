import { describe, expect, test } from "bun:test";
import { maskLiterals, parseWithLabels, quoteReservedLabels } from "../sql-text";
import { hasStatementBreak, isReadOnlyQuery, validateSQL } from "../validator";

describe("maskLiterals", () => {
  test("blanks quoted text and keeps every position", () => {
    const sql = `SELECT 'Set' AS "update", 'it''s; ok' FROM t`;
    expect(maskLiterals(sql)).toBe(`SELECT '   ' AS "      ", '         ' FROM t`);
  });

  test("a quote inside a comment opens nothing", () => {
    expect(maskLiterals("SELECT 1 -- it's\n; DROP TABLE t")).toContain("DROP TABLE t");
    expect(maskLiterals("SELECT 1 /* ' */ ; DROP TABLE t /* ' */")).toContain("DROP TABLE t");
  });

  test("returns the statement untouched where a quote's end is not certain", () => {
    for (const sql of [
      "SELECT 'open",
      String.raw`SELECT E'\'' ; DROP TABLE t; SELECT ''`,
      "SELECT $$ ' $$; DROP TABLE t; SELECT $$ ' $$",
      "SELECT $a$ ' $a$",
      "SELECT 1 # '\n; DROP TABLE t # '",
      "SELECT 1 /* /* */ ' */ ; DROP TABLE t; -- '",
    ]) {
      expect(maskLiterals(sql)).toBe(sql);
    }
  });
});

describe("one read-only statement", () => {
  test("a second statement cannot hide behind a quote", () => {
    for (const sql of [
      "SELECT 1; DROP TABLE t",
      "SELECT 1 -- '\n; DROP TABLE t; SELECT 1 -- '",
      "SELECT 1 /* ' */ ; DROP TABLE t /* ' */",
      String.raw`SELECT E'\'' ; DROP TABLE t; SELECT ''`,
      "SELECT $$ ' $$; DROP TABLE t; SELECT $$ ' $$",
    ]) {
      expect(hasStatementBreak(sql)).toBe(true);
      expect(isReadOnlyQuery(sql)).toBe(false);
    }
  });

  test("a semicolon in a text value, or at the end, is not one", () => {
    for (const sql of ["SELECT 'a;b' FROM t", "SELECT 1;", "SELECT 1 ;\n", "SELECT ';;' AS x;"]) {
      expect(isReadOnlyQuery(sql)).toBe(true);
    }
  });
});

describe("reserved words as labels", () => {
  test("quotes a label and nothing else", () => {
    expect(quoteReservedLabels("SELECT a AS case, 'AS x,' FROM t AS u")).toBe(
      `SELECT a AS "case", 'AS x,' FROM t AS u`
    );
    expect(quoteReservedLabels("SELECT CAST(a AS date), b AS order FROM t")).toBe(
      `SELECT CAST(a AS date), b AS "order" FROM t`
    );
  });

  test("the editor accepts what PostgreSQL accepts, and still reports a real mistake", () => {
    expect(validateSQL("SELECT a AS case, COUNT(*) AS n FROM t GROUP BY 1").isValid).toBe(true);
    expect(validateSQL("SELECT a AS case, FROM WHERE").isValid).toBe(false);
  });

  test("a statement neither form parses throws the first error", () => {
    const parse = (sql: string): never => {
      throw new Error(sql);
    };
    expect(() => parseWithLabels("SELECT a AS case, b", parse)).toThrow("SELECT a AS case, b");
  });
});
