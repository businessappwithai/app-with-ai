/**
 * An entity called Dashboard was given `/dashboard`, and its list replaced the application's home
 * page (`Login` and `Admin` would have replaced those). Such an entity has an address of its own.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { entitySlug } from "../../generators/tanstack-start-nestjs/tanstack-start-frontend.generator";

const ROOT = join(__dirname, "../../../../..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf-8");
const listed = (source: string, name: string) =>
  [
    ...(source.split(`${name} = new Set([`)[1]?.split("]")[0] ?? "").matchAll(/["']([a-z]+)["']/g),
  ].map((match) => match[1]);

describe("an entity named like one of the application's pages", () => {
  it("has an address of its own, and the others keep theirs", () => {
    expect(entitySlug("Dashboard")).toBe("bus-dashboard");
    expect(entitySlug("Login")).toBe("bus-login");
    expect(entitySlug("SalesOrder")).toBe("sales-order");
    expect(entitySlug("DashboardWidget")).toBe("dashboard-widget");
  });

  it("is named by one list: the route files, the links and the checker", () => {
    const generator = listed(
      read(
        "packages/generator/src/generators/tanstack-start-nestjs/tanstack-start-frontend.generator.ts"
      ),
      "OWN_PAGES"
    );
    const links = listed(
      read("packages/generator/templates/tanstack-start-nestjs/frontend/src/lib/utils.ts"),
      "OWN_PAGES"
    );
    expect(generator).toContain("dashboard");
    expect(links).toEqual(generator);
    expect(listed(read("common/language/checker.ts"), "RESERVED_PAGE_NAMES")).toEqual(generator);
  });
});
