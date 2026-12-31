/**
 * A request may name `id` on every table: a list filtered by it, a new record that brings its own.
 *
 * A model may name its key itself (`PATIENT { string patient_id PK }`). The table still has an
 * `id`, but the dictionary lists only `patient_id`, and the API refused `filter.id=in:…` with
 * "no such column": the grids look up the label of every reference that way, so each one was
 * drawn as a bare uuid. It refused the New form too, which sends the new record's id: nobody could
 * add a record of any entity. The generated suites of the hospital fixture found both.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const STACK = join(__dirname, "../../../templates/tanstack-start-nestjs");
const read = (file: string) => readFileSync(join(STACK, file), "utf8");

describe("naming a record by id", () => {
  it("is what the grids do for a reference's label", () => {
    expect(read("frontend/src/components/tables/dynamic-table.tsx")).toMatch(/filter\.id/);
  });

  it("and by neither a filter nor a new record is it refused as a column the entity lacks", () => {
    const service = read("backend/src/modules/bus/bus.service.ts.hbs");
    expect(service).toMatch(/columnNames\(metadata[^{]*\{\s*return new Set\(\['id', /);
    for (const guard of ["private assertKnownFields(", "async assertQueryable("]) {
      const body = service.slice(service.indexOf(guard));
      expect(body.slice(0, body.indexOf("throw ")), guard).toContain("this.columnNames(metadata)");
    }
  });
});
