import { describe, expect, test } from "bun:test";
import { CAPABILITY_NAME } from "@/lib/agent/registry";
import { entitySlug, recordStem } from "@/lib/agent/capabilities/records";
import { likePattern } from "@/lib/services/records";

describe("record capability names", () => {
  test("slug is lower camel case and always starts with a letter", () => {
    expect(entitySlug("bus_opportunity")).toBe("busOpportunity");
    expect(entitySlug("Order Items")).toBe("orderItems");
    expect(entitySlug("2024_sales")).toBe("e2024Sales");
  });

  test("the stem carries the entity id, so equal names in two sources never collide", () => {
    const a = recordStem({ id: "3fa9c21d-1111-4111-8111-111111111111", name: "account" });
    const b = recordStem({ id: "9b0e77aa-2222-4222-8222-222222222222", name: "account" });
    expect(a).toBe("record.account3fa9c21d");
    expect(a).not.toBe(b);
  });

  test("every derived name is a valid capability name", () => {
    for (const name of ["bus_opportunity", "Order Items", "2024_sales", "x"]) {
      const stem = recordStem({ id: "3fa9c21d-1111-4111-8111-111111111111", name });
      expect(CAPABILITY_NAME.test(`${stem}.list`)).toBe(true);
      expect(CAPABILITY_NAME.test(`${stem}.get`)).toBe(true);
    }
  });
});

describe("likePattern", () => {
  test("escapes wildcards with a backslash on PostgreSQL and MySQL", () => {
    expect(likePattern("100%_a\\b", "pg")).toBe("%100\\%\\_a\\\\b%");
    expect(likePattern("50%", "mysql")).toBe("%50\\%%");
  });

  test("brackets wildcards on SQL Server, which has no default escape character", () => {
    expect(likePattern("a%b_c[d", "mssql")).toBe("%a[%]b[_]c[[]d%");
  });
});
