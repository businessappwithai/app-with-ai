/**
 * State Flows — list page.
 *
 * Shows all state flows (kind = state) in a paginated table with entity
 * filter and search. Each row opens /admin/state-flows/$id, which hands the
 * flow to the shared workflow-definition page and its StateFlowEditor.
 */

import { useOperationLabels } from "@/lib/operation-label";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { Fragment, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  Edit,
  GitBranch,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { ADBreadcrumb } from "@/components/admin/ad-breadcrumb";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WindowHelpButton } from "@/components/admin/window-help-button";
import { apiClient } from "@/lib/api-client";
import { LIFECYCLES_QUERY_KEY, useLifecycles } from "@/lib/use-lifecycles";
import { isLifecycleOverridden, LIFECYCLES } from "@/lib/lifecycle";
import { stateKey, useLabels } from "@/lib/labels";
import { MODEL_WORKFLOWS } from "@/lib/model-logic";
import { RULE_MODEL } from "@/lib/rule-model";
import { ruleEntityLabel, useRuleEntities } from "@/hooks/use-rule-entities";
import { rich, t, formatLocale } from "@/lib/translate";

export const Route = createFileRoute("/admin/state-flows/")({
  component: StateFlowsListPage,
});

/* ── Types ─────────────────────────────────────────────────────────── */

interface WorkflowRow {
  id: string;
  name: string;
  entity_name: string;
  kind: string;
  operation: string;
  source?: string;
  is_active: boolean;
  description?: string;
  created_at: string;
  updated_at?: string;
}

interface PaginatedWorkflows {
  items: WorkflowRow[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

/* ── Component ─────────────────────────────────────────────────────── */

const PAGE_SIZE = 25;

function StateFlowsListPage() {
  const operations = useOperationLabels();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchQuery, setSearchQuery] = useState("");
  const [entityFilter, setEntityFilter] = useState<string>("");
  const [page, setPage] = useState(0);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [itemToDelete, setItemToDelete] = useState<WorkflowRow | null>(null);

  const labels = useLabels();
  useLifecycles();
  const [openTable, setOpenTable] = useState<string | null>(null);
  const { data: entities = [] } = useRuleEntities();
  const entityLabel = (tableName: string) => ruleEntityLabel(entities, tableName);

  const buildParams = () => {
    const params = new URLSearchParams();
    params.set("limit", String(PAGE_SIZE));
    params.set("offset", String(page * PAGE_SIZE));
    params.set("kind", "state");
    if (entityFilter) params.set("entityName", entityFilter);
    return params.toString();
  };

  const { data: sfPage, isLoading } = useQuery<PaginatedWorkflows>({
    queryKey: ["workflow-definitions", "state-flows", page, entityFilter],
    queryFn: () => apiClient.get<PaginatedWorkflows>(`/workflow-definitions?${buildParams()}`),
    placeholderData: keepPreviousData,
  });

  const items = sfPage?.items ?? [];
  const totalItems = sfPage?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));

  // The flows the model declares run from the generated lifecycle, not from a stored row.
  // One redrawn in this application is stored, and listed as its row instead.
  const modelFlows = entities
    .filter((e) => LIFECYCLES[e.value]?.hasMachine && !isLifecycleOverridden(e.value))
    .map((e) => ({
      table: e.value,
      name:
        MODEL_WORKFLOWS.find(
          (w) => w.kind === "state" && RULE_MODEL.some((m) => m.name === w.entity && m.table === e.value),
        )?.name ?? e.label,
      summary: operations.summary({
        source: "model",
        entity_name: e.value,
        name: `${e.value}-on-update-workflow`,
      }),
    }));
  const modelRows = modelFlows.filter((flow) => {
    if (entityFilter && flow.table !== entityFilter) return false;
    const q = searchQuery.toLowerCase();
    return !q || flow.name.toLowerCase().includes(q) || entityLabel(flow.table).toLowerCase().includes(q);
  });
  const total = totalItems + modelFlows.length;
  const word = (table: string, state: string) => labels.name(stateKey(table, state), state);

  const filtered = searchQuery
    ? items.filter((item) => {
        const q = searchQuery.toLowerCase();
        return (
          item.name.toLowerCase().includes(q) ||
          entityLabel(item.entity_name).toLowerCase().includes(q) ||
          (item.description ?? "").toLowerCase().includes(q)
        );
      })
    : items;

  const entityNames = Array.from(
    new Set([...items.map((i) => i.entity_name), ...modelFlows.map((f) => f.table)]),
  );

  const deleteSf = useMutation({
    mutationFn: async (item: WorkflowRow) => {
      await apiClient.delete(`/workflow-definitions/${item.id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["workflow-definitions"] });
      // The table runs the model's flow again: its records' buttons change.
      queryClient.invalidateQueries({ queryKey: LIFECYCLES_QUERY_KEY });
      toast.success(t("stateFlows.stateFlowDeleted"));
      setDeleteDialogOpen(false);
      setItemToDelete(null);
    },
    onError: (error: Error) => {
      toast.error(t("tabs.deleteFailed", { message: error.message }));
    },
  });

  const refetch = () => {
    queryClient.invalidateQueries({ queryKey: ["workflow-definitions"] });
  };

  const handleDelete = (item: WorkflowRow) => {
    setItemToDelete(item);
    setDeleteDialogOpen(true);
  };

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <header className="sticky top-0 z-10 bg-card border-b border-border">
        <div className="container-swiss pt-2 pb-0">
          <ADBreadcrumb
            levels={[
              { label: t("common.administration"), onClick: () => void navigate({ to: "/admin" }) },
              { label: t("adminPages.stateFlows") },
            ]}
          />
        </div>
        <div className="container-swiss">
          <div className="flex h-14 items-center gap-3">
            <Link
              to="/admin"
              aria-label={t("common.backToAdministration")}
              className="text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <GitBranch className="w-4 h-4 text-primary" />
            <h1 className="font-display text-lg font-semibold">{t("common.stateFlows")}</h1>
            <WindowHelpButton windowName="State Flows" entityLabel={t("common.stateFlows")} />
            <div className="ms-auto flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={refetch} disabled={isLoading}>
                <RefreshCw className={`h-3.5 w-3.5 me-1.5 ${isLoading ? "animate-spin" : ""}`} />
                {t("common.refresh")}
              </Button>
              <Link to="/admin/workflow-definitions/new" search={{ kind: "state" }}>
                <Button size="sm" className="gap-1.5">
                  <Plus className="w-3.5 h-3.5" />
                  {t("stateFlows.newStateFlow")}
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </header>

      <div className="container-swiss py-6">
        {/* Stats */}
        <div className="grid grid-cols-3 gap-3 mb-6">
          <div className="rounded-lg border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground mb-1">{t("stateFlows.totalStateFlows")}</p>
            <p className="text-2xl font-bold text-primary">{total}</p>
          </div>
          <div className="rounded-lg border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground mb-1">{t("common.active")}</p>
            <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
              {items.filter((i) => i.is_active).length + modelFlows.length}
            </p>
          </div>
          <div className="rounded-lg border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground mb-1">{t("common.showing")}</p>
            <p className="text-2xl font-bold text-muted-foreground">{t("common.countOf", { shown: filtered.length + modelRows.length, total })}</p>
          </div>
        </div>

        {/* Filters */}
        <div className="flex gap-3 mb-4">
          <div className="flex-1 relative">
            <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground/70" />
            <Input
              type="text"
              placeholder={t("common.searchNameEntityDescription")}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="ps-10"
            />
          </div>
          <select
            value={entityFilter}
            onChange={(e) => { setEntityFilter(e.target.value); setPage(0); }}
            className="rounded-md border border-input bg-background px-3 py-1.5 text-sm"
          >
            <option value="">{t("common.allEntities")}</option>
            {entityNames.map((entity) => (
              <option key={entity} value={entity}>
                {entityLabel(entity)}
              </option>
            ))}
          </select>
        </div>

        {/* Table */}
        {isLoading ? (
          <div className="text-center py-16 text-muted-foreground border rounded-lg">
            {t("common.loading")}
          </div>
        ) : filtered.length === 0 && modelRows.length === 0 ? (
          <div className="text-center py-16 border rounded-lg">
            <GitBranch className="h-10 w-10 text-muted-foreground/40 mx-auto mb-3" />
            <p className="text-muted-foreground">
              {searchQuery || entityFilter
                ? t("stateFlows.noStateFlowsMatchFilters")
                : t("stateFlows.noStateFlowsYetCreate")}
            </p>
            <Link to="/admin/workflow-definitions/new" search={{ kind: "state" }} className="inline-block mt-4">
              <Button variant="outline" size="sm">
                <Plus className="h-3.5 w-3.5 me-1.5" />
                {t("stateFlows.newStateFlow")}
              </Button>
            </Link>
          </div>
        ) : (
          <div className="border rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40">
                <tr>
                  <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t("common.name")}</th>
                  <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t("common.entity")}</th>
                  <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t("common.status")}</th>
                  <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t("common.updated")}</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {page === 0 &&
                  modelRows.map((flow) => (
                    <Fragment key={flow.table}>
                      <tr className="hover:bg-muted/40" data-testid={`model-flow-${flow.table}`}>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            aria-expanded={openTable === flow.table}
                            onClick={() => setOpenTable(openTable === flow.table ? null : flow.table)}
                            className="font-medium text-primary hover:underline text-start"
                          >
                            {flow.name}
                          </button>
                          <span className="ms-2 inline-flex items-center text-[10px] px-1.5 py-0.5 rounded border border-indigo-200/60 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300">
                            {t("common.model")}
                          </span>
                          <div className="text-xs text-muted-foreground/70 mt-0.5 max-w-md">{flow.summary}</div>
                        </td>
                        <td className="px-4 py-3 text-sm">{entityLabel(flow.table)}</td>
                        <td className="px-4 py-3">
                          <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 rounded-sm">
                            <CheckCircle className="h-3 w-3" />
                            {t("common.active")}
                          </span>
                        </td>
                        <td className="px-4 py-3" />
                        <td className="px-4 py-3 text-end">
                          <Link to="/admin/automations">
                            <Button variant="ghost" size="sm" className="h-7 w-7 p-0" title={t("common.edit")}>
                              <Edit className="h-3.5 w-3.5" />
                            </Button>
                          </Link>
                        </td>
                      </tr>
                      {openTable === flow.table && (
                        <tr>
                          <td colSpan={5} className="px-4 py-3 bg-muted/20">
                            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                              {LIFECYCLES[flow.table]?.edges.map((edge) => (
                                <li key={`${edge.from}-${edge.to}-${edge.event}`} className="flex items-center gap-2 text-xs">
                                  <span className="rounded border border-border bg-card px-2 py-1">
                                    {word(flow.table, edge.from)}
                                  </span>
                                  <ArrowRight className="h-3 w-3 text-muted-foreground rtl:rotate-180" />
                                  <span className="rounded border border-border bg-card px-2 py-1">
                                    {word(flow.table, edge.to)}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  ))}
                {filtered.map((item) => {
                  const isFromModel = item.source === "model";
                  return (
                    <tr key={item.id} className="hover:bg-muted/40">
                      <td className="px-4 py-3">
                        <Link
                          to="/admin/state-flows/$id"
                          params={{ id: item.id }}
                          className="font-medium text-primary hover:underline"
                        >
                          {item.name}
                        </Link>
                        {isFromModel && (
                          <span className="ms-2 inline-flex items-center text-[10px] px-1.5 py-0.5 rounded border border-indigo-200/60 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300">
                            {t("common.model")}
                          </span>
                        )}
                        {item.description && (
                          <div className="text-xs text-muted-foreground/70 mt-0.5 truncate max-w-xs">
                            {operations.summary(item)}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className="text-sm" title={item.entity_name}>
                          {entityLabel(item.entity_name)}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {item.is_active ? (
                          <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 rounded-sm">
                            <CheckCircle className="h-3 w-3" />
                            {t("common.active")}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 bg-muted text-muted-foreground rounded-sm">
                            <XCircle className="h-3 w-3" />
                            {t("common.inactive")}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-muted-foreground">
                        {new Date(item.updated_at ?? item.created_at).toLocaleDateString(formatLocale())}
                      </td>
                      <td className="px-4 py-3 text-end">
                        <div className="flex gap-1 justify-end">
                          <Link to="/admin/state-flows/$id" params={{ id: item.id }}>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 w-7 p-0"
                              title={isFromModel ? t("common.view") : t("common.edit")}
                            >
                              <Edit className="h-3.5 w-3.5" />
                            </Button>
                          </Link>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleDelete(item)}
                            className="h-7 w-7 p-0 hover:text-red-600 dark:hover:text-red-400"
                            disabled={isFromModel}
                            title={
                              isFromModel
                                ? t("common.declaredModelRegenerateChange")
                                : t("common.delete")
                            }
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {totalItems > PAGE_SIZE && (
          <div className="flex items-center justify-between mt-4">
            <p className="text-sm text-muted-foreground">
              {t("common.showingRange", {
                from: page * PAGE_SIZE + 1,
                to: Math.min((page + 1) * PAGE_SIZE, totalItems),
                total: totalItems,
              })}
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                disabled={page === 0}
              >
                <ChevronLeft className="h-4 w-4 me-1" />
                {t("common.previous")}
              </Button>
              <span className="text-sm text-muted-foreground">
                {t("common.pageOf", { page: page + 1, pages: totalPages })}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => p + 1)}
                disabled={page >= totalPages - 1}
              >
                {t("common.next")}
                <ChevronRight className="h-4 w-4 ms-1" />
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Delete dialog */}
      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("stateFlows.deleteStateFlow")}</AlertDialogTitle>
            <AlertDialogDescription>
              {rich("stateFlows.willPermanentlyRemovedRecordsWill", { name: <strong>{itemToDelete?.name}</strong> })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => itemToDelete && deleteSf.mutate(itemToDelete)}
              className="bg-red-600 hover:bg-red-700"
            >
              {t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
