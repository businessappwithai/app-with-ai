/**
 * `%%field <E>.<c> updatable: false` — a column filled in on create and never changed.
 *
 * Found by running the hospital model's suites. The rule used to be judged in
 * `validateData`, which runs before the stored record is read, so it could not tell
 * a change from a value sent back unchanged:
 *
 * - a full-record PUT of a Patient was refused ("Medical Record Number is not
 *   updateable") although it changed nothing, so no form could save a patient;
 * - a PATCH skipped the check altogether, and a PATCH of the Medical Record Number
 *   was written.
 *
 * It is judged in `update` now, beside Read Only, against the stored record with
 * `sameValue` — for PUT and PATCH alike.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SERVICE = readFileSync(
  join(
    import.meta.dirname,
    "../../../templates/tanstack-start-nestjs/backend/src/modules/bus/bus.service.ts.hbs"
  ),
  "utf8"
);

/** The body of one method, from its signature to the next member's doc comment. */
function methodBody(signature: string): string {
  const start = SERVICE.indexOf(signature);
  expect(start, `${signature} is in bus.service`).toBeGreaterThan(-1);
  const end = SERVICE.indexOf("\n  /**", start);
  return SERVICE.slice(start, end === -1 ? undefined : end);
}

describe("a column the model declared not updatable", () => {
  it("is judged against the stored record, with Read Only", () => {
    const enforce = methodBody("private enforceReadOnlyFields(");
    expect(enforce).toContain("column.is_read_only || !column.is_updateable");
    expect(enforce).toContain("sameValue(stored[column.column_name], changes[column.column_name])");
  });

  it("is enforced on every update, which PUT and PATCH both reach", () => {
    const update = methodBody("  async update(");
    expect(update).toContain("this.enforceReadOnlyFields(metadata, processedData, current);");
  });

  it("is not refused before the stored record is known", () => {
    const validate = methodBody("  async validateData(");
    expect(validate).not.toContain("is_updateable");
    expect(validate).not.toContain("is not updateable");
  });
});
