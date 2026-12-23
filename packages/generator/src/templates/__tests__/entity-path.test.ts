/**
 * An entity's screen is at its table's name. A model that labels `Product` "Product Catalogue"
 * had it linked, from the sidebar and the dashboard, to `/product-catalogue`: no entity at all.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "../../../templates/tanstack-start-nestjs/frontend/src");
const read = (file: string) => readFileSync(join(SRC, file), "utf8");

describe("the address of an entity", () => {
  it("comes from the table's name", () => {
    const body = /export function entityPath\(tableName: string\): string \{([\s\S]*?)\n\}/.exec(
      read("lib/utils.ts")
    )?.[1];
    const entityPath = new Function("tableName", body ?? "") as (tableName: string) => string;
    expect(entityPath("bus_product")).toBe("/product");
    expect(entityPath("bus_sales_order_line")).toBe("/sales-order-line");
  });

  it("is never worked out from a label", () => {
    expect(read("components/layout/sidebar.tsx.hbs")).toContain("entityPath(table.table_name)");
    expect(read("routes/dashboard.tsx")).toContain("entityPath(table.table_name)");
    for (const file of ["components/layout/sidebar.tsx.hbs", "routes/dashboard.tsx"]) {
      expect(read(file), file).not.toMatch(/name\.toLowerCase\(\)\.replace/);
    }
    expect(read("hooks/use-bus-entity-level.ts")).toContain(
      "baseRoutePath: `/${entityName.replace("
    );
  });
});
