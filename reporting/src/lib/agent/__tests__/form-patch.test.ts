import { describe, expect, test } from "bun:test";
import { z } from "zod/v4";
import { checkPatch, isFormCapability } from "../form-patch";
import { capabilityFor } from "../registry";
import { defineCapability } from "../types";
import { administrator } from "./roles";

function capability(name: string) {
  const found = capabilityFor(name, administrator);
  if (!found) throw new Error(`${name} is not in the registry`);
  return found;
}

describe("which capabilities a form can fill", () => {
  test("creating and changing are forms; reading, removing and long tasks are not", () => {
    expect(isFormCapability(capability("chart.create"))).toBe(true);
    expect(isFormCapability(capability("job.schedule"))).toBe(true);
    expect(isFormCapability(capability("chart.list"))).toBe(false);
    expect(isFormCapability(capability("chart.delete"))).toBe(false);
    expect(isFormCapability(capability("report.export"))).toBe(false);
  });
});

describe("what may go into a form", () => {
  test("valid fields are accepted as given", async () => {
    const check = await checkPatch(capability("chart.create"), administrator, {}, {
      name: "Quarterly pipeline",
      chart_type: "bar",
    });
    expect(check.accepted).toEqual({ name: "Quarterly pipeline", chart_type: "bar" });
    expect(check.rejected).toEqual([]);
  });

  test("a field the capability does not have is refused, and never reaches the form", async () => {
    const check = await checkPatch(capability("chart.create"), administrator, {}, {
      name: "Quarterly pipeline",
      created_by: "someone-else",
      id: "x",
    });
    expect(check.accepted).toEqual({ name: "Quarterly pipeline" });
    expect(check.rejected.map((r) => [r.field, r.code]).sort()).toEqual([
      ["created_by", "NOT_A_FIELD"],
      ["id", "NOT_A_FIELD"],
    ]);
  });

  test("an invalid value is refused by name and rule, and the value is not repeated", async () => {
    const secret = "donut-of-secrets-7731";
    const check = await checkPatch(capability("chart.create"), administrator, {}, {
      name: "Pipeline",
      chart_type: secret,
    });
    expect(check.accepted).toEqual({ name: "Pipeline" });
    expect(check.rejected).toHaveLength(1);
    expect(check.rejected[0]?.field).toBe("chart_type");
    expect(check.rejected[0]?.code).toBe("INVALID");
    expect(JSON.stringify(check)).not.toContain(secret);
  });

  test("one bad field does not hold back a good one", async () => {
    const check = await checkPatch(capability("job.schedule"), administrator, {}, {
      name: "Weekly sales",
      schedule_cron: "every monday",
    });
    expect(check.accepted).toEqual({ name: "Weekly sales" });
    expect(check.rejected[0]?.field).toBe("schedule_cron");
  });

  test("a cron schedule that parses is accepted", async () => {
    const check = await checkPatch(capability("job.schedule"), administrator, {}, {
      schedule_cron: "0 7 * * 1",
    });
    expect(check.accepted).toEqual({ schedule_cron: "0 7 * * 1" });
  });

  test("what is still missing is what the form lacks, counting what it already holds", async () => {
    const empty = await checkPatch(capability("chart.create"), administrator, {}, { name: "Pipeline" });
    expect(empty.missing.sort()).toEqual(["chart_config", "chart_type"]);

    const partlyFilled = await checkPatch(
      capability("chart.create"),
      administrator,
      { name: "Pipeline", chart_config: {} },
      { chart_type: "bar" }
    );
    expect(partlyFilled.missing).toEqual([]);
    expect(partlyFilled.accepted).toEqual({ chart_type: "bar" });
  });

  test("a blank value on the form counts as missing, not as a value", async () => {
    const check = await checkPatch(
      capability("chart.create"),
      administrator,
      { name: "", chart_type: "", chart_config: {} },
      { chart_type: "pie" }
    );
    expect(check.missing).toEqual(["name"]);
  });

  test("a field outside the values this caller may choose is refused", async () => {
    const restricted = defineCapability({
      name: "thing.create",
      title: "Create a thing",
      description: "A capability whose source depends on who asks.",
      input: z.strictObject({ name: z.string().min(1), source: z.string() }),
      permission: { resource: "report", actions: ["create"] },
      effect: "write",
      confirm: true,
      longRunning: false,
      callerEnums: async () => ({ source: ["ds-allowed"] }),
      handler: async () => ({}),
    });
    const check = await checkPatch(restricted, administrator, {}, {
      name: "Thing",
      source: "ds-forbidden",
    });
    expect(check.accepted).toEqual({ name: "Thing" });
    expect(check.rejected[0]).toMatchObject({ field: "source", code: "INVALID" });

    const allowed = await checkPatch(restricted, administrator, {}, { source: "ds-allowed" });
    expect(allowed.accepted).toEqual({ source: "ds-allowed" });
  });
});

describe("the fields a form offers", () => {
  test("a field the form does not show is not fillable even when the capability has it", async () => {
    const check = await checkPatch(
      capability("chart.update"),
      administrator,
      { id: "c-1" },
      { id: "c-2", name: "Renamed" },
      ["name", "description"]
    );
    expect(check.accepted).toEqual({ name: "Renamed" });
    expect(check.rejected.map((r) => [r.field, r.code])).toEqual([["id", "NOT_A_FIELD"]]);
  });
});

describe("a record's identity", () => {
  test("the id the form holds is validated with the rest and never asked for", async () => {
    const offered = ["name", "description", "chart_type", "chart_config", "data_mapping", "saved_query_id"];
    const held = await checkPatch(capability("chart.update"), administrator, { id: "c-1" }, { name: "Renamed" }, offered);
    expect(held.accepted).toEqual({ name: "Renamed" });
    expect(held.missing).toEqual([]);
  });
});
