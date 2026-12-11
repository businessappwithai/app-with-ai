/**
 * Regression: the sample data gave one row the same value in every `*_number`
 * column. Found testing the hospital model on 2026-12-11.
 * Log: docs/qa-reports/qa-findings-log-hospital-2026-12-11.md
 *
 * A patient's medical_record_number, abha_number, policy_number, contact_number
 * and emergency_contact_number all read "PAT-0001": every column ending in
 * `_number` took the entity's code, phone numbers included, and the
 * `room_number` case below the catch-all could never be reached.
 */

import { join } from "node:path";
import Handlebars from "handlebars";
import { describe, expect, it } from "vitest";
import { TemplateLoader } from "../loader";

new TemplateLoader(join(import.meta.dirname, "../../../templates"));

const seed = (name: string, index: number, entity = "PATIENT") =>
  Handlebars.compile("{{seedValue name index entity}}", { noEscape: true })({ name, index, entity });

describe("seedValue codes and phone numbers", () => {
  it("gives each code column on a row its own value", () => {
    const row = ["medical_record_number", "abha_number", "policy_number"].map((c) => seed(c, 0));
    expect(new Set(row).size).toBe(row.length);
    expect(row[0]).toBe("PAT-MRN-0001");
  });

  it("keeps a code column unique down the rows", () => {
    const column = [0, 1, 2, 3].map((i) => seed("medical_record_number", i));
    expect(new Set(column).size).toBe(4);
  });

  it("writes a phone number into a phone-like column, different per column", () => {
    const contact = seed("contact_number", 0);
    const emergency = seed("emergency_contact_number", 0);
    for (const value of [contact, emergency, seed("phone", 0), seed("mobile_phone", 1)]) {
      expect(value).toMatch(/^555-\d{4}$/);
    }
    expect(contact).not.toBe(emergency);
  });

  it("reaches room_number", () => {
    expect(seed("room_number", 2)).toBe("103");
  });
});
