/**
 * `%%field <E>.<c> <property>:` — the dictionary properties a model states.
 *
 * Held here: the one reading (common/language/field-properties.ts) reads what
 * it promises, the parser hangs it on the column, the dictionary generator
 * writes it to sys_column / sys_field, and the NestJS seed's copy of the
 * mapping (a template cannot import) sets the same dictionary columns.
 */

import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  FIELD_PROPERTIES,
  dictionaryValues,
  normalizeObscure,
  readFieldProperty,
} from "../../../../../common/language/field-properties";
import { MermaidParser } from "../../parsers/mermaid.parser";
import { DictionaryGenerator } from "../dictionary.generator";

const MODEL = `%%meta name: Clinic
erDiagram
  Patient {
    string id PK
    string national_id
    text notes
    int age
    string name
  }
%%field Patient.national_id obscure: A04
%%field Patient.notes lines: 4
%%field Patient.age min: 0
%%field Patient.age max: 130
%%field Patient.age default: 30
%%field Patient.name sort: -1
%%field Patient.name updatable: false
%%field Patient.id grid: shown
`;

describe("field properties: the one reading", () => {
  it("reads each kind and refuses what it cannot take", () => {
    expect(readFieldProperty("lines", "4")).toEqual({ ok: true, value: 4 });
    expect(readFieldProperty("lines", "0").ok).toBe(false);
    expect(readFieldProperty("sort", "-2")).toEqual({ ok: true, value: -2 });
    expect(readFieldProperty("sort", "0").ok).toBe(false);
    expect(readFieldProperty("encrypted", "Y")).toEqual({ ok: true, value: true });
    expect(readFieldProperty("grid", "hidden")).toEqual({ ok: true, value: false });
    expect(readFieldProperty("obscure", "A44")).toEqual({ ok: true, value: "A44" });
    expect(readFieldProperty("obscure", "last4").ok).toBe(false);
    expect(normalizeObscure("last4")).toBe("A04");
    expect(normalizeObscure("a04")).toBe("A04");
  });

  it("names a dictionary column for every key", () => {
    for (const spec of FIELD_PROPERTIES) {
      expect(spec.target).toMatch(/^sys_(column|field)\.[a-z_]+$/);
    }
  });
});

describe("field properties: parser and dictionary", () => {
  const parsed = new MermaidParser().parse(MODEL);
  const patient = parsed.entities.find((e) => e.name === "Patient");

  it("hangs the properties on the columns, and none of the screen's on the key", () => {
    const by = (name: string) => patient?.attributes.find((a) => a.name === name)?.fieldProperties;
    expect(by("national_id")).toEqual({ obscure: "A04" });
    expect(by("age")).toEqual({ min: 0, max: 130, default: "30" });
    expect(by("name")).toEqual({ sort: -1, updatable: false });
    expect(by("id")).toBeUndefined();
  });

  it("writes them to sys_column and sys_field", () => {
    const context = new DictionaryGenerator({ randomizeFieldOrder: false }).generateDictionaryContext(
      parsed.entities,
      parsed.relationships
    );
    const column = (name: string) => context.sysColumns.find((c) => c.column_name === name);
    const field = (name: string) =>
      context.sysFields.find((f) => f._columnRef === column(name)?._tempId);
    expect(column("age")).toMatchObject({ value_min: "0", value_max: "130", default_value: "30" });
    expect(column("name")?.is_updateable).toBe(false);
    expect(field("national_id")?.obscure_type).toBe("A04");
    expect(field("notes")?.num_lines).toBe(4);
    expect(field("name")?.sort_no).toBe(-1);
  });
});

describe("field properties: the NestJS seed's copy", () => {
  const seed = readFileSync(
    path.resolve(__dirname, "../../../templates/common/seeds/sys-dictionary.ts.hbs"),
    "utf8"
  );

  it("sets every dictionary column the one reading sets", () => {
    const all: Record<string, string | number | boolean> = {
      default: "x",
      min: 1,
      max: 2,
      length: 3,
      updatable: false,
      obscure: "904",
      encrypted: true,
      lines: 2,
      width: 10,
      grid: false,
      sort: 1,
      heading: true,
      labelless: true,
      active: false,
    };
    const { column, field } = dictionaryValues(all);
    for (const target of [...Object.keys(column), ...Object.keys(field)]) {
      expect(seed, `seed never sets ${target}`).toContain(`out.${target} =`);
    }
  });
});
