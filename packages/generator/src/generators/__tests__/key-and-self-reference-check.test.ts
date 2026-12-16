/**
 * EML104 and EML126 — two shapes of key that check clean and generate an application
 * that cannot hold its own data.
 *
 * The hospital model declared all 88 of its keys as `string <entity>_id PK FK`: a key
 * that "references" its own table. Nothing refused it, and every lookup the
 * dictionary derived from the FK modifier pointed a record at itself. And the
 * investment model's `OrganizationUnit.organization_unit_id FK` was required: the
 * unit at the top of the hierarchy has no parent, so the first one could never be
 * saved and the seed refused every row after it.
 */

import { describe, expect, it } from "vitest";
import { checkSource } from "../../../../../common/language/checker";

const model = (columns: string) => `%%meta name: Units
erDiagram
    OrganizationUnit {
${columns}
        string name
    }
    OrganizationUnit ||--o{ OrganizationUnit : "contains"
`;

const codes = (src: string, code: string) =>
  checkSource(src).issues.filter((issue) => issue.code === code);

describe("a key marked FK (EML104)", () => {
  it("is reported when the key carries FK", () => {
    const src = model("        string organization_unit_id PK FK");
    const found = codes(src, "EML104");
    expect(found).toHaveLength(1);
    expect(found[0]?.severity).toBe("warning");
  });

  it("is not reported for a plain key", () => {
    expect(codes(model("        string id PK"), "EML104")).toHaveLength(0);
  });
});

describe("a required reference to the entity's own table (EML126)", () => {
  it("is reported for parent_id without OPTIONAL", () => {
    const src = model("        string id PK\n        string parent_id FK");
    expect(codes(src, "EML126")).toHaveLength(1);
  });

  it("is reported for <entity>_id on that entity without OPTIONAL", () => {
    const src = model("        string id PK\n        string organization_unit_id FK");
    expect(codes(src, "EML126")).toHaveLength(1);
  });

  it("is not reported once the reference is OPTIONAL", () => {
    const src = model("        string id PK\n        string parent_id FK OPTIONAL");
    expect(codes(src, "EML126")).toHaveLength(0);
  });
});
