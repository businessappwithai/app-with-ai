import { describe, expect, test } from "bun:test";
import {
  buildEntitySchema,
  type EntityDictionary,
  type FieldDictionary,
  mapDataType,
  readConstraints,
} from "@/lib/agent/entity-schema";

/** An entity's schema as these tests read it: an object schema and its properties' keywords. */
interface PropertySchema {
  type?: unknown;
  enum?: unknown[];
  readOnly?: boolean;
  format?: string;
  maxLength?: number;
  minimum?: number;
  examples?: unknown[];
  description?: string;
  [keyword: string]: unknown;
}

interface ObjectSchema {
  $schema: string;
  type: string;
  title: string;
  description: string;
  additionalProperties: boolean;
  required?: string[];
  properties: Record<string, PropertySchema>;
  [keyword: string]: unknown;
}

function field(overrides: Partial<FieldDictionary> & { name: string }): FieldDictionary {
  return {
    dataType: "text",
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
    ...overrides,
  };
}

function entity(fields: FieldDictionary[], overrides: Partial<EntityDictionary> = {}) {
  return {
    name: "bus_opportunity",
    schema: null,
    entityType: "table" as const,
    description: null,
    businessDomain: null,
    fields,
    ...overrides,
  } satisfies EntityDictionary;
}

describe("mapDataType — one case per client type", () => {
  const cases: Array<[string, ReturnType<typeof mapDataType>]> = [
    // PostgreSQL information_schema spellings
    ["uuid", { type: "string", format: "uuid" }],
    ["integer", { type: "integer" }],
    ["bigint", { type: "integer" }],
    ["smallint", { type: "integer" }],
    ["numeric", { type: "number" }],
    ["double precision", { type: "number" }],
    ["boolean", { type: "boolean" }],
    ["date", { type: "string", format: "date" }],
    ["timestamp without time zone", { type: "string", format: "date-time" }],
    ["timestamp with time zone", { type: "string", format: "date-time" }],
    ["character varying(80)", { type: "string", maxLength: 80 }],
    ["text", { type: "string" }],
    ["jsonb", { type: "object" }],
    ["USER-DEFINED", { type: "string" }],
    // MySQL DESCRIBE spellings
    ["int(11)", { type: "integer" }],
    ["bigint(20) unsigned", { type: "integer" }],
    ["tinyint(1)", { type: "boolean" }],
    ["tinyint(4)", { type: "integer" }],
    ["varchar(255)", { type: "string", maxLength: 255 }],
    ["decimal(10,2)", { type: "number" }],
    ["datetime", { type: "string", format: "date-time" }],
    ["json", { type: "object" }],
    // SQL Server spellings
    ["uniqueidentifier", { type: "string", format: "uuid" }],
    ["bit", { type: "boolean" }],
    ["nvarchar(50)", { type: "string", maxLength: 50 }],
    ["datetimeoffset", { type: "string", format: "date-time" }],
    ["money", { type: "number" }],
  ];
  for (const [input, expected] of cases) {
    test(input, () => {
      const mapped = mapDataType(input);
      expect(mapped.type).toBe(expected.type);
      expect(mapped.format).toBe(expected.format);
      expect(mapped.maxLength).toBe(expected.maxLength);
    });
  }
});

describe("readConstraints", () => {
  test("reads a JSON list as the allowed values", () => {
    expect(readConstraints('["low","high"]')).toEqual({ enum: ["low", "high"] });
  });
  test("reads ranges and bounds", () => {
    expect(readConstraints("0..100")).toEqual({ minimum: 0, maximum: 100 });
    expect(readConstraints("1 to 5")).toEqual({ minimum: 1, maximum: 5 });
    expect(readConstraints(">= 0")).toEqual({ minimum: 0 });
    expect(readConstraints("<= 99.5")).toEqual({ maximum: 99.5 });
  });
  test("reads nothing from prose", () => {
    expect(readConstraints("must be a real customer")).toEqual({});
    expect(readConstraints(null)).toEqual({});
  });
});

describe("buildEntitySchema", () => {
  const dictionary = entity(
    [
      field({
        name: "id",
        dataType: "uuid",
        nullable: false,
        isPrimaryKey: true,
        defaultValue: "gen_random_uuid()",
      }),
      field({ name: "name", dataType: "character varying(80)", nullable: false, isUnique: true }),
      field({
        name: "stage",
        dataType: "USER-DEFINED",
        nullable: false,
        enumValues: JSON.stringify(["prospect", "qualified", "closed_won", "closed_lost"]),
        description: "Where the deal is in the pipeline",
      }),
      field({
        name: "account_id",
        dataType: "uuid",
        nullable: false,
        isForeignKey: true,
        foreignKeyTable: "bus_account",
        foreignKeyColumn: "id",
      }),
      field({
        name: "amount",
        dataType: "numeric",
        constraints: ">= 0",
        exampleValues: '["1200","80"]',
      }),
      field({ name: "priority", dataType: "character varying(10)", constraints: '["low","high"]' }),
      field({ name: "created_at", dataType: "timestamp without time zone", nullable: false }),
      field({ name: "notes", sectionName: "Detail", displayOrder: 1 }),
    ],
    { description: "A sales opportunity", businessDomain: "Sales" }
  );
  const schema = buildEntitySchema(dictionary) as ObjectSchema;

  test("is a 2020-12 object schema that names the entity and its domain", () => {
    expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(schema.type).toBe("object");
    expect(schema.title).toBe("bus_opportunity");
    expect(schema.description).toBe("A sales opportunity — Sales");
    expect(schema.additionalProperties).toBe(false);
  });

  test("lists the model's own stages for the stage column", () => {
    expect(schema.properties.stage.enum).toEqual([
      "prospect",
      "qualified",
      "closed_won",
      "closed_lost",
    ]);
    expect(schema.properties.stage.description).toBe("Where the deal is in the pipeline");
  });

  test("requires what a create must carry, and nothing the system fills", () => {
    // not id (primary key, generated), not created_at (audit), not amount/priority (nullable)
    expect(schema.required).toEqual(["name", "stage", "account_id"]);
  });

  test("marks primary keys, generated defaults and audit columns read-only", () => {
    expect(schema.properties.id.readOnly).toBe(true);
    expect(schema.properties.created_at.readOnly).toBe(true);
    expect(schema.properties.name.readOnly).toBeUndefined();
  });

  test("describes a foreign key as a lookup of its parent", () => {
    expect(schema.properties.account_id.format).toBe("uuid");
    expect(schema.properties.account_id["x-lookup"]).toEqual({
      entity: "bus_account",
      column: "id",
    });
  });

  test("carries length, uniqueness, bounds, examples and the nullable union", () => {
    expect(schema.properties.name.maxLength).toBe(80);
    expect(schema.properties.name["x-unique"]).toBe(true);
    expect(schema.properties.amount.type).toEqual(["number", "null"]);
    expect(schema.properties.amount.minimum).toBe(0);
    expect(schema.properties.amount.examples).toEqual([1200, 80]);
    expect(schema.properties.priority.enum).toEqual(["low", "high", null]);
  });

  test("puts columns with an administrator's order first and keeps the rest in database order", () => {
    expect(Object.keys(schema.properties)[0]).toBe("notes");
    expect(Object.keys(schema.properties).slice(1)).toEqual([
      "id",
      "name",
      "stage",
      "account_id",
      "amount",
      "priority",
      "created_at",
    ]);
    expect(schema.properties.notes["x-section"]).toBe("Detail");
  });

  test("a view requires nothing", () => {
    const view = buildEntitySchema(
      entity([field({ name: "stage", nullable: false })], { entityType: "view" })
    ) as Record<string, unknown>;
    expect(view.required).toBeUndefined();
  });

  test("numeric enum values stay numbers", () => {
    const numeric = buildEntitySchema(
      entity([
        field({ name: "level", dataType: "integer", nullable: false, enumValues: "[1,2,3]" }),
      ])
    ) as ObjectSchema;
    expect(numeric.properties.level?.enum).toEqual([1, 2, 3]);
  });
});

describe("llm_instructions never reach a schema", () => {
  test("the dictionary has no place for them, and loading selects explicit columns", async () => {
    const source = await Bun.file(new URL("../entity-schema.ts", import.meta.url).pathname).text();
    // Strip comments, then the identifier must not occur at all.
    const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    expect(code).not.toContain("llm_instructions");
    expect(code).not.toContain("llmInstructions");
  });
});
