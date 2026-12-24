import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isSafeSelectQuery } from "@/lib/nlquery/openai-translator";
import { extractTablesStrict, validateSQLWithAllowlist } from "../antlr-validator";

const accepted = (sql: string) => validateSQLWithAllowlist(sql).valid;

describe("validateSQLWithAllowlist", () => {
  test("text values are data", () => {
    for (const sql of [
      "SELECT 'Open' AS s, COUNT(*) FROM t UNION ALL SELECT 'Shut', COUNT(*) FROM t",
      "SELECT 'Set' AS a, 'Grant' AS b, 'Delete' AS c FROM t",
      "SELECT 'a--b', '/* c */', '(' FROM t",
      "SELECT updated_at, created_at FROM t",
      "SELECT x AS grant, COUNT(*) AS update FROM t",
    ]) {
      expect(accepted(sql)).toBe(true);
    }
  });

  test("code is still code", () => {
    for (const sql of [
      "DROP TABLE t",
      "SELECT 'a'; DELETE FROM t",
      "SELECT 1; SELECT 2",
      "SELECT 'x' FROM t -- note",
      "SELECT 'x' /* note */ FROM t",
      "SELECT 1 FROM t WHERE a = '' OR 1=1",
      "SELECT 1 FROM t WHERE a = '' OR '1'='1'",
      "SELECT * INTO copy FROM t",
      "SELECT 'open ; DROP TABLE t",
      String.raw`SELECT E'\'' ; DROP TABLE t; SELECT ''`,
      "WITH d AS ( DELETE FROM t RETURNING *) SELECT 1 AS delete, 2 FROM d",
      "WITH d AS (DELETE FROM t RETURNING *) SELECT * FROM d",
      "SELECT (1 FROM t",
    ]) {
      expect(accepted(sql)).toBe(false);
    }
  });
});

describe("extractTablesStrict", () => {
  test("a UNION hides no table from the access check", () => {
    const read = extractTablesStrict("SELECT 'a' AS case, x FROM t UNION SELECT y, z FROM secrets");
    expect(read.ok && read.tables.sort()).toEqual(["secrets", "t"]);
  });

  test("a reserved word as a label is read, and what cannot be read is refused", () => {
    const read = extractTablesStrict("SELECT p.a AS case, COUNT(*) FROM x JOIN p ON p.id = x.p_id");
    expect(read.ok && read.tables.sort()).toEqual(["p", "x"]);
    expect(extractTablesStrict("SELECT a AS case, FROM FROM t").ok).toBe(false);
  });
});

describe("isSafeSelectQuery", () => {
  test("matches whole words outside text", () => {
    expect(isSafeSelectQuery("SELECT updated_at, created_at FROM t")).toBe(true);
    expect(isSafeSelectQuery("SELECT 1 FROM t WHERE s = 'Update due'")).toBe(true);
    expect(isSafeSelectQuery("WITH d AS (DELETE FROM t RETURNING *) SELECT * FROM d")).toBe(false);
    expect(isSafeSelectQuery("SELECT 1; SELECT 2")).toBe(false);
  });
});

/*
 * Every report the published models declare, as the model writes it: a large body of ordinary SQL,
 * 365 of which was once called an injection. The generator quotes a reserved label (`AS case`) on
 * its way into the reporting pack; here, as in the SQL editor, the statement arrives without that.
 */
describe("the published models' reports", () => {
  const dir = join(import.meta.dir, "../../../../../common/language/examples");
  const reports = readdirSync(dir)
    .filter((file) => file.endsWith(".eml.mmd"))
    .flatMap((file) =>
      Array.from(
        readFileSync(join(dir, file), "utf8").matchAll(/^\s*%%report (\S+) .*? sql: (.*)$/gm),
        ([, name, sql]) => ({ id: `${file} ${name}`, sql })
      )
    );

  test("every one is accepted, and its tables can be read", () => {
    expect(reports.length).toBeGreaterThan(5000);
    const refused = reports.filter(({ sql }) => !accepted(sql)).map(({ id }) => id);
    const unread = reports.filter(({ sql }) => {
      const read = extractTablesStrict(sql);
      return !read.ok || read.tables.some((table) => !table.startsWith("bus_"));
    });
    expect(refused).toEqual([]);
    expect(unread.map(({ id }) => id)).toEqual([]);
  }, 60_000);
});

/* Server functions cannot be called outside a request, so this reads the source. */
test("no natural-language run reaches a data source before its access check", () => {
  const source = readFileSync(join(import.meta.dir, "../../../server-fns/nl-query.ts"), "utf8");
  const functions = source.split(/^export const /m).filter((f) => f.includes("executeWithTimeout"));
  const running = functions.filter((f) => /executeWithTimeout<[^>]*>\(/.test(f));
  expect(running.length).toBeGreaterThanOrEqual(2);
  for (const body of running) {
    const check = body.search(/await (?:validateQueryAccess|decideQueryRun)\(/);
    expect(check).toBeGreaterThan(-1);
    expect(check).toBeLessThan(body.search(/executeWithTimeout<[^>]*>\(/));
  }
});
