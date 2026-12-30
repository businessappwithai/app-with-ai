/**
 * `string patient_id PK` in Patient is the record's own key, not a reference to a patient. The
 * harness read every `*_id` column as a reference, so seeding gave each patient the id of another
 * one, and the unique column refused every row after the first (a clinic model).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  join(
    import.meta.dirname,
    "../../../../templates/tanstack-start-nestjs/tests/harness/entities.ts.hbs"
  ),
  "utf8"
);
const body = /export function isReference\([^{]*\{([\s\S]*?)\n\}/.exec(source)?.[1] ?? "";
const parents: Record<string, { name: string }> = {
  patient_id: { name: "Patient" },
  practitioner_id: { name: "Practitioner" },
};
const isReference = (entity: string, name: string, isForeignKey = false): boolean =>
  new Function("entity", "field", "parentEntityForColumn", body)(
    { name: entity },
    { name, isForeignKey },
    (_entity: unknown, column: string) => parents[column] ?? null
  );

describe("which *_id columns point at another record", () => {
  it("is not the record's own key", () => {
    expect(isReference("Patient", "patient_id")).toBe(false);
  });
  it("is that same column anywhere else, and a self-reference the model declares", () => {
    expect(isReference("Encounter", "patient_id")).toBe(true);
    expect(isReference("Patient", "patient_id", true)).toBe(true);
  });
  it("is not an outside system's number, which names no entity", () => {
    expect(isReference("Payment", "transaction_id")).toBe(false);
    expect(isReference("Payment", "transaction_id", true)).toBe(true);
    expect(isReference("Patient", "first_name")).toBe(false);
  });
});
