import { describe, expect, test } from "bun:test";
import { AppError } from "@/lib/errors/app-error";
import { callerEnumIssues, dispatch, redact } from "../dispatch";
import type { CapabilityContext } from "../types";
import { administrator, viewer } from "./roles";

const asAdministrator: CapabilityContext = { actor: administrator, surface: "mcp" };
const asViewer: CapabilityContext = { actor: viewer, surface: "mcp" };

async function refusal(promise: Promise<unknown>): Promise<AppError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof AppError) return error;
    throw error;
  }
  throw new Error("expected a refusal");
}

describe("finding the capability", () => {
  test("a refused capability is answered exactly as one that does not exist", async () => {
    const refused = await refusal(dispatch("report.delete", { id: "r1" }, asViewer));
    const unknown = await refusal(dispatch("report.obliterate", { id: "r1" }, asViewer));
    expect(refused.statusCode).toBe(404);
    expect(refused.code).toBe("NOT_FOUND");
    expect(unknown.code).toBe(refused.code);
    expect(refused.message).toBe('No capability named "report.delete" is available to you');
    expect(unknown.message).toBe('No capability named "report.obliterate" is available to you');
  });
});

describe("parsing the input", () => {
  test("each problem is named by its path, and no value is repeated back", async () => {
    const error = await refusal(
      dispatch(
        "chart.create",
        { name: "", chart_type: "donut-of-secrets", chart_config: {}, owner: "someone-else" },
        asAdministrator
      )
    );
    expect(error.statusCode).toBe(422);
    expect(error.code).toBe("VALIDATION_ERROR");
    const issues = (error.details?.issues ?? []) as Array<{ path: string; message: string }>;
    const paths = issues.map((issue) => issue.path);
    expect(paths).toContain("name");
    expect(paths).toContain("chart_type");
    // The unknown field is refused, not silently dropped.
    expect(issues.some((issue) => issue.message.includes("owner"))).toBe(true);
    expect(JSON.stringify(issues)).not.toContain("donut-of-secrets");
  });

  test("a whole-object rule is reported against the field it is about", async () => {
    const error = await refusal(
      dispatch("dashboard.widget.add", { dashboardId: "d1", widgetType: "chart" }, asAdministrator)
    );
    const issues = (error.details?.issues ?? []) as Array<{ path: string; message: string }>;
    expect(issues).toContainEqual({ path: "chartId", message: "A chart widget needs chartId" });
  });

  test("an invalid cron expression is refused before anything is written", async () => {
    const error = await refusal(
      dispatch(
        "job.schedule",
        { name: "Weekly", job_type: "report", target_id: "r1", schedule_cron: "every monday" },
        asAdministrator
      )
    );
    const issues = (error.details?.issues ?? []) as Array<{ path: string }>;
    expect(issues.map((issue) => issue.path)).toEqual(["schedule_cron"]);
  });
});

describe("confirmation", () => {
  test("a destructive capability does not run until the call is confirmed", async () => {
    const outcome = await dispatch("report.delete", { id: "r1" }, asAdministrator);
    expect(outcome).toEqual({
      status: "confirmation_required",
      capability: "report.delete",
      title: "Delete a report",
      effect: "destructive",
      input: { id: "r1" },
    });
  });

  test("what is put to the person is the input as it will run, defaults filled in", async () => {
    const outcome = await dispatch(
      "job.schedule",
      { name: "Monday pipeline", job_type: "export", target_id: "q1", schedule_cron: "0 7 * * 1" },
      asAdministrator
    );
    expect(outcome.status).toBe("confirmation_required");
    if (outcome.status !== "confirmation_required") return;
    expect(outcome.input).toEqual({
      name: "Monday pipeline",
      job_type: "export",
      target_id: "q1",
      schedule_cron: "0 7 * * 1",
      parameters: { format: "csv" },
      is_active: true,
    });
  });
});

describe("caller-dependent values", () => {
  test("a value outside the caller's choices is refused by its path", () => {
    expect(
      callerEnumIssues({ dataSourceId: "billing" }, { dataSourceId: ["crm-app", "warehouse"] })
    ).toEqual([{ path: "dataSourceId", message: "Not one of the values available to you" }]);
  });

  test("a value among them, or a field left out, passes", () => {
    const enums = { dataSourceId: ["crm-app"] };
    expect(callerEnumIssues({ dataSourceId: "crm-app" }, enums)).toEqual([]);
    expect(callerEnumIssues({}, enums)).toEqual([]);
  });

  test("with no choices at all, any value is refused", () => {
    expect(callerEnumIssues({ dataSourceId: "crm-app" }, { dataSourceId: [] })).toHaveLength(1);
  });
});

describe("removing sensitive output", () => {
  const page = {
    items: [
      { id: "j1", name: "Weekly", notification_config: '{"to":["cfo@corp.example"]}' },
      { id: "j2", name: "Daily", notification_config: null },
    ],
    meta: { total: 2, page: 0, pageSize: 50 },
  };

  test("an items. path removes the field from every row", () => {
    expect(redact(page, ["items.notification_config"])).toEqual({
      items: [
        { id: "j1", name: "Weekly" },
        { id: "j2", name: "Daily" },
      ],
      meta: { total: 2, page: 0, pageSize: 50 },
    });
  });

  test("the service's own object is left as it was", () => {
    redact(page, ["items.notification_config"]);
    expect(page.items[0]?.notification_config).toBe('{"to":["cfo@corp.example"]}');
  });

  test("a result with nothing to remove is returned as it is", () => {
    expect(redact(page, undefined)).toBe(page);
    expect(redact(null, ["items.x"])).toBeNull();
  });
});
