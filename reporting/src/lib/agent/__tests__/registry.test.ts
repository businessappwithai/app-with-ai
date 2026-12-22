import { describe, expect, test } from "bun:test";
import { baseInputSchema, JSON_SCHEMA_DIALECT, type JsonSchema } from "../json-schema";
import { CAPABILITIES, CAPABILITY_NAME, capabilitiesFor, capabilityFor } from "../registry";
import { administrator, analyst, nlQueryUser, reportingRole, viewer } from "./roles";

const names = (list: readonly { name: string }[]) => list.map((c) => c.name);

describe("the capability registry", () => {
  test("every name is unique and dotted", () => {
    const all = names(CAPABILITIES);
    expect(new Set(all).size).toBe(all.length);
    for (const name of all) expect(name).toMatch(CAPABILITY_NAME);
  });

  test("every capability says what it is, for a person and for a model", () => {
    for (const capability of CAPABILITIES) {
      expect(capability.title.length).toBeGreaterThan(0);
      expect(capability.description.length).toBeGreaterThan(20);
      expect(capability.permission.actions.length).toBeGreaterThan(0);
    }
  });

  test("anything that changes or removes a row asks for confirmation", () => {
    for (const capability of CAPABILITIES) {
      if (capability.effect !== "read") expect(capability.confirm).toBe(true);
    }
  });

  test("users, roles, permissions, data sources and settings are not offered", () => {
    const resources = new Set(
      CAPABILITIES.flatMap((c) =>
        [c.permission, ...(c.alsoPermittedBy ?? [])].map((p) => p.resource)
      )
    );
    for (const configuration of ["user", "role", "data_source", "setting", "log"] as const) {
      expect(resources.has(configuration)).toBe(false);
    }
  });
});

describe("every capability's input as JSON Schema 2020-12", () => {
  for (const capability of CAPABILITIES) {
    test(capability.name, () => {
      const schema = baseInputSchema(capability);
      expect(schema.$schema).toBe(JSON_SCHEMA_DIALECT);
      expect(schema.type).toBe("object");
      // Strict: an agent that misspells a field is told so rather than having it ignored.
      expect(schema.additionalProperties).toBe(false);
      expect(typeof schema.properties).toBe("object");
      // Every field it names as required is a field it describes.
      const properties = Object.keys(schema.properties as Record<string, JsonSchema>);
      for (const required of (schema.required as string[] | undefined) ?? []) {
        expect(properties).toContain(required);
      }
    });
  }

  test("a field with a default is not required of the caller", () => {
    const list = capabilityFor("report.list", administrator);
    if (!list) throw new Error("report.list is not registered");
    const schema = baseInputSchema(list);
    expect(schema.required ?? []).not.toContain("pageSize");
    expect((schema.properties as Record<string, JsonSchema>).pageSize).toMatchObject({
      type: "integer",
      minimum: 1,
      maximum: 100,
      default: 20,
    });
  });

  test("a closed vocabulary is published as an enum", () => {
    const create = capabilityFor("chart.create", administrator);
    if (!create) throw new Error("chart.create is not registered");
    const chartType = (baseInputSchema(create).properties as Record<string, JsonSchema>).chart_type;
    expect(chartType?.enum).toEqual([
      "line",
      "bar",
      "pie",
      "area",
      "scatter",
      "heatmap",
      "gauge",
      "funnel",
      "sankey",
      "treemap",
    ]);
  });
});

describe("what each seeded role is offered", () => {
  test("the administrator is offered everything", () => {
    expect(names(capabilitiesFor(administrator))).toEqual(names(CAPABILITIES));
  });

  test("an NL-query-only account is offered nothing", () => {
    expect(capabilitiesFor(nlQueryUser)).toEqual([]);
  });

  test("a viewer reads and changes nothing", () => {
    const offered = capabilitiesFor(viewer);
    expect(offered.length).toBeGreaterThan(0);
    for (const capability of offered) expect(capability.effect).toBe("read");
    expect(names(offered)).toContain("query.run");
    expect(names(offered)).not.toContain("job.list");
  });

  test("an analyst may schedule jobs through job:execute, and may not delete a dashboard", () => {
    const offered = names(capabilitiesFor(analyst));
    expect(offered).toContain("job.schedule");
    expect(offered).toContain("report.delete");
    expect(offered).toContain("dashboard.update");
    expect(offered).not.toContain("dashboard.delete");
  });

  test("a reporting role made from %%rbac reads reports, charts and dashboards only", () => {
    expect(names(capabilitiesFor(reportingRole)).sort()).toEqual(
      [
        "catalog.search",
        "chart.get",
        "chart.list",
        "chart.show",
        "dashboard.get",
        "dashboard.list",
        "dashboard.widget.list",
        "report.get",
        "report.list",
        "report.preview",
      ].sort()
    );
  });

  test("search is offered to a role that may view any one kind it searches", () => {
    const chartsOnly = { ...viewer, roles: ["Chart Reader"], permissions: ["chart:view"] };
    expect(names(capabilitiesFor(chartsOnly))).toContain("catalog.search");
    expect(names(capabilitiesFor(chartsOnly))).not.toContain("report.preview");
  });

  test("the assistant's two reads are immediate, unconfirmed reads", () => {
    for (const name of ["catalog.search", "report.preview"]) {
      const capability = capabilityFor(name, administrator);
      expect(capability?.effect).toBe("read");
      expect(capability?.confirm).toBe(false);
      expect(capability?.longRunning).toBe(false);
    }
  });

  test("a refused name is answered as an unknown one", () => {
    expect(capabilityFor("report.delete", viewer)).toBeUndefined();
    expect(capabilityFor("report.obliterate", administrator)).toBeUndefined();
    expect(capabilityFor("report.delete", administrator)?.name).toBe("report.delete");
  });
});
