/**
 * Business Rules — list page.
 *
 * Shows all rules in a paginated table with entity filter and search.
 * Each row links to its detail/edit page; the create button links to
 * the new-rule page.
 *
 * Business Rules list page.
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
  Scale,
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
import { ruleEntityLabel, useRuleEntities } from "@/hooks/use-rule-entities";
import { rich, t, formatLocale } from "@/lib/translate";

export const Route = createFileRoute("/admin/rules-list")({
  component: RulesListPage,
});

/* ── Types ─────────────────────────────────────────────────────────── */

interface RuleRow {
  id: string;
  ruleName: string;
  entityName: string;
  operation: string;
  version: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  title?: string;
}

interface PaginatedRules {
  items: RuleRow[];
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
}

/* ── Component ─────────────────────────────────────────────────────── */

const PAGE_SIZE = 25;

function RulesListPage() {
  const operations = useOperationLabels();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchQuery, setSearchQuery] = useState("");
  const [entityFilter, setEntityFilter] = useState<string>("");
  const [page, setPage] = useState(0);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [itemToDelete, setItemToDelete] = useState<RuleRow | null>(null);

  const { data: entities = [] } = useRuleEntities();
  const entityLabel = (tableName: string) => ruleEntityLabel(entities, tableName);

  // Every rule, a page of the API at a time. Search and the entity filter run over
  // all of them: over the 25 on screen, a rule on any later page was "not found".
  const { data: allRules = [], isLoading } = useQuery<RuleRow[]>({
    queryKey: ["admin", "rules"],
    queryFn: async () => {
      const all: RuleRow[] = [];
      for (;;) {
        const next = await apiClient.get<PaginatedRules>(`/rules?limit=200&offset=${all.length}`);
        all.push(...next.items);
        if (!next.hasMore || next.items.length === 0) return all;
      }
    },
    placeholderData: keepPreviousData,
  });

  const q = searchQuery.trim().toLowerCase();
  const inEntity = entityFilter
    ? allRules.filter((item) => item.entityName === entityFilter)
    : allRules;
  const filtered = q
    ? inEntity.filter(
        (item) =>
          item.ruleName.toLowerCase().includes(q) ||
          entityLabel(item.entityName).toLowerCase().includes(q) ||
          (item.title ?? "").toLowerCase().includes(q)
      )
    : inEntity;

  const totalItems = inEntity.length;
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages - 1);
  const pageItems = filtered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);

  const entityNames = Array.from(new Set(allRules.map((i) => i.entityName)));

  const deleteRule = useMutation({
    mutationFn: async (item: RuleRow) => {
      await apiClient.delete(`/rules/${item.id}${item.isActive ? "" : "?permanent=true"}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "rules"] });
      toast.success(
        itemToDelete?.isActive ? t("rules.ruleDeactivated") : t("rules.ruleDeleted"),
      );
      setDeleteDialogOpen(false);
      setItemToDelete(null);
    },
    onError: (error: Error) => {
      toast.error(t("tabs.deleteFailed", { message: error.message }));
    },
  });

  const refetch = () => {
    queryClient.invalidateQueries({ queryKey: ["admin", "rules"] });
  };

  const handleDelete = (item: RuleRow) => {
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
              { label: t("adminPages.businessRules") },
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
            <Scale className="w-4 h-4 text-primary" />
            <h1 className="font-display text-lg font-semibold">{t("rules.businessRules")}</h1>
            <WindowHelpButton windowName="Business Rules" entityLabel={t("rules.businessRules")} />
            <div className="ms-auto flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={refetch} disabled={isLoading}>
                <RefreshCw className={`h-3.5 w-3.5 me-1.5 ${isLoading ? "animate-spin" : ""}`} />
                {t("common.refresh")}
              </Button>
              <Link to="/admin/rules/new">
                <Button size="sm" className="gap-1.5">
                  <Plus className="w-3.5 h-3.5" />
                  {t("rules.newRule")}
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
            <p className="text-xs text-muted-foreground mb-1">{t("rules.totalRules")}</p>
            <p className="text-2xl font-bold text-primary">{totalItems}</p>
          </div>
          <div className="rounded-lg border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground mb-1">{t("common.active")}</p>
            <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
              {inEntity.filter((i) => i.isActive).length}
            </p>
          </div>
          <div className="rounded-lg border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground mb-1">{t("common.showing")}</p>
            <p className="text-2xl font-bold text-muted-foreground">{t("common.countOf", { shown: pageItems.length, total: filtered.length })}</p>
          </div>
        </div>

        {/* Filters */}
        <div className="flex gap-3 mb-4">
          <div className="flex-1 relative">
            <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground/70" />
            <Input
              type="text"
              placeholder={t("rules.searchNameEntityTitle")}
              value={searchQuery}
              onChange={(e) => { setSearchQuery(e.target.value); setPage(0); }}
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
            <Scale className="h-10 w-10 text-muted-foreground/40 mx-auto mb-3" />
            <p className="text-muted-foreground">
              {searchQuery || entityFilter
                ? t("rules.noRulesMatchFilters")
                : t("rules.noRulesYetCreateOne")}
            </p>
            <Link to="/admin/rules/new" className="inline-block mt-4">
              <Button variant="outline" size="sm">
                <Plus className="h-3.5 w-3.5 me-1.5" />
                {t("rules.newRule")}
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
                  <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t("common.status")}</th>
                  <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t("common.updated")}</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {pageItems.map((item) => (
                  <tr key={item.id} className="hover:bg-muted/40">
                    <td className="px-4 py-3">
                      <Link
                        to={`/admin/rules/${item.id}/edit` as any}
                        className="font-medium text-primary hover:underline"
                      >
                        {item.title || item.ruleName}
                      </Link>
                      {item.title && (
                        <div className="text-xs text-muted-foreground/70 mt-0.5">{item.ruleName}</div>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span className="text-sm" title={item.entityName}>
                        {entityLabel(item.entityName)}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="text-xs font-medium">{operations.name(item.operation, item.entityName)}</span>
                    </td>
                    <td className="px-4 py-3">
                      {item.isActive ? (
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
                      {new Date(item.updatedAt).toLocaleDateString(formatLocale())}
                    </td>
                    <td className="px-4 py-3 text-end">
                      <div className="flex gap-1 justify-end">
                        <Link to={`/admin/rules/${item.id}/edit` as string}>
                          <Button variant="ghost" size="sm" className="h-7 w-7 p-0" title={t("common.edit")}>
                            <Edit className="h-3.5 w-3.5" />
                          </Button>
                        </Link>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleDelete(item)}
                          className="h-7 w-7 p-0 hover:text-red-600 dark:hover:text-red-400"
                          title={item.isActive ? t("rules.deactivate") : t("common.delete")}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        {filtered.length > PAGE_SIZE && (
          <div className="flex items-center justify-between mt-4">
            <p className="text-sm text-muted-foreground">
              {t("common.showingRange", {
                from: currentPage * PAGE_SIZE + 1,
                to: Math.min((currentPage + 1) * PAGE_SIZE, filtered.length),
                total: filtered.length,
              })}
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage(Math.max(0, currentPage - 1))}
                disabled={currentPage === 0}
              >
                <ChevronLeft className="h-4 w-4 me-1" />
                {t("common.previous")}
              </Button>
              <span className="text-sm text-muted-foreground">
                {t("common.pageOf", { page: currentPage + 1, pages: totalPages })}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage(currentPage + 1)}
                disabled={currentPage >= totalPages - 1}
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
            <AlertDialogTitle>
              {itemToDelete?.isActive ? t("rules.deactivateRule") : t("rules.deleteRule")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {itemToDelete?.isActive ? (
                <>
                  {rich("rules.sureWantDeactivateWillKept", { title: <strong>{itemToDelete.title || itemToDelete.ruleName}</strong> })}
                </>
              ) : (
                <>
                  {rich("rules.willPermanentlyRemovedCannotUndone", { title: <strong>{itemToDelete?.title || itemToDelete?.ruleName}</strong> })}
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => itemToDelete && deleteRule.mutate(itemToDelete)}
              className="bg-red-600 hover:bg-red-700"
            >
              {itemToDelete?.isActive ? t("rules.deactivate") : t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
