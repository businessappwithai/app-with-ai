/**
 * Workflows — list page.
 *
 * Shows all workflows (kind != state) in a paginated table with entity
 * filter and search. Each row links to its detail/edit page.
 *
 * Workflows list page.
 */

import { useOperationLabels } from "@/lib/operation-label";
import { useQuery, useMutation, useQueryClient, keepPreviousData } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import {
  ArrowLeft,
  CheckCircle,
  ChevronLeft,
  ChevronRight,
  Edit,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  XCircle,
  Zap,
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
import { ruleEntityLabel, useRuleEntities } from "@/hooks/use-rule-entities";
import { rich, t, formatLocale } from "@/lib/translate";

export const Route = createFileRoute("/admin/workflows-list")({
  component: WorkflowsListPage,
});

/* ── Types ─────────────────────────────────────────────────────────── */

interface WorkflowRow {
  id: string;
  name: string;
  entity_name: string;
  kind: string;
  operation: string;
  trigger_type?: string;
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

function WorkflowsListPage() {
  const operations = useOperationLabels();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchQuery, setSearchQuery] = useState("");
  const [entityFilter, setEntityFilter] = useState<string>("");
  const [page, setPage] = useState(0);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [itemToDelete, setItemToDelete] = useState<WorkflowRow | null>(null);

  const { data: entities = [] } = useRuleEntities();
  const entityLabel = (tableName: string) => ruleEntityLabel(entities, tableName);

  const buildParams = () => {
    const params = new URLSearchParams();
    params.set("limit", String(PAGE_SIZE));
    params.set("offset", String(page * PAGE_SIZE));
    if (entityFilter) params.set("entityName", entityFilter);
    return params.toString();
  };

  const { data: wfPage, isLoading } = useQuery<PaginatedWorkflows>({
    queryKey: ["workflow-definitions", "workflows", page, entityFilter],
    queryFn: () => apiClient.get<PaginatedWorkflows>(`/workflow-definitions?${buildParams()}`),
    placeholderData: keepPreviousData,
  });

  const allItems = wfPage?.items ?? [];
  const items = allItems.filter((w) => w.kind !== "state");
  const totalItems = wfPage?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));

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

  const entityNames = Array.from(new Set(items.map((i) => i.entity_name)));

  const deleteWf = useMutation({
    mutationFn: async (item: WorkflowRow) => {
      await apiClient.delete(`/workflow-definitions/${item.id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["workflow-definitions"] });
      toast.success(t("workflows.workflowDeleted"));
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
              { label: t("adminPages.workflows") },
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
            <Zap className="w-4 h-4 text-primary" />
            <h1 className="font-display text-lg font-semibold">{t("common.workflows")}</h1>
            <WindowHelpButton windowName="Workflows" entityLabel={t("common.workflows")} />
            <div className="ms-auto flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={refetch} disabled={isLoading}>
                <RefreshCw className={`h-3.5 w-3.5 me-1.5 ${isLoading ? "animate-spin" : ""}`} />
                {t("common.refresh")}
              </Button>
              <Link to="/admin/workflow-definitions/new" search={{ kind: "automation" }}>
                <Button size="sm" className="gap-1.5">
                  <Plus className="w-3.5 h-3.5" />
                  {t("workflows.newWorkflow")}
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
            <p className="text-xs text-muted-foreground mb-1">{t("workflows.totalWorkflows")}</p>
            <p className="text-2xl font-bold text-primary">{totalItems}</p>
          </div>
          <div className="rounded-lg border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground mb-1">{t("common.active")}</p>
            <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
              {items.filter((i) => i.is_active).length}
            </p>
          </div>
          <div className="rounded-lg border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground mb-1">{t("common.showing")}</p>
            <p className="text-2xl font-bold text-muted-foreground">{t("common.countOf", { shown: filtered.length, total: totalItems })}</p>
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
        ) : filtered.length === 0 ? (
          <div className="text-center py-16 border rounded-lg">
            <Zap className="h-10 w-10 text-muted-foreground/40 mx-auto mb-3" />
            <p className="text-muted-foreground">
              {searchQuery || entityFilter
                ? t("workflows.noWorkflowsMatchFilters")
                : t("workflows.noWorkflowsYetCreateOne")}
            </p>
            <Link to="/admin/workflow-definitions/new" search={{ kind: "automation" }} className="inline-block mt-4">
              <Button variant="outline" size="sm">
                <Plus className="h-3.5 w-3.5 me-1.5" />
                {t("workflows.newWorkflow")}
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
                  <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t("common.operation")}</th>
                  <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t("common.trigger")}</th>
                  <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t("common.status")}</th>
                  <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t("common.updated")}</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {filtered.map((item) => {
                  const isFromModel = item.source === "model";
                  return (
                    <tr key={item.id} className="hover:bg-muted/40">
                      <td className="px-4 py-3">
                        <Link
                          to={`/admin/workflow-definitions/${item.id}/edit` as any}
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
                        <span className="text-xs font-medium">{operations.name(item.operation, item.entity_name)}</span>
                      </td>
                      <td className="px-4 py-3">
                        {item.trigger_type === "rule" ? (
                          <span className="text-xs text-muted-foreground">{t("workflows.triggeredByRule")}</span>
                        ) : (
                          <span className="text-xs text-muted-foreground">{item.trigger_type ?? "automatic"}</span>
                        )}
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
                          <Link to={`/admin/workflow-definitions/${item.id}/edit` as string}>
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
            <AlertDialogTitle>{t("workflows.deleteWorkflow")}</AlertDialogTitle>
            <AlertDialogDescription>
              {rich("workflows.willPermanentlyRemovedCannotUndone", { name: <strong>{itemToDelete?.name}</strong> })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => itemToDelete && deleteWf.mutate(itemToDelete)}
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
