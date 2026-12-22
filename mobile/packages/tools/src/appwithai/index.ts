import { z } from "zod";
import type { Tool } from "@lap/agent-domain";
import { BusinessDataTool, type BusinessDataToolDeps } from "../shipping/BusinessDataTool.js";

/**
 * ADR-0014 — the AppWithAI tool set. It is fixed and versioned (I-11): what a record type is
 * called and which fields it has comes from the application's dictionary at call time, read as
 * the person asking, so administrators changing a window never changes these tools.
 *
 * Every tool is read-only (D1; the person's own writes take another path, ADR-0017, ADR-0018) and every answer depends on who asks, so every cache entry is
 * keyed by the session's subject (F3). A cold call is four sequential requests, hence 8 s (D5).
 */
const TIMEOUT_MS = 8_000;
/** What a person calls it: they know their application by its own name, not by what generated it. */
const APP = "Application";
const REPORTS = "Reporting platform";

/** A record type as the person sees it: its label ("Fee Invoice"), never a guessed table. */
const EntitySchema = z.string().min(1).max(80)
  .describe("Record type, by the name the application shows (from appwithai.entities.list)");
/** Held to the same shape the gateway allows in a path. */
const IdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "expected an id");
const norm = (v: unknown): string => String(v ?? "").trim().toLowerCase();

export const APPWITHAI_TOOL_IDS = [
  "appwithai.entities.list",
  "appwithai.dictionary.describe",
  "appwithai.record.search",
  "appwithai.record.get",
  "appwithai.record.actions",
  "reporting.search",
  "reporting.report.run",
  "reporting.chart.data",
  "reporting.dashboard.get",
] as const;

export function createAppWithAITools(deps: BusinessDataToolDeps): Tool[] {
  const app = { service: "appwithai", sourceTitle: APP, permissions: ["appwithai:read"],
    timeoutMs: TIMEOUT_MS, perSubject: true } as const;
  const reports = { service: "reporting", sourceTitle: REPORTS, permissions: ["reporting:read"],
    timeoutMs: TIMEOUT_MS, perSubject: true, maxAgeMs: 5 * 60_000 } as const;

  return [
    new BusinessDataTool({
      ...app,
      id: "appwithai.entities.list",
      name: "List record types",
      description: "Lists the record types (entities) this person may read in the application.",
      operation: "list_entities",
      input: z.object({}),
      maxAgeMs: 10 * 60_000,
      cacheKey: () => "appwithai:entities",
    }, deps),

    new BusinessDataTool({
      ...app,
      id: "appwithai.dictionary.describe",
      name: "Describe a record type",
      description: "Returns a record type's fields as the form shows them: label, help, " +
        "required, status, the values a closed list allows, and what a reference points at.",
      operation: "describe_entity",
      input: z.object({ entity: EntitySchema }),
      maxAgeMs: 10 * 60_000,
      cacheKey: (a) => `appwithai:describe:${norm(a["entity"])}`,
    }, deps),

    new BusinessDataTool({
      ...app,
      id: "appwithai.record.search",
      name: "Search records",
      description: "Searches one record type and returns up to 20 records with the fields the " +
        "list shows. Set awaiting=true for records waiting on this person.",
      operation: "search_records",
      input: z.object({
        entity: EntitySchema,
        search: z.string().max(120).optional().describe("Text to search for"),
        awaiting: z.boolean().optional().describe("Only records waiting for this person"),
        limit: z.number().int().min(1).max(20).optional(),
      }),
      // Always asked: a list answered from a minute ago would show a record as it was before the
      // person's own edit or button (ADR-0018). What was read is still kept for offline (I-13).
      maxAgeMs: 0,
      cacheKey: (a) => `appwithai:search:${norm(a["entity"])}:${norm(a["search"])}:` +
        `${a["awaiting"] === true ? "awaiting" : ""}:${String(a["limit"] ?? "")}`,
    }, deps),

    new BusinessDataTool({
      ...app,
      id: "appwithai.record.get",
      name: "Get a record",
      description: "Returns one record with every field its form shows.",
      operation: "get_record",
      input: z.object({ entity: EntitySchema, id: IdSchema.describe("The record's id") }),
      maxAgeMs: 0,
      cacheKey: (a) => `appwithai:record:${norm(a["entity"])}:${String(a["id"])}`,
    }, deps),

    new BusinessDataTool({
      ...app,
      id: "appwithai.record.actions",
      name: "List a record's actions",
      description: "Lists the action buttons this person may press on a record now. " +
        "Only the person presses one, on the record's card; no tool can.",
      operation: "list_actions",
      input: z.object({ entity: EntitySchema, id: IdSchema.describe("The record's id") }),
      maxAgeMs: 0,
      cacheKey: (a) => `appwithai:actions:${norm(a["entity"])}:${String(a["id"])}`,
    }, deps),

    new BusinessDataTool({
      ...reports,
      id: "reporting.search",
      name: "Find reports, charts and dashboards",
      description: "Lists reports, charts or dashboards, all of a kind or those matching some words. Names and ids only.",
      operation: "search",
      input: z.object({
        kind: z.enum(["report", "chart", "dashboard"]).optional().describe("Leave out to search every kind"),
        query: z.string().min(1).max(120).optional().describe("Words from the name; leave out to list the kind"),
      }),
      cacheKey: (a) => `reporting:search:${norm(a["kind"] ?? "any")}:${norm(a["query"] ?? "")}`,
    }, deps),

    new BusinessDataTool({
      ...reports,
      id: "reporting.report.run",
      name: "Run a report",
      description: "Runs a report (by id from reporting.search) and returns up to 50 rows.",
      operation: "run_report",
      input: z.object({ reportId: IdSchema.describe("Report id from reporting.search") }),
      cacheKey: (a) => `reporting:report:${String(a["reportId"])}`,
    }, deps),

    new BusinessDataTool({
      ...reports,
      id: "reporting.chart.data",
      name: "Get a chart's data",
      description: "Returns the rows behind a chart (by id), up to 50.",
      operation: "chart_data",
      input: z.object({ chartId: IdSchema.describe("Chart id from reporting.search or a dashboard") }),
      cacheKey: (a) => `reporting:chart:${String(a["chartId"])}`,
    }, deps),

    new BusinessDataTool({
      ...reports,
      id: "reporting.dashboard.get",
      name: "Open a dashboard",
      description: "Returns a dashboard's name and the charts and reports on it.",
      operation: "get_dashboard",
      input: z.object({ dashboardId: IdSchema.describe("Dashboard id from reporting.search") }),
      cacheKey: (a) => `reporting:dashboard:${String(a["dashboardId"])}`,
    }, deps),
  ];
}
