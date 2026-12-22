/**
 * Searching the catalogue: reports, charts, dashboards and saved queries in one call, each kind
 * only when the caller's role may view it. The same service `GET /api/search` calls.
 */

import { z } from "zod/v4";
import { CATALOG_SEARCH_MAX_LIMIT, searchCatalog } from "@/lib/services/catalog";
import { defineCapability } from "../types";
import { serviceCall } from "./common";

export const catalogCapabilities = [
  defineCapability({
    name: "catalog.search",
    title: "Search reports, charts, dashboards and queries",
    description:
      "Find reports, charts, dashboards and saved queries whose name or description contains the words. Returns each match's kind, id, name and description — never SQL and never data. Open or run a match with that kind's own tool (report.get, report.preview, chart.get, chart.show, dashboard.get).",
    input: z.strictObject({
      q: z.string().trim().min(1).max(200).describe("Words to look for in names and descriptions."),
      limit: z
        .number()
        .int()
        .min(1)
        .max(CATALOG_SEARCH_MAX_LIMIT)
        .default(10)
        .describe("The most matches of each kind."),
    }),
    permission: { resource: "report", actions: ["view"] },
    alsoPermittedBy: [
      { resource: "chart", actions: ["view"] },
      { resource: "dashboard", actions: ["view"] },
      { resource: "query", actions: ["view"] },
    ],
    effect: "read",
    confirm: false,
    longRunning: false,
    handler: (input, context) => searchCatalog(serviceCall(context, "catalog.search"), input),
  }),
];
