/**
 * Business Rules — list page.
 *
 * Shows all rules in a paginated table with entity filter and search.
 * Each row links to its detail/edit page; the create button links to
 * the new-rule page.
 *
 * Business Rules list page.
 */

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
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchQuery, setSearchQuery] = useState("");
  const [entityFilter, setEntityFilter] = useState<string>("");
  const [page, setPage] = useState(0);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [itemToDelete, setItemToDelete] = useState<RuleRow | null>(null);

  const { data: entities = [] } = useRuleEntities();
  const entityLabel = (tableName: string) => ruleEntityLabel(entities, tableName);

  const buildParams = () => {
    const params = new URLSearchParams();
    params.set("limit", String(PAGE_SIZE));
    params.set("offset", String(page * PAGE_SIZE));
    if (entityFilter) params.set("entityName", entityFilter);
    return params.toString();
  };

  const { data: rulesPage, isLoading } = useQuery<PaginatedRules>({
    queryKey: ["admin", "rules", page, entityFilter],
    queryFn: () => apiClient.get<PaginatedRules>(`/rules?${buildParams()}`),
    placeholderData: keepPreviousData,
  });

  // The Active card is the server's count, not this page's: counting the 25 rows on
  // screen read "Active 25" beside "Total 91" when all 91 were active.
  const { data: activePage } = useQuery<PaginatedRules>({
    queryKey: ["admin", "rules", "active-count", entityFilter],
    queryFn: () => {
      const params = new URLSearchParams({ isActive: "true", limit: "1", offset: "0" });
      if (entityFilter) params.set("entityName", entityFilter);
      return apiClient.get<PaginatedRules>(`/rules?${params.toString()}`);
    },
  });

  const totalItems = rulesPage?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(totalItems / PAGE_SIZE));
  const items = rulesPage?.items ?? [];

  const filtered = searchQuery
    ? items.filter((item) => {
        const q = searchQuery.toLowerCase();
        return (
          item.ruleName.toLowerCase().includes(q) ||
          entityLabel(item.entityName).toLowerCase().includes(q) ||
          (item.title ?? "").toLowerCase().includes(q)
        );
      })
    : items;

  const entityNames = Array.from(new Set(items.map((i) => i.entityName)));

  const deleteRule = useMutation({
    mutationFn: async (item: RuleRow) => {
      await apiClient.delete(`/rules/${item.id}${item.isActive ? "" : "?permanent=true"}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "rules"] });
      toast.success(
        itemToDelete?.isActive ? "Rule deactivated" : "Rule deleted",
      );
      setDeleteDialogOpen(false);
      setItemToDelete(null);
    },
    onError: (error: Error) => {
      toast.error(`Failed to delete: ${error.message}`);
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
              { label: "Administration", onClick: () => void navigate({ to: "/admin" }) },
              { label: "Business Rules" },
            ]}
          />
        </div>
        <div className="container-swiss">
          <div className="flex h-14 items-center gap-3">
            <Link
              to="/admin"
              aria-label="Back to administration"
              className="text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <Scale className="w-4 h-4 text-primary" />
            <h1 className="font-display text-lg font-semibold">Business Rules</h1>
            <WindowHelpButton windowName="Business Rules" entityLabel="Business Rules" />
            <div className="ml-auto flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={refetch} disabled={isLoading}>
                <RefreshCw className={`h-3.5 w-3.5 mr-1.5 ${isLoading ? "animate-spin" : ""}`} />
                Refresh
              </Button>
              <Link to="/admin/rules/new">
                <Button size="sm" className="gap-1.5">
                  <Plus className="w-3.5 h-3.5" />
                  New Rule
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
            <p className="text-xs text-muted-foreground mb-1">Total Rules</p>
            <p className="text-2xl font-bold text-primary">{totalItems}</p>
          </div>
          <div className="rounded-lg border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground mb-1">Active</p>
            <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400">
              {activePage?.total ?? items.filter((i) => i.isActive).length}
            </p>
          </div>
          <div className="rounded-lg border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground mb-1">Showing</p>
            <p className="text-2xl font-bold text-muted-foreground">{filtered.length} of {totalItems}</p>
          </div>
        </div>

        {/* Filters */}
        <div className="flex gap-3 mb-4">
          <div className="flex-1 relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground/70" />
            <Input
              type="text"
              placeholder="Search by name, entity, or title…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-10"
            />
          </div>
          <select
            value={entityFilter}
            onChange={(e) => { setEntityFilter(e.target.value); setPage(0); }}
            className="rounded-md border border-input bg-background px-3 py-1.5 text-sm"
          >
            <option value="">All entities</option>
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
            Loading…
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-16 border rounded-lg">
            <Scale className="h-10 w-10 text-muted-foreground/40 mx-auto mb-3" />
            <p className="text-muted-foreground">
              {searchQuery || entityFilter
                ? "No rules match your filters."
                : "No rules yet. Create one to get started."}
            </p>
            <Link to="/admin/rules/new" className="inline-block mt-4">
              <Button variant="outline" size="sm">
                <Plus className="h-3.5 w-3.5 mr-1.5" />
                New Rule
              </Button>
            </Link>
          </div>
        ) : (
          <div className="border rounded-lg overflow-hidden">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40">
                <tr>
                  <th className="text-left px-4 py-3 font-medium text-muted-foreground">Name</th>
                  <th className="text-left px-4 py-3 font-medium text-muted-foreground">Entity</th>
                  <th className="text-left px-4 py-3 font-medium text-muted-foreground">Operation</th>
                  <th className="text-left px-4 py-3 font-medium text-muted-foreground">Status</th>
                  <th className="text-left px-4 py-3 font-medium text-muted-foreground">Updated</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {filtered.map((item) => (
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
                      <span className="text-xs font-medium">{item.operation}</span>
                    </td>
                    <td className="px-4 py-3">
                      {item.isActive ? (
                        <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 rounded-sm">
                          <CheckCircle className="h-3 w-3" />
                          Active
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-xs px-2 py-0.5 bg-muted text-muted-foreground rounded-sm">
                          <XCircle className="h-3 w-3" />
                          Inactive
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {new Date(item.updatedAt).toLocaleDateString()}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex gap-1 justify-end">
                        <Link to={`/admin/rules/${item.id}/edit` as string}>
                          <Button variant="ghost" size="sm" className="h-7 w-7 p-0" title="Edit">
                            <Edit className="h-3.5 w-3.5" />
                          </Button>
                        </Link>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => handleDelete(item)}
                          className="h-7 w-7 p-0 hover:text-red-600 dark:hover:text-red-400"
                          title={item.isActive ? "Deactivate" : "Delete"}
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
        {totalItems > PAGE_SIZE && (
          <div className="flex items-center justify-between mt-4">
            <p className="text-sm text-muted-foreground">
              Showing {page * PAGE_SIZE + 1}–{Math.min((page + 1) * PAGE_SIZE, totalItems)} of {totalItems}
            </p>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                disabled={page === 0}
              >
                <ChevronLeft className="h-4 w-4 mr-1" />
                Previous
              </Button>
              <span className="text-sm text-muted-foreground">
                Page {page + 1} of {totalPages}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setPage((p) => p + 1)}
                disabled={page >= totalPages - 1}
              >
                Next
                <ChevronRight className="h-4 w-4 ml-1" />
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
              {itemToDelete?.isActive ? "Deactivate Rule" : "Delete Rule"}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {itemToDelete?.isActive ? (
                <>
                  Are you sure you want to deactivate{" "}
                  <strong>{itemToDelete.title || itemToDelete.ruleName}</strong>? It will be kept but
                  will no longer run. You can reactivate or permanently delete it later.
                </>
              ) : (
                <>
                  <strong>{itemToDelete?.title || itemToDelete?.ruleName}</strong> will be permanently removed.
                  This cannot be undone.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => itemToDelete && deleteRule.mutate(itemToDelete)}
              className="bg-red-600 hover:bg-red-700"
            >
              {itemToDelete?.isActive ? "Deactivate" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
