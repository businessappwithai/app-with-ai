/**
 * Regression (ISSUE-015): a list showed `a096011a-f5ab-…` where a record's name belongs.
 *
 * An attendance exception is named by its entry, the entry by its session and enrolment, the
 * session by its offering, the offering by its course. The server followed two references and
 * stopped, so the entry had no name and the screen fell back to the ids in its label columns.
 *
 * What is held: the server's own `buildLabels` reaches a name along such a chain, stops where two
 * records name each other, and the front end never draws a uuid as a name.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const TEMPLATES = join(import.meta.dirname, "../../../templates/tanstack-start-nestjs");
const service = readFileSync(join(TEMPLATES, "backend/src/modules/bus/bus.service.ts.hbs"), "utf8");
const js = (ts: string) => new Bun.Transpiler({ loader: "ts" }).transformSync(ts);

type Row = Record<string, unknown>;
type Tables = Record<string, { label: string[]; rows: Row[] }>;

function labels(tables: Tables, table: string): Promise<Array<string | undefined>> {
  const limit = service.match(/ {2}private static readonly LABEL_HOPS_LIMIT = .*;/)![0];
  const method = service.match(/ {2}private async buildLabels\([\s\S]*?\n {2}\}\n/)![0];
  const format = service.match(/ {2}private static formatLabelPart\([\s\S]*?\n {2}\}\n/)![0];
  const code = js(`class BusService {
    tables: any; kysely: any;
    constructor(tables: any) {
      this.tables = tables;
      this.kysely = { selectFrom: (t: string) => ({ select: () => ({ where: (_c: any, _o: any, ids: any[]) => ({
        execute: async () => tables[t].rows.filter((r: any) => ids.includes(r.id)) }) }) }) };
    }
    async resolveRefLabelFields(t: string) { return this.tables[t].label; }
    async registeredTableNames() { return new Set(Object.keys(this.tables)); }
    async refLabelFieldsFor(ts: string[]) { return new Map(ts.map((t) => [t, this.tables[t].label])); }
    resolveRefTableName(_table: string, f: string) { return f.endsWith("_id") ? f.slice(0, -3) : undefined; }
  ${limit}\n${method}\n${format} }
  globalThis.__labels = (tables: any, t: string) => new BusService(tables).buildLabels(t, tables[t].rows, 2);`);
  new Function(code)();
  const run = (globalThis as Record<string, unknown>).__labels as (
    t: Tables,
    n: string
  ) => Promise<Array<string | undefined>>;
  return run(tables, table);
}

describe("a record named only by references", () => {
  const school: Tables = {
    course: { label: ["name"], rows: [{ id: "c1", name: "Algebra" }] },
    term: { label: ["name"], rows: [{ id: "t1", name: "Autumn" }] },
    offering: {
      label: ["course_id", "term_id"],
      rows: [{ id: "o1", course_id: "c1", term_id: "t1" }],
    },
    schedule: { label: ["offering_id"], rows: [{ id: "h1", offering_id: "o1" }] },
    session: {
      label: ["offering_id", "schedule_id"],
      rows: [{ id: "s1", offering_id: "o1", schedule_id: "h1" }],
    },
    entry: { label: ["session_id"], rows: [{ id: "e1", session_id: "s1" }] },
    exception: {
      label: ["entry_id", "status"],
      rows: [{ id: "x1", entry_id: "e1", status: "draft" }],
    },
  };

  it("is named, however many references away the name is, and says each name once", async () => {
    expect(await labels(school, "entry")).toEqual(["Algebra"]);
    expect(await labels(school, "exception")).toEqual(["Algebra · draft"]);
  });

  it("keeps every part where two references reach the names", async () => {
    expect(await labels(school, "offering")).toEqual(["Algebra · Autumn"]);
    expect(await labels(school, "schedule")).toEqual(["Algebra · Autumn"]);
  });

  it("keeps both people of one name in the record's own name", async () => {
    const people = [{ id: "p1", name: "James Smith" }];
    const clinic: Tables = {
      patient: { label: ["name"], rows: people },
      doctor: { label: ["name"], rows: people },
      visit: {
        label: ["patient_id", "doctor_id"],
        rows: [{ id: "v1", patient_id: "p1", doctor_id: "p1" }],
      },
    };
    expect(await labels(clinic, "visit")).toEqual(["James Smith · James Smith"]);
  });

  it("tries the next reference when the first has no name", async () => {
    const gap = {
      ...school,
      offering: { label: ["course_id", "term_id"], rows: [{ id: "o1", term_id: "t1" }] },
    };
    expect(await labels(gap, "entry")).toEqual(["Autumn"]);
  });

  it("ends where two records name each other", async () => {
    const loop: Tables = {
      a: { label: ["b_id"], rows: [{ id: "a1", b_id: "b1" }] },
      b: { label: ["a_id"], rows: [{ id: "b1", a_id: "a1" }] },
    };
    expect(await labels(loop, "a")).toEqual([undefined]);
  });
});

describe("referenceLabel in the front end", () => {
  const source = readFileSync(join(TEMPLATES, "frontend/src/lib/utils.ts"), "utf8");
  const part = source.slice(
    source.indexOf("const UUID"),
    source.indexOf("/**\n * Where an entity")
  );
  const referenceLabel = new Function(
    `${js(part.replace("export function", "function"))}; return referenceLabel;`
  )() as (r: Row, f: string[], id: string) => string;
  const id = "a096011a-f5ab-463c-80b8-2f2b3cb9a23d";

  it("never draws a uuid as a name", () => {
    expect(referenceLabel({ session_id: id, code: "present" }, ["session_id", "code"], id)).toBe(
      "present"
    );
    expect(referenceLabel({ session_id: id }, ["session_id"], id)).toBe("#a096011a");
    expect(referenceLabel({ _label: "Algebra" }, ["session_id"], id)).toBe("Algebra");
    expect(referenceLabel({}, ["name"], "42")).toBe("42");
  });
});
