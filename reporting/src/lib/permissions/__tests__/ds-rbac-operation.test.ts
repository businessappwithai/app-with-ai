import { describe, expect, test } from "bun:test";
import { grantCovers } from "@/lib/permissions/ds-rbac";

describe("grantCovers", () => {
  test("`all` covers every operation", () => {
    for (const op of ["select", "insert", "update", "delete"] as const) {
      expect(grantCovers("all", op)).toBe(true);
    }
  });

  test("any other level covers only itself", () => {
    expect(grantCovers("select", "select")).toBe(true);
    expect(grantCovers("select", "update")).toBe(false);
    expect(grantCovers("insert", "select")).toBe(false);
    expect(grantCovers("update", "select")).toBe(false);
    expect(grantCovers("delete", "insert")).toBe(false);
  });
});
