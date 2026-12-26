/**
 * Admin Rules Management Page
 *
 * Manage business rules with JDM Editor integration
 *
 * Generated: 2026-06-09T07:37:11.494Z
 * Project: simple-crm
 */

import { useOperationLabels } from "@/lib/operation-label";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  CheckCircle,
  ChevronLeft,
  Edit,
  Plus,
  RefreshCw,
  Scale,
  Search,
  Trash2,
  XCircle,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ruleEntityLabel, useRuleEntities } from "@/hooks/use-rule-entities";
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
import { rich, t, formatLocale } from "@/lib/translate";

export const Route = createFileRoute("/admin/rules/")({
  component: AdminRulesPage,
});

interface Rule {
  id: string;
  entityName: string;
  ruleName: string;
  operation: string;
  version: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

function AdminRulesPage() {
  const operationLabels = useOperationLabels();
  const [searchQuery, setSearchQuery] = useState("");
  const [entityFilter, setEntityFilter] = useState<string>("");
  const [operationFilter, setOperationFilter] = useState<string>("");
  const [activeFilter, setActiveFilter] = useState<string>("");
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [ruleToDelete, setRuleToDelete] = useState<Rule | null>(null);

  const queryClient = useQueryClient();

  const {
    data: rules,
    isLoading,
    refetch,
  } = useQuery({
    queryKey: ["admin", "rules", { entityFilter, operationFilter, activeFilter }],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (entityFilter) params.append("entityName", entityFilter);
      if (operationFilter) params.append("operation", operationFilter);
      if (activeFilter !== "") params.append("isActive", activeFilter);

      const response = await apiClient.get<{ items: Rule[] }>(`/rules?${params.toString()}`);
      return response.items;
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (rule: Rule) => {
      // An active rule is switched off; one that is already off is removed.
      await apiClient.delete(`/rules/${rule.id}${rule.isActive ? "" : "?permanent=true"}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin", "rules"] });
      toast.success(ruleToDelete?.isActive ? t("rules.ruleDeactivatedSuccessfully") : t("rules.ruleDeleted"));
      setDeleteDialogOpen(false);
      setRuleToDelete(null);
    },
    onError: (error: Error) => {
      toast.error(ruleToDelete?.isActive
          ? t("rules.failedToDeactivate", { message: error.message })
          : t("rules.failedToDelete", { message: error.message }));
    },
  });

  // Rules are filed under a storage key; people know the record type by the
  // name its window shows. Every label on this screen comes from there.
  const { data: entities = [] } = useRuleEntities();
  const entityLabel = (tableName: string) => ruleEntityLabel(entities, tableName);

  const filteredRules =
    rules?.filter((rule) => {
      const matchesSearch =
        searchQuery === "" ||
        rule.ruleName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        entityLabel(rule.entityName).toLowerCase().includes(searchQuery.toLowerCase());

      return matchesSearch;
    }) || [];

  const entityNames = Array.from(new Set(rules?.map((r) => r.entityName) || []));
  const operations = Array.from(new Set(rules?.map((r) => r.operation) || []));

  const handleDelete = (rule: Rule) => {
    setRuleToDelete(rule);
    setDeleteDialogOpen(true);
  };

  const confirmDelete = () => {
    if (ruleToDelete) {
      deleteMutation.mutate(ruleToDelete);
    }
  };

  return (
    <div className="min-h-screen bg-card">
      <header className="border-b-4 border-foreground bg-card">
        <div className="max-w-7xl mx-auto px-8 py-12">
          <div className="flex items-start justify-between">
            <div className="flex-1">
              <Link
                to="/admin"
                className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition-colors mb-4"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
                {t("rules.backToAdmin")}
              </Link>
              <div className="flex items-center gap-4 mb-4">
                <Scale className="h-8 w-8 text-foreground" />
                <div>
                  <div className="flex items-center gap-3">
                    <h1 className="text-6xl font-bold tracking-tight text-foreground">{t("rules.businessRules")}</h1>
                    <WindowHelpButton windowName="Business Rules" entityLabel={t("rules.businessRules")} />
                  </div>
                  <p className="text-xl text-muted-foreground font-light mt-2">
                    {t("rules.manageValidationRulesBusinessLogic")}
                  </p>
                </div>
              </div>
            </div>
            <div className="flex gap-4">
              <Button
                variant="outline"
                size="default"
                onClick={() => refetch()}
                disabled={isLoading}
                className="border-2 border-foreground hover:bg-foreground hover:text-background transition-colors rounded-none"
              >
                <RefreshCw className={`h-4 w-4 me-2 ${isLoading ? "animate-spin" : ""}`} />
                {t("common.refresh")}
              </Button>
              <Link to="/admin/rules/new">
                <Button className="bg-foreground text-background hover:bg-foreground/90 rounded-none">
                  <Plus className="h-4 w-4 me-2" />
                  {t("rules.newRule")}
                </Button>
              </Link>
            </div>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-8 py-12">
        {/* Stats Cards */}
        <section className="mb-12">
          <div className="grid grid-cols-4 gap-0 border-s border-e border-foreground">
            <div className="border-t border-b border-foreground border-e p-6 bg-muted/40">
              <p className="text-sm uppercase tracking-widest text-muted-foreground mb-2">{t("rules.totalRules")}</p>
              <p className="text-4xl font-bold text-foreground">{rules?.length || 0}</p>
            </div>
            <div className="border-t border-b border-foreground border-e p-6 bg-muted/40">
              <p className="text-sm uppercase tracking-widest text-muted-foreground mb-2">{t("common.active")}</p>
              <p className="text-4xl font-bold text-emerald-700 dark:text-emerald-300">
                {rules?.filter((r) => r.isActive).length || 0}
              </p>
            </div>
            <div className="border-t border-b border-foreground border-e p-6 bg-muted/40">
              <p className="text-sm uppercase tracking-widest text-muted-foreground mb-2">{t("common.inactive")}</p>
              <p className="text-4xl font-bold text-muted-foreground/70">
                {rules?.filter((r) => !r.isActive).length || 0}
              </p>
            </div>
            <div className="border-t border-b border-foreground p-6 bg-muted/40">
              <p className="text-sm uppercase tracking-widest text-muted-foreground mb-2">{t("common.entities")}</p>
              <p className="text-4xl font-bold text-foreground">{entityNames.length}</p>
            </div>
          </div>
        </section>

        {/* Search and Filter Bar */}
        <section className="mb-8">
          <div className="mb-6 flex gap-4">
            <div className="flex-1 relative">
              <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground/70" />
              <Input
                type="text"
                placeholder={t("rules.searchRulesNameEntity")}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="ps-10 border-2 border-foreground rounded-none focus:ring-0 focus:border-foreground"
              />
            </div>

            <select
              value={entityFilter}
              onChange={(e) => setEntityFilter(e.target.value)}
              className="px-4 py-2 border-2 border-foreground rounded-none focus:ring-0 focus:border-foreground bg-card"
            >
              <option value="">{t("common.allEntities2")}</option>
              {entityNames.map((entity) => (
                <option key={entity} value={entity}>
                  {entityLabel(entity)}
                </option>
              ))}
            </select>

            <select
              value={operationFilter}
              onChange={(e) => setOperationFilter(e.target.value)}
              className="px-4 py-2 border-2 border-foreground rounded-none focus:ring-0 focus:border-foreground bg-card"
            >
              <option value="">{t("common.allOperations")}</option>
              {operations.map((op) => (
                <option key={op} value={op}>
                  {operationLabels.name(op)}
                </option>
              ))}
            </select>

            <select
              value={activeFilter}
              onChange={(e) => setActiveFilter(e.target.value)}
              className="px-4 py-2 border-2 border-foreground rounded-none focus:ring-0 focus:border-foreground bg-card"
            >
              <option value="">{t("common.allStatus")}</option>
              <option value="true">{t("common.active")}</option>
              <option value="false">{t("common.inactive")}</option>
            </select>
          </div>
        </section>

        {/* Rules List */}
        {isLoading ? (
          <div className="text-center py-16 text-muted-foreground border-2 border-foreground">
            {t("rules.loadingRules")}
          </div>
        ) : filteredRules.length === 0 ? (
          <div className="text-center py-16 text-muted-foreground border-2 border-foreground">
            {searchQuery || entityFilter || operationFilter || activeFilter !== ""
              ? t("rules.noRulesMatchSearchCriteria")
              : t("rules.noRulesFoundCreateFirst")}
          </div>
        ) : (
          <div className="border-2 border-foreground">
            <div className="grid grid-cols-12 gap-4 px-6 py-4 bg-muted/40 border-b-2 border-foreground text-sm uppercase tracking-wider font-semibold">
              <div className="col-span-3">{t("rules.ruleName")}</div>
              <div className="col-span-2">{t("common.entity")}</div>
              <div className="col-span-2">{t("common.operation")}</div>
              <div className="col-span-1">{t("common.version")}</div>
              <div className="col-span-1">{t("common.status")}</div>
              <div className="col-span-2">{t("common.updated")}</div>
              <div className="col-span-1 text-end">{t("common.actions")}</div>
            </div>

            {filteredRules.map((rule) => (
              <div
                key={rule.id}
                className="grid grid-cols-12 gap-4 px-6 py-4 border-t border-border hover:bg-muted/40 items-center"
              >
                <div className="col-span-3 min-w-0">
                  <div className="font-semibold text-foreground break-words">{rule.ruleName}</div>
                  <div className="text-xs text-muted-foreground font-mono">{rule.id.slice(0, 8)}</div>
                </div>

                {/* A grid cell will not shrink below its content without min-w-0,
                    and a long name ran over the Operation column. */}
                <div className="col-span-2 min-w-0">
                  <span
                    className="block truncate text-sm font-medium"
                    title={entityLabel(rule.entityName)}
                  >
                    {entityLabel(rule.entityName)}
                  </span>
                </div>

                <div className="col-span-2">
                  <span className="text-sm font-medium">{operationLabels.name(rule.operation, rule.entityName)}</span>
                </div>

                <div className="col-span-1">
                  <span className="text-sm font-bold">v{rule.version}</span>
                </div>

                <div className="col-span-1">
                  {rule.isActive ? (
                    <span className="inline-flex items-center gap-1 text-xs px-2 py-1 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-semibold">
                      <CheckCircle className="h-3 w-3" />
                      {t("common.active")}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs px-2 py-1 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 font-semibold">
                      <XCircle className="h-3 w-3" />
                      {t("common.inactive")}
                    </span>
                  )}
                </div>

                <div className="col-span-2">
                  <div className="text-sm text-muted-foreground">
                    {new Date(rule.updatedAt).toLocaleDateString(formatLocale())}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    {new Date(rule.updatedAt).toLocaleTimeString(formatLocale())}
                  </div>
                </div>

                <div className="col-span-1 flex justify-end gap-2">
                  <Link to="/admin/rules/$id/edit" params={{ id: rule.id }}>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 w-8 p-0 hover:bg-foreground hover:text-background rounded-none"
                    >
                      <Edit className="h-4 w-4" />
                    </Button>
                  </Link>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => handleDelete(rule)}
                    className="h-8 w-8 p-0 hover:bg-red-600 hover:text-background rounded-none"
                    title={rule.isActive ? t("rules.deactivate") : t("rules.deletePermanently")}
                    aria-label={rule.isActive ? t("rules.deactivateRule2") : t("rules.deleteRulePermanently")}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent className="border-2 border-foreground rounded-none">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {ruleToDelete?.isActive ? t("rules.deactivateRule") : t("rules.deleteRulePermanently2")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {ruleToDelete?.isActive ? (
                <>
                  {rich("rules.sureWantDeactivateRuleWill", { ruleName: <strong>{ruleToDelete?.ruleName}</strong> })}
                </>
              ) : (
                <>
                  {rich("rules.alreadyInactiveDeletingRemovesGood", { ruleName: <strong>{ruleToDelete?.ruleName}</strong> })}
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-none">{t("common.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDelete}
              className="bg-red-600 hover:bg-red-700 rounded-none"
            >
              {ruleToDelete?.isActive ? t("rules.deactivate") : t("rules.deletePermanently")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <footer className="border-t-2 border-foreground mt-16">
        <div className="max-w-7xl mx-auto px-8 py-8">
          <p className="text-sm text-muted-foreground">{t("rules.businessRulesManagement")}</p>
        </div>
      </footer>
    </div>
  );
}
