/**
 * Regression: a PATCH could empty a required field.
 *
 * `validateData` skipped the required check for every PATCH, so that a partial save need not
 * resend every required column. But it skipped it for the columns the PATCH *does* send too:
 * `PATCH /bus/patient/:id {"full_name": ""}` was saved, leaving a patient with no name. Found by
 * QA of the generated hospital phone app while adding editing there.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  join(
    import.meta.dirname,
    "../../../templates/tanstack-start-nestjs/backend/src/modules/bus/bus.service.ts.hbs"
  ),
  "utf8"
);
const validate = source.slice(source.indexOf("async validateData"));
const check = validate.slice(0, validate.indexOf("is required"));

describe("required fields on a PATCH", () => {
  it("are judged when the PATCH names them", () => {
    expect(check).not.toMatch(/mode !== 'patch' && column\.is_mandatory/);
    expect(check).toMatch(/column\.column_name in data/);
  });
});
