/**
 * Every record of a referenced table can be chosen on a form, however many there are.
 *
 * A reference is drawn as a list of at most 500 records. The generated suites of the hospital
 * fixture, with 2,223 employees, found that nobody could choose the others, and that a choice
 * already made among them was drawn as nothing chosen, or as a bare uuid on the record's page.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const form = readFileSync(
  resolve(
    __dirname,
    "../../../templates/tanstack-start-nestjs/frontend/src/components/forms/dynamic-form.tsx"
  ),
  "utf8"
);
const between = (from: string, to: string) =>
  form.slice(form.indexOf(from), form.indexOf(to, form.indexOf(from)));

describe("a reference to a table with more records than a list holds", () => {
  it("shows the record it holds by asking for that record", () => {
    expect(
      between("function TableReferenceViewValue(", "interface TableReferenceFieldProps")
    ).toContain('"filter.id": `in:${id}`');
  });

  it("offers a search over all of them, and keeps the chosen one in the list", () => {
    const field = between("function TableReferenceField(", "function FieldTypeBadge(");
    expect(field).toContain("data-testid={`reference-search-${field.column_name}`}");
    expect(field).toContain("...entityFilterParams, search }");
    expect(field).toContain('"filter.id": `in:${chosenId}`');
  });
});
