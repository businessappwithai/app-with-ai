/**
 * A list can be filtered and sorted by `id` on every table.
 *
 * A model may name its key itself (`PATIENT { string patient_id PK }`). The table still has an
 * `id`, but the dictionary lists only `patient_id`, and the API refused `filter.id=in:…` with
 * "no such column": the grids look up the label of every reference that way, so each one was
 * drawn as a bare uuid. The generated CRUD suites of the hospital fixture found it.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const STACK = join(__dirname, "../../../templates/tanstack-start-nestjs");
const read = (file: string) => readFileSync(join(STACK, file), "utf8");

describe("filtering a list by id", () => {
  it("is what the grids do for a reference's label", () => {
    expect(read("frontend/src/components/tables/dynamic-table.tsx")).toMatch(/filter\.id/);
  });

  it("is never refused as a column the entity lacks", () => {
    const service = read("backend/src/modules/bus/bus.service.ts.hbs");
    const guard = service.slice(service.indexOf("async assertQueryable("));
    expect(guard.slice(0, guard.indexOf("throw "))).toMatch(/new Set\(\['id', /);
  });
});
