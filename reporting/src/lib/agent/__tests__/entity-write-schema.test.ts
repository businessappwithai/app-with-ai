import { describe, expect, test } from "bun:test";
import type { EntityDictionary, FieldDictionary } from "../entity-schema";
import { buildWriteSchema, writableFields } from "../entity-write-schema";

function field(over: Partial<FieldDictionary> & { name: string; dataType: string }): FieldDictionary {
  return {
    nullable: true,
    isPrimaryKey: false,
    isForeignKey: false,
    foreignKeyTable: null,
    foreignKeyColumn: null,
    defaultValue: null,
    isUnique: false,
    enumValues: null,
    description: null,
    instructionDescription: null,
    businessMeaning: null,
    exampleValues: null,
    constraints: null,
    displayOrder: null,
    sectionName: null,
    ...over,
  };
}

const priceList: EntityDictionary = {
  name: "price_list_item",
  schema: null,
  entityType: "table",
  description: null,
  businessDomain: null,
  fields: [
    field({ name: "id", dataType: "integer", nullable: false, isPrimaryKey: true, defaultValue: "nextval('x')" }),
    field({ name: "sku", dataType: "character varying(12)", nullable: false }),
    field({ name: "unit_price", dataType: "numeric(10,2)", nullable: false, constraints: ">= 0" }),
    field({ name: "in_stock", dataType: "boolean", nullable: false, defaultValue: "true" }),
    field({ name: "status", dataType: "text", enumValues: '["active","retired"]' }),
    field({ name: "valid_from", dataType: "date" }),
    field({ name: "created_at", dataType: "timestamp", nullable: false, defaultValue: "now()" }),
  ],
};

describe("writableFields", () => {
  test("leaves out the primary key, audit columns and generated defaults", () => {
    expect(writableFields(priceList).map((f) => f.name)).toEqual([
      "sku",
      "unit_price",
      "in_stock",
      "status",
      "valid_from",
    ]);
  });
});

describe("a create", () => {
  const schema = buildWriteSchema(priceList, "create");

  test("coerces text to the column's type and returns only the checked body", () => {
    const parsed = schema.safeParse({ sku: "AB-1", unit_price: "12.50", status: "active" });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data).toEqual({ sku: "AB-1", unit_price: 12.5, status: "active" });
    }
  });

  test("requires what the table requires: not null and no default", () => {
    const parsed = schema.safeParse({ sku: "AB-1" });
    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(parsed.error.issues.map((i) => i.path[0])).toEqual(["unit_price"]);
  });

  test("refuses a column the caller may not set, naming it and not its value", () => {
    const parsed = schema.safeParse({ sku: "AB-1", unit_price: 1, id: 99, created_at: "2020-01-01" });
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const issue = parsed.error.issues[0] as { code: string; keys: string[] };
      expect(issue.code).toBe("unrecognized_keys");
      expect(issue.keys.sort()).toEqual(["created_at", "id"]);
    }
  });

  test("checks length, range, allowed values and date shape", () => {
    const bad = (body: Record<string, unknown>) =>
      schema.safeParse({ sku: "AB-1", unit_price: 1, ...body }).success;
    expect(bad({ sku: "X".repeat(13) })).toBe(false);
    expect(bad({ unit_price: -1 })).toBe(false);
    expect(bad({ status: "pending" })).toBe(false);
    expect(bad({ valid_from: "next Friday" })).toBe(false);
    expect(bad({ valid_from: "2027-01-15", status: "retired" })).toBe(true);
    expect(bad({ in_stock: "no" })).toBe(true);
  });

  test("accepts null only where the column is nullable", () => {
    expect(schema.safeParse({ sku: "A", unit_price: 1, status: null }).success).toBe(true);
    expect(schema.safeParse({ sku: null, unit_price: 1 }).success).toBe(false);
  });
});

describe("an update", () => {
  const schema = buildWriteSchema(priceList, "update");

  test("takes any subset and refuses an empty one", () => {
    expect(schema.safeParse({ unit_price: "3" }).success).toBe(true);
    expect(schema.safeParse({}).success).toBe(false);
  });

  test("is limited to the columns a grant names", () => {
    const limited = buildWriteSchema(priceList, "update", new Set(["unit_price"]));
    expect(limited.safeParse({ unit_price: 4 }).success).toBe(true);
    expect(limited.safeParse({ status: "active" }).success).toBe(false);
  });
});
