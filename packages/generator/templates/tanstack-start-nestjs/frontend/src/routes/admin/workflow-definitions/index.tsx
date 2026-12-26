import { useOperationLabels } from "@/lib/operation-label";
import { ruleEntityLabel, useRuleEntities } from "@/hooks/use-rule-entities";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "../../../components/ui/alert-dialog";
import { Badge } from "../../../components/ui/badge";
import { Button } from "../../../components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "../../../components/ui/card";
import { WindowHelpButton } from "../../../components/admin/window-help-button";
import { apiClient } from "../../../lib/api-client";
import { t, formatLocale } from "@/lib/translate";

export const Route = createFileRoute("/admin/workflow-definitions/")({
  component: WorkflowDefinitionsList,
});

interface WfDef {
  id: string;
  name: string;
  entity_name: string;
  operation: string;
  trigger_type?: string;
  source?: string;
  is_active: boolean;
  description?: string;
  created_at: string;
}

function WorkflowDefinitionsList() {
  const operations = useOperationLabels();
  const { data: entities } = useRuleEntities();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [filterEntity, setFilterEntity] = useState("");

  const { data: defs = [], isLoading } = useQuery<WfDef[]>({
    queryKey: ["workflow-definitions"],
    queryFn: () => apiClient.get<any>("/workflow-definitions").then((r: any) => Array.isArray(r) ? r : (r?.items ?? r?.data ?? [])),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.delete(`/workflow-definitions/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["workflow-definitions"] }),
  });

  const filtered = filterEntity
    ? defs.filter((d) => d.entity_name.toLowerCase().includes(filterEntity.toLowerCase()))
    : defs;

  const stats = {
    total: defs.length,
    active: defs.filter((d) => d.is_active).length,
    entities: Array.from(new Set(defs.map((d) => d.entity_name))).length,
  };

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6">
      {/* Breadcrumb */}
      <nav aria-label={t("breadcrumb.breadcrumb")} className="flex items-center gap-1 text-sm text-muted-foreground">
        <Link to="/dashboard" className="hover:text-foreground/80 hover:underline">
          {t("common.dashboard")}
        </Link>
        <ChevronRight className="h-3.5 w-3.5" />
        <span className="text-foreground font-medium">{t("common.workflowDesigner")}</span>
      </nav>

      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-2xl font-bold text-foreground">{t("common.workflows")}</h1>
            <WindowHelpButton windowName="Workflow Designer" entityLabel={t("common.workflowDesigner")} />
          </div>
          <p className="text-sm text-muted-foreground mt-1">
            {t("workflowDefinitions.everythingRunsAutomaticallyRecordsBuilt")}
          </p>
        </div>
        <Button onClick={() => navigate({ to: "/admin/workflows-list" })}>{t("workflowDefinitions.newWorkflow")}</Button>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-3 gap-4">
        <Card>
          <CardContent className="pt-4">
            <div className="text-2xl font-bold">{stats.total}</div>
            <div className="text-xs text-muted-foreground">{t("workflowDefinitions.totalWorkflows")}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="text-2xl font-bold text-green-600 dark:text-green-400">{stats.active}</div>
            <div className="text-xs text-muted-foreground">{t("common.active")}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="pt-4">
            <div className="text-2xl font-bold">{stats.entities}</div>
            <div className="text-xs text-muted-foreground">{t("workflowDefinitions.entitiesCovered")}</div>
          </CardContent>
        </Card>
      </div>

      {/* Filter */}
      <div className="flex gap-2">
        <input
          className="border rounded px-3 py-1.5 text-sm w-64"
          placeholder={t("workflowDefinitions.filterByEntity")}
          value={filterEntity}
          onChange={(e) => setFilterEntity(e.target.value)}
        />
      </div>

      {/* Table */}
      {isLoading ? (
        <div className="text-center py-12 text-muted-foreground/70">{t("common.loading")}</div>
      ) : filtered.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground/70">
          {t("workflowDefinitions.noWorkflowsYet")}
          <Link to="/admin/workflows-list" className="text-teal-600 dark:text-teal-400 underline">
            {t("workflowDefinitions.createOne")}
          </Link>
        </div>
      ) : (
        <Card>
          <CardContent className="p-0">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40">
                <tr>
                  <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t("common.name")}</th>
                  <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t("common.entity")}</th>
                  <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t("common.operation")}</th>
                  <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t("workflowDefinitions.runsWhen")}</th>
                  <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t("common.status")}</th>
                  <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t("common.created2")}</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y">
                {filtered.map((d) => (
                  <tr key={d.id} className="hover:bg-muted/40">
                    <td className="px-4 py-3 font-medium">
                      <Link
                        to="/admin/workflow-definitions/$id/edit"
                        params={{ id: d.id }}
                        className="text-teal-700 dark:text-teal-300 hover:underline"
                      >
                        {d.name}
                      </Link>
                      {d.source === "model" && (
                        <Badge
                          variant="outline"
                          className="ms-2 text-[10px] border-indigo-200/60 dark:border-indigo-800 text-indigo-700 dark:text-indigo-300"
                          title={t("workflowDefinitions.declaredWorkflowSectionModelEdit")}
                        >
                          {t("workflowDefinitions.fromTheModel")}
                        </Badge>
                      )}
                      {d.description && (
                        <div className="text-xs text-muted-foreground/70 mt-0.5">{operations.summary(d)}</div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-sm text-muted-foreground">{ruleEntityLabel(entities, d.entity_name)}</td>
                    <td className="px-4 py-3">
                      <Badge variant="outline" className="text-xs">
                        {operations.name(d.operation, d.entity_name)}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant="outline" className="text-xs">
                        {d.trigger_type === "rule" ? t("workflowDefinitions.whenRuleTriggers") : t("workflowDefinitions.everyWrite")}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      <Badge
                        className={
                          d.is_active
                            ? "bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300 border-green-200/60 dark:border-green-800"
                            : "bg-muted text-muted-foreground"
                        }
                      >
                        {d.is_active ? t("common.active") : t("common.inactive")}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {new Date(d.created_at).toLocaleDateString(formatLocale())}
                    </td>
                    <td className="px-4 py-3 text-end">
                      <div className="flex gap-2 justify-end">
                        {/* Opens this row. It used to send every workflow to
                            the builder's own rail at /admin/automations, which
                            lists nothing a model declared — so View on a model
                            workflow landed on a page reading "None yet", and
                            the detail screen that does show the trigger, the
                            rule gates and each step was reachable only by
                            typing its URL. */}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            navigate({
                              to: "/admin/workflow-definitions/$id/edit",
                              params: { id: d.id },
                            })
                          }
                        >
                          {d.source === "model" ? t("common.view") : t("common.edit")}
                        </Button>
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-red-500 hover:text-red-700 dark:hover:text-red-300"
                              disabled={d.source === "model"}
                              title={
                                d.source === "model"
                                  ? t("workflowDefinitions.declaredModelRemoveWorkflowSection")
                                  : undefined
                              }
                            >
                              {t("common.delete")}
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>{t("workflowDefinitions.deleteWorkflow")}</AlertDialogTitle>
                              <AlertDialogDescription>
                                {t("workflowDefinitions.willPermanentlyRemoved", { name: d.name })}
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
                              <AlertDialogAction
                                className="bg-red-600 hover:bg-red-700"
                                onClick={() => deleteMutation.mutate(d.id)}
                              >
                                {t("common.delete")}
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
