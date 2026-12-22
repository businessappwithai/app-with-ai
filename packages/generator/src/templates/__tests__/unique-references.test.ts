/**
 * `UK` is a constraint in the NestJS table whatever the column's type.
 *
 * Found by running the hospital model's validation suite: Doctor, User Account and
 * Employee Payroll Profile each declare `employee_id FK UK` — one Doctor per
 * Employee — and the bus-tables migration wrote `UNIQUE` only on a plain text
 * column. The foreign key got none, so a second Doctor on the same Employee was
 * accepted with 201. The browser stack (`model-bundle.ts`) already wrote it for
 * every type; this holds the NestJS migration level with it.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import Handlebars from "handlebars";
import { describe, expect, it } from "vitest";
import { buildModelBundle } from "../../generators/wasm/model-bundle";
import { parseModel } from "../../pipeline/parse-model";
import { TemplateLoader } from "../loader";

const TEMPLATES = join(import.meta.dirname, "../../../templates");

const MODEL = `%%meta name: Clinic
erDiagram
    EMPLOYEE {
        string id PK
        string full_name
    }
    DOCTOR {
        string id PK
        string employee_id FK UK
        string license_number UK
        int registration_sequence UK
        string specialization
    }
    EMPLOYEE ||--o{ DOCTOR : "practises as"
`;

/** The `CREATE TABLE` column list of one table in the rendered migration. */
function columnsOf(ddl: string, table: string): string {
  const start = ddl.indexOf(`CREATE TABLE IF NOT EXISTS ${table} (`);
  expect(start, `${table} is created`).toBeGreaterThan(-1);
  return ddl.slice(start, ddl.indexOf("`.execute(db)", start));
}

describe("a unique column of any type", () => {
  const parsed = parseModel(MODEL);
  new TemplateLoader(TEMPLATES);
  const ddl = Handlebars.compile(
    readFileSync(join(TEMPLATES, "common/migrations/bus-tables.migration.ts.hbs"), "utf8"),
    { noEscape: true }
  )({
    now: "x",
    entities: parsed.entities.map((entity) => ({
      ...entity,
      displayName: entity.name,
      tableName: `bus_${entity.name.toLowerCase()}`,
    })),
  });
  const doctor = columnsOf(ddl, "bus_doctor");

  it("is UNIQUE when it is a foreign key", () => {
    expect(doctor).toMatch(/, employee_id UUID( NOT NULL)? UNIQUE/);
  });

  it("is UNIQUE when it is text or a number", () => {
    expect(doctor).toMatch(/, license_number VARCHAR\(\d+\)( NOT NULL)? UNIQUE/);
    expect(doctor).toMatch(/, registration_sequence INTEGER( NOT NULL)? UNIQUE/);
  });

  it("is not UNIQUE when the model did not say so", () => {
    expect(doctor).not.toMatch(/, specialization [^\n]*UNIQUE/);
  });

  it("agrees with the browser stack's schema", () => {
    const { schema } = buildModelBundle(parsed, { name: "Clinic", description: "x" } as never);
    const table = schema.slice(schema.indexOf("CREATE TABLE IF NOT EXISTS bus_doctor ("));
    const block = table.slice(0, table.indexOf(");"));
    for (const column of ["employee_id", "license_number", "registration_sequence"]) {
      expect(block).toMatch(new RegExp(`\\b${column} [^\\n]*UNIQUE`));
    }
  });
});
