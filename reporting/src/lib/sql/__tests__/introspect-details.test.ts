import { describe, expect, test } from "bun:test";
import {
  markUniqueColumns,
  parseMySqlEnum,
  parsePostgresCheckValues,
} from "@/lib/sql/introspect-details";

describe("parseMySqlEnum", () => {
  test("reads the values of an ENUM column type, in order", () => {
    expect(parseMySqlEnum("enum('draft','open','closed')")).toEqual(["draft", "open", "closed"]);
  });

  test("undoes a doubled quote and keeps commas and spaces inside a value", () => {
    expect(parseMySqlEnum("enum('it''s','a, b','')")).toEqual(["it's", "a, b", ""]);
  });

  test("is not fooled by case or spacing", () => {
    expect(parseMySqlEnum("ENUM ( 'x' , 'y' )")).toEqual(["x", "y"]);
  });

  test("reads nothing from other types, SET included", () => {
    expect(parseMySqlEnum("varchar(20)")).toBeNull();
    expect(parseMySqlEnum("set('a','b')")).toBeNull();
    expect(parseMySqlEnum("int(11)")).toBeNull();
  });
});

describe("parsePostgresCheckValues", () => {
  // Text as pg_get_constraintdef returns it for `CHECK (status IN ('open','won','lost'))` on a
  // varchar column.
  const IN_LIST =
    "CHECK (((status)::text = ANY ((ARRAY['open'::character varying, 'won'::character varying, 'lost'::character varying])::text[])))";

  test("reads the list PostgreSQL rewrites an IN into", () => {
    expect(parsePostgresCheckValues(IN_LIST, "status")).toEqual(["open", "won", "lost"]);
  });

  test("reads a text column's form, where there is no varchar cast", () => {
    const def = "CHECK ((kind = ANY (ARRAY['a'::text, 'b'::text])))";
    expect(parsePostgresCheckValues(def, "kind")).toEqual(["a", "b"]);
  });

  test("reads a quoted column name", () => {
    const def = 'CHECK ((("Order State")::text = ANY ((ARRAY[\'x\'::character varying])::text[])))';
    expect(parsePostgresCheckValues(def, "Order State")).toEqual(["x"]);
  });

  test("refuses a list that belongs to another column", () => {
    expect(parsePostgresCheckValues(IN_LIST, "kind")).toBeNull();
  });

  test("reads no values from a range, a comparison or a pattern", () => {
    expect(parsePostgresCheckValues("CHECK ((amount > (0)::numeric))", "amount")).toBeNull();
    expect(parsePostgresCheckValues("CHECK ((a < b))", "a")).toBeNull();
    expect(parsePostgresCheckValues("CHECK (((code)::text ~~ 'AB%'::text))", "code")).toBeNull();
  });

  test("ignores a definition that is not a CHECK", () => {
    expect(parsePostgresCheckValues("UNIQUE (status)", "status")).toBeNull();
  });
});

describe("markUniqueColumns", () => {
  const columns = [
    { name: "id", type: "uuid", nullable: false },
    { name: "email", type: "text", nullable: false },
    { name: "first", type: "text", nullable: true },
    { name: "last", type: "text", nullable: true },
    { name: "code", type: "text", nullable: true },
  ];

  test("marks a column a lone unique index covers", () => {
    const marked = markUniqueColumns(columns, [
      { name: "users_email_key", columns: ["email"], unique: true },
    ]);
    expect(marked.find((c) => c.name === "email")?.isUnique).toBe(true);
  });

  test("marks none of the columns of a composite unique index", () => {
    const marked = markUniqueColumns(columns, [
      { name: "users_name_key", columns: ["first", "last"], unique: true },
    ]);
    expect(marked.some((c) => c.isUnique)).toBe(false);
  });

  test("marks nothing for a non-unique index or a partial unique one", () => {
    const marked = markUniqueColumns(columns, [
      { name: "i1", columns: ["email"], unique: false },
      { name: "i2", columns: ["code"], unique: true, partial: true },
    ]);
    expect(marked.some((c) => c.isUnique)).toBe(false);
  });

  test("does not change the columns it is given", () => {
    const before = JSON.stringify(columns);
    markUniqueColumns(columns, [{ name: "k", columns: ["email"], unique: true }]);
    expect(JSON.stringify(columns)).toBe(before);
  });
});
