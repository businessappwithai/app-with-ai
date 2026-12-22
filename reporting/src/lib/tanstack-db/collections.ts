/**
 * Client-side collections: state that lives in this browser tab and nowhere else — the active
 * cross-filters, chart drafts, dashboard edit state and the query history. Each is a TanStack DB
 * local-only collection; nothing here is synchronised with the server, and the saved reports,
 * charts and dashboards themselves are read through the API.
 */

import { createCollection, localOnlyCollectionOptions } from "@tanstack/db";
import { z } from "zod";

// Active Filters schema
const activeFiltersSchema = z.object({
  id: z.string(),
  sourceWidgetId: z.string(),
  column: z.string(),
  values: z.array(z.unknown()),
  operator: z.enum(["eq", "in", "range"]),
  affectedWidgets: z.array(z.string()),
});

export type ActiveFilter = z.infer<typeof activeFiltersSchema>;

export const activeFiltersCollection = createCollection(
  localOnlyCollectionOptions({
    id: "active-filters",
    schema: activeFiltersSchema,
    getKey: (item) => item.id,
  })
);

// Chart Draft schema
const chartDraftSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  chartType: z.string(),
  chartConfig: z.unknown(),
  dataMapping: z.unknown(),
  savedQueryId: z.string().optional(),
  lastEditedAt: z.string(),
});

export type ChartDraft = z.infer<typeof chartDraftSchema>;

export const chartDraftCollection = createCollection(
  localOnlyCollectionOptions({
    id: "chart-drafts",
    schema: chartDraftSchema,
    getKey: (item) => item.id,
  })
);

// Dashboard State schema
const dashboardStateSchema = z.object({
  dashboardId: z.string(),
  editMode: z.boolean(),
  activeWidgetId: z.string().optional(),
  layoutConfig: z.unknown(),
  lastModified: z.string(),
});

export type DashboardState = z.infer<typeof dashboardStateSchema>;

export const dashboardStateCollection = createCollection(
  localOnlyCollectionOptions({
    id: "dashboard-state",
    schema: dashboardStateSchema,
    getKey: (item) => item.dashboardId,
  })
);

// Query History schema
const queryHistorySchema = z.object({
  id: z.string(),
  sql: z.string(),
  executedAt: z.string(),
  rowCount: z.number(),
  durationMs: z.number(),
  error: z.string().optional(),
});

export type QueryHistory = z.infer<typeof queryHistorySchema>;

export const queryHistoryCollection = createCollection(
  localOnlyCollectionOptions({
    id: "query-history",
    schema: queryHistorySchema,
    getKey: (item) => item.id,
  })
);

// Reports List schema
const reportsSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  dataSourceId: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type Report = z.infer<typeof reportsSchema>;

export const reportsCollection = createCollection(
  localOnlyCollectionOptions({
    id: "reports",
    schema: reportsSchema,
    getKey: (item) => item.id,
  })
);

// Charts List schema
const chartsSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  chartType: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type Chart = z.infer<typeof chartsSchema>;

export const chartsCollection = createCollection(
  localOnlyCollectionOptions({
    id: "charts",
    schema: chartsSchema,
    getKey: (item) => item.id,
  })
);

// Dashboards List schema
const dashboardsSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
  isPublic: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type Dashboard = z.infer<typeof dashboardsSchema>;

export const dashboardsCollection = createCollection(
  localOnlyCollectionOptions({
    id: "dashboards",
    schema: dashboardsSchema,
    getKey: (item) => item.id,
  })
);
