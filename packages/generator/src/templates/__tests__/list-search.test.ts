/**
 * Regression: a generated application's list search matched nothing — it returned every row.
 *
 * `bus.controller` reads `?search=`, works out the list's text columns (`searchFields`) and hands
 * both to `findAll`; `DatabaseService.findAll` declared the two options and never read them, so
 * `GET /bus/patient?search=Mary` answered all four patients. Found by QA of the generated hospital
 * phone app ("find patients named Mary Johnson" listed everybody), and it is the same call the
 * application's own list search box makes.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  join(
    import.meta.dirname,
    "../../../templates/tanstack-start-nestjs/backend/src/database/database.service.ts.hbs"
  ),
  "utf8"
);
const findAll = source.slice(source.indexOf("async findAll"), source.indexOf("const countResult"));

describe("list search in the generated DatabaseService", () => {
  it("findAll narrows the rows by options.search over options.searchFields", () => {
    expect(findAll).toMatch(/options\.search\b/);
    expect(findAll).toMatch(/options\.searchFields\b/);
    expect(findAll).toMatch(/ilike/);
  });

  it("applies the search before the count, so the total is of the matching rows", () => {
    expect(findAll.indexOf("options.search")).toBeGreaterThan(-1);
  });

  it("escapes LIKE wildcards in what the person typed", () => {
    expect(findAll).toMatch(/\[\\\\%_\]/);
  });
});
