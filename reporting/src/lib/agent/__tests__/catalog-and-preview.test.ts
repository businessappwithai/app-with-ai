/**
 * The two reads the chat assistant needs from this platform over MCP, `catalog.search` and
 * `report.preview`, held to what `GET /api/search` and `GET /api/reports/:id/data` allow: the
 * same services, so a caller is refused in the same place. The refusals checked here fire before
 * any database is touched; the query-access refusal (`decideQueryRun`) is held by the generated
 * suite `30-reporting-mcp`, which runs against a real platform.
 */

import { describe, expect, test } from "bun:test";
import { searchableKinds, searchCatalog } from "@/lib/services/catalog";
import { pageOf, reportRows } from "@/lib/services/report-data";
import { REPORT_PREVIEW_MAX_ROWS } from "../capabilities/reports";
import { baseInputSchema, type JsonSchema } from "../json-schema";
import { toolNameOf } from "@/lib/mcp/protocol";
import { capabilitiesFor, capabilityFor } from "../registry";
import { administrator, analyst, nlQueryUser, reportingRole, viewer } from "./roles";

describe("catalog.search", () => {
  test("searches exactly the kinds the caller's role may view", () => {
    expect(searchableKinds(administrator)).toEqual(["report", "chart", "dashboard", "query"]);
    expect(searchableKinds(viewer)).toEqual(["report", "chart", "dashboard", "query"]);
    expect(searchableKinds(analyst)).toEqual(["report", "chart", "dashboard", "query"]);
    expect(searchableKinds(reportingRole)).toEqual(["report", "chart", "dashboard"]);
    expect(searchableKinds(nlQueryUser)).toEqual([]);
  });

  test("a role without report:view finds no reports", () => {
    const chartsOnly = { ...viewer, permissions: ["chart:view"], roles: ["Chart Reader"] };
    expect(searchableKinds(chartsOnly)).toEqual(["chart"]);
  });

  test("blank words search nothing", async () => {
    expect(await searchCatalog({ actor: administrator }, { q: "   ", limit: 10 })).toEqual({
      items: [],
    });
  });

  test("is not offered to an account that may view none of the kinds", () => {
    expect(capabilityFor("catalog.search", nlQueryUser)).toBeUndefined();
  });

  test("takes words and a bounded limit, and nothing else", () => {
    const search = capabilityFor("catalog.search", administrator);
    if (!search) throw new Error("catalog.search is not registered");
    const properties = baseInputSchema(search).properties as Record<string, JsonSchema>;
    expect(Object.keys(properties).sort()).toEqual(["limit", "q"]);
    expect(properties.limit).toMatchObject({ maximum: 50, default: 10 });
  });
});

describe("report.preview", () => {
  test("is capped at 50 rows", () => {
    const preview = capabilityFor("report.preview", administrator);
    if (!preview) throw new Error("report.preview is not registered");
    const rows = (baseInputSchema(preview).properties as Record<string, JsonSchema>).rows;
    expect(REPORT_PREVIEW_MAX_ROWS).toBe(50);
    expect(rows).toMatchObject({ maximum: 50, default: 20 });
    expect(preview.input.safeParse({ id: "r1", rows: 51 }).success).toBe(false);
  });

  test("is not offered without report:view, and the service refuses it the same way", async () => {
    expect(capabilityFor("report.preview", nlQueryUser)).toBeUndefined();
    await expect(
      reportRows({ actor: nlQueryUser }, "any-report", { page: 0, pageSize: 20 })
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("a page of a report", () => {
  test("is asked of the database when the query has no LIMIT", () => {
    const page = pageOf("SELECT name FROM a", 2, 5);
    expect(page.sql).toBe("SELECT name FROM a LIMIT 5 OFFSET 10");
    expect(page.cut([1, 2])).toEqual([1, 2]);
  });

  test("is cut from the rows when the query has one, so page two is not page one again", () => {
    const sql = "SELECT name FROM a ORDER BY revenue DESC LIMIT 10";
    const ten = Array.from({ length: 10 }, (_, i) => i);
    expect(pageOf(sql, 0, 4).sql).toBe(sql);
    expect(pageOf(sql, 0, 4).cut(ten)).toEqual([0, 1, 2, 3]);
    expect(pageOf(sql, 2, 4).cut(ten)).toEqual([8, 9]);
  });
});

describe("over MCP", () => {
  test("a reporting role made from %%rbac is listed both tools, under the names the assistant calls", () => {
    const tools = capabilitiesFor(reportingRole).map((capability) => toolNameOf(capability.name));
    expect(tools).toContain("catalog_search");
    expect(tools).toContain("report_preview");
    // The definitions and the chart the assistant reads alongside them.
    for (const name of ["report_get", "chart_get", "dashboard_get", "chart_show"]) {
      expect(tools).toContain(name);
    }
  });
});
