import { describe, expect, test } from "bun:test";
import { Glob } from "bun";
import { join } from "node:path";
import { isAdminUser } from "@/lib/permissions/resource-guard";
import { isAdminRoleName } from "../admin-role";

describe("which role names are an administrator's", () => {
  test("Admin and Administrator, in any case", () => {
    for (const name of ["Admin", "admin", "Administrator", " ADMINISTRATOR "]) {
      expect(isAdminRoleName(name)).toBe(true);
    }
  });

  test("a role that only contains the word is not one", () => {
    for (const name of ["Security Admin", "Integration Admin", "Administrator (model role)", "Administration Clerk", "", null]) {
      expect(isAdminRoleName(name)).toBe(false);
    }
    expect(isAdminUser({ roles: ["Security Admin"], permissions: ["report:view"] })).toBe(false);
  });

  test("no other file reads a role name for the word itself", async () => {
    const src = join(import.meta.dir, "../../..");
    const loose: string[] = [];
    for await (const file of new Glob("**/*.{ts,tsx}").scan(src)) {
      if (file.includes("__tests__")) continue;
      const text = await Bun.file(join(src, file)).text();
      if (/\.(includes|startsWith|endsWith)\(\s*["']admin["']\s*\)/i.test(text)) loose.push(file);
    }
    expect(loose).toEqual([]);
  });
});
