import { describe, expect, test } from "bun:test";
import { baseInputSchema, narrowToCaller, type JsonSchema } from "../json-schema";
import { capabilityFor } from "../registry";
import { administrator } from "./roles";

function capability(name: string) {
  const found = capabilityFor(name, administrator);
  if (!found) throw new Error(`${name} is not registered`);
  return found;
}

const property = (schema: JsonSchema, name: string) =>
  (schema.properties as Record<string, JsonSchema>)[name];

describe("narrowing a schema to the caller", () => {
  test("a caller-dependent field lists exactly the caller's values", () => {
    const save = capability("query.save");
    const schema = narrowToCaller(
      baseInputSchema(save),
      { dataSourceId: ["7d1f0c5e-0b7e-4d8e-9a43-2f6f3b1d9c10", "crm-app"] },
      save.name
    );
    expect(property(schema, "dataSourceId")?.enum).toEqual([
      "7d1f0c5e-0b7e-4d8e-9a43-2f6f3b1d9c10",
      "crm-app",
    ]);
    // The rest of the field's contract is kept.
    expect(property(schema, "dataSourceId")?.type).toBe("string");
  });

  test("a field with no value for this caller accepts nothing, and says why", () => {
    const save = capability("query.save");
    const schema = narrowToCaller(baseInputSchema(save), { dataSourceId: [] }, save.name);
    const field = property(schema, "dataSourceId");
    expect(field?.not).toEqual({});
    expect(field?.enum).toBeUndefined();
    expect(String(field?.description)).toEndWith("None is available to you.");
  });

  test("two callers' schemas do not share state", () => {
    const save = capability("query.save");
    narrowToCaller(baseInputSchema(save), { dataSourceId: ["only-mine"] }, save.name);
    expect(property(baseInputSchema(save), "dataSourceId")?.enum).toBeUndefined();
  });

  test("narrowing a field the input does not have is a definition error", () => {
    const save = capability("query.save");
    expect(() => narrowToCaller(baseInputSchema(save), { dataSource: ["x"] }, save.name)).toThrow(
      'Capability query.save narrows "dataSource", which its input does not have'
    );
  });

  test("a nested field is reached by its dotted path", () => {
    const schedule = capability("job.schedule");
    const schema = narrowToCaller(
      baseInputSchema(schedule),
      { "parameters.format": ["csv"] },
      schedule.name
    );
    const parameters = property(schema, "parameters") as JsonSchema;
    expect(property(parameters, "format")?.enum).toEqual(["csv"]);
  });
});

describe("what an agent is told about a field", () => {
  test("descriptions written on the capability reach the schema", () => {
    const schema = baseInputSchema(capability("job.schedule"));
    expect(String(property(schema, "schedule_cron")?.description)).toContain("UTC");
  });

  test("a stored editor configuration is any JSON value", () => {
    const schema = baseInputSchema(capability("report.create"));
    const filterConfig = property(schema, "filterConfig") as JsonSchema;
    expect(filterConfig.type).toBeUndefined();
  });
});
