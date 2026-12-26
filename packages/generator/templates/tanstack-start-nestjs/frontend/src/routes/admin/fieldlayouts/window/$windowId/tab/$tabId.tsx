import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState, useMemo } from "react";
import {
  ArrowLeft,
  LayoutGrid,
  Pencil,
  X,
  AppWindow,
  Layers,
  Eye,
  EyeOff,
  GripVertical,
  Star,
} from "lucide-react";
import { ADBreadcrumb, type BreadcrumbLevel } from "@/components/admin/ad-breadcrumb";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { WindowHelpButton } from "@/components/admin/window-help-button";
import { UnifiedFieldLayout } from "@/components/admin/unified-field-layout";
import { apiClient, type PaginatedResponse } from "@/lib/api-client";
import type { FieldMetadata } from "@/hooks/use-entities";
import { t } from "@/lib/translate";

export const Route = createFileRoute(
  "/admin/fieldlayouts/window/$windowId/tab/$tabId"
)({
  component: FieldLayoutDetailPage,
});

interface SysWindow {
  sys_window_id: string;
  name: string;
}

interface SysTab {
  sys_tab_id: string;
  sys_window_id: string;
  sys_table_id: string;
  name: string;
  tab_level: number;
  seq_no: number;
}

interface SysTable {
  sys_table_id: string;
  table_name: string;
  name: string;
}

interface FieldGroup {
  sys_field_group_id: string;
  name: string;
  columns: number;
  description?: string;
  layout_type?: string;
  seq_no: number;
}

function useBreadcrumbNav() {
  const navigate = useNavigate();
  return (to: string) => () => navigate({ to });
}

function FieldLayoutDetailPage() {
  const { windowId, tabId } = Route.useParams();
  const nav = useBreadcrumbNav();
  const [editing, setEditing] = useState(false);

  const { data: windowsRes } = useQuery({
    queryKey: ["fieldlayouts", "window", windowId],
    queryFn: () => apiClient.get<PaginatedResponse<SysWindow>>("/sys/windows", { limit: 1000 }),
  });

  const { data: tabsRes } = useQuery({
    queryKey: ["fieldlayouts", "tab", tabId],
    queryFn: () => apiClient.get<PaginatedResponse<SysTab>>("/sys/tabs", { limit: 5000 }),
  });

  const { data: tablesRes } = useQuery({
    queryKey: ["fieldlayouts", "tables"],
    queryFn: () => apiClient.get<PaginatedResponse<SysTable>>("/sys/tables/all", { limit: 200, prefix: "bus_" }),
  });

  const windows: SysWindow[] = (windowsRes as any)?.data ?? [];
  const tabs: SysTab[] = (tabsRes as any)?.data ?? [];
  const tables: SysTable[] = (tablesRes as any)?.data ?? [];

  const window = windows.find((w) => w.sys_window_id === windowId);
  const tab = tabs.find((t) => t.sys_tab_id === tabId);
  const table = tab ? tables.find((t) => t.sys_table_id === tab.sys_table_id) : null;
  const tableName = table?.table_name;

  const { data: formFields, isLoading: fieldsLoading } = useQuery<FieldMetadata[]>({
    queryKey: ["fields-all", tableName, "form"],
    queryFn: async () => {
      const result = await apiClient.get<FieldMetadata[]>(
        `/sys/fields/form?entity=${tableName}&includeHidden=true`
      );
      return result || [];
    },
    enabled: !!tableName,
  });

  const { data: fieldGroups } = useQuery<FieldGroup[]>({
    queryKey: ["field-groups", tableName],
    queryFn: async () => {
      const response = await apiClient.get<{ data: FieldGroup[] }>(
        "/sys/field-groups?entity=" + tableName
      );
      return response.data || [];
    },
    enabled: !!tableName,
  });

  const windowName = window?.name ?? "…";
  const tabName = tab?.name ?? "…";

  const groupMap = useMemo(() => {
    const m = new Map<string, FieldGroup>();
    for (const g of fieldGroups ?? []) m.set(g.sys_field_group_id, g);
    return m;
  }, [fieldGroups]);

  const groupedFields = useMemo(() => {
    if (!formFields) return [];
    const groups = new Map<string, { group: FieldGroup | null; fields: FieldMetadata[] }>();

    for (const f of formFields) {
      const gId = f.field_group_id ?? "unassigned";
      if (!groups.has(gId)) {
        groups.set(gId, { group: gId === "unassigned" ? null : groupMap.get(gId) ?? null, fields: [] });
      }
      groups.get(gId)!.fields.push(f);
    }

    return Array.from(groups.values()).sort((a, b) => {
      if (!a.group) return 1;
      if (!b.group) return -1;
      return a.group.seq_no - b.group.seq_no;
    });
  }, [formFields, groupMap]);

  if (!tab || !window || !tableName) {
    return (
      <div className="max-w-[1400px] mx-auto px-6 py-6 space-y-6">
        <ADBreadcrumb levels={[
          { label: t("common.administration"), onClick: nav("/admin") },
          { label: t("adminPages.fieldLayouts"), onClick: nav("/admin/fieldlayouts") },
          { label: t("common.loading") },
        ]} />
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-[1400px] mx-auto px-6 py-6 space-y-6">
      {/* Header */}
      <div>
        <ADBreadcrumb levels={[
          { label: t("common.administration"), onClick: nav("/admin") },
          { label: t("adminPages.fieldLayouts"), onClick: nav("/admin/fieldlayouts") },
          { label: windowName },
          { label: tabName },
        ]} />
        <div className="flex items-center justify-between mt-2">
          <div className="flex items-center gap-3">
            <Link to="/admin/fieldlayouts">
              <Button variant="ghost" size="icon" className="h-8 w-8">
                <ArrowLeft className="h-4 w-4" />
              </Button>
            </Link>
            <LayoutGrid className="h-5 w-5 text-primary" />
            <h1 className="text-xl font-semibold">{t("fieldLayout.fieldLayout")}</h1>
            <WindowHelpButton tableName="sys_field" entityLabel={t("fieldLayout.fieldLayout")} />
          </div>
          <div className="flex items-center gap-2">
            {!editing ? (
              <Button variant="default" size="sm" onClick={() => setEditing(true)}>
                <Pencil className="h-3.5 w-3.5 me-1.5" />
                {t("fieldLayout.editLayout")}
              </Button>
            ) : (
              <Button variant="outline" size="sm" onClick={() => setEditing(false)}>
                <X className="h-3.5 w-3.5 me-1.5" />
                {t("common.cancel")}
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Context cards */}
      <div className="flex items-center gap-4 p-4 rounded-xl border border-border bg-muted/20">
        <div className="flex items-center gap-2">
          <AppWindow className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm font-medium text-muted-foreground">{t("fieldLayout.window2")}</span>
          <Badge variant="secondary">{windowName}</Badge>
        </div>
        <div className="flex items-center gap-2">
          <Layers className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm font-medium text-muted-foreground">{t("fieldLayout.tab2")}</span>
          <Badge variant="secondary">{tabName}</Badge>
        </div>
        <div className="flex items-center gap-2 ms-auto">
          <span className="text-xs text-muted-foreground">{t("fieldLayout.entity")}</span>
          <Badge variant="outline" className="text-xs">{tableName}</Badge>
        </div>
      </div>

      {/* Content: view mode or edit mode */}
      {editing ? (
        <UnifiedFieldLayout entityName={tableName} />
      ) : (
        <FieldLayoutViewMode
          fields={formFields ?? []}
          groupedFields={groupedFields}
          isLoading={fieldsLoading}
        />
      )}
    </div>
  );
}

/* ─── View mode: read-only display of the current layout ─── */

function FieldLayoutViewMode({
  fields,
  groupedFields,
  isLoading,
}: {
  fields: FieldMetadata[];
  groupedFields: { group: { sys_field_group_id: string; name: string; columns: number; description?: string; layout_type?: string; seq_no: number } | null; fields: FieldMetadata[] }[];
  isLoading: boolean;
}) {
  if (isLoading) {
    return (
      <div className="space-y-3">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-12 w-full" />
        ))}
      </div>
    );
  }

  if (fields.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <LayoutGrid className="h-10 w-10 text-muted-foreground/30 mb-3" />
        <p className="text-muted-foreground">{t("fieldLayout.noFieldsConfiguredTab")}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Stats */}
      <div className="grid grid-cols-3 gap-4">
        <div className="rounded-lg border border-border bg-card p-4">
          <div className="text-sm text-muted-foreground">{t("fieldLayout.totalFields")}</div>
          <div className="text-2xl font-bold mt-1">{fields.length}</div>
        </div>
        <div className="rounded-lg border border-border bg-card p-4">
          <div className="text-sm text-muted-foreground">{t("fieldLayout.displayed")}</div>
          <div className="text-2xl font-bold mt-1 text-emerald-600">
            {fields.filter((f) => f.is_displayed).length}
          </div>
        </div>
        <div className="rounded-lg border border-border bg-card p-4">
          <div className="text-sm text-muted-foreground">{t("fieldLayout.groups")}</div>
          <div className="text-2xl font-bold mt-1">{groupedFields.filter((g) => g.group).length}</div>
        </div>
      </div>

      {/* Groups with fields */}
      {groupedFields.map(({ group, fields: gFields }) => (
        <div
          key={group?.sys_field_group_id ?? "unassigned"}
          className="rounded-lg border border-border overflow-hidden"
        >
          <div className="flex items-center gap-3 px-4 py-3 bg-muted/50 border-b border-border">
            {group?.layout_type === "summary" && (
              <Star className="h-4 w-4 text-amber-500" />
            )}
            <span className="font-medium text-sm">
              {group?.name ?? t("fieldLayout.unassignedFields")}
            </span>
            {group && (
              <>
                <Badge variant="secondary" className="text-xs">
                  {t("common.columns", { count: group.columns })}
                </Badge>
                {group.description && (
                  <span className="text-xs text-muted-foreground">{group.description}</span>
                )}
              </>
            )}
            <span className="text-xs text-muted-foreground ms-auto">
              {t("common.fieldCount", { count: gFields.length })}
            </span>
          </div>
          <div className="divide-y divide-border">
            {gFields
              .sort((a, b) => a.seq_no - b.seq_no)
              .map((field) => (
                <div
                  key={field.sys_field_id}
                  className="flex items-center gap-4 px-4 py-2.5 text-sm hover:bg-muted/20 transition-colors"
                >
                  <GripVertical className="h-3.5 w-3.5 text-muted-foreground/30" />
                  <div className="flex-1 min-w-0">
                    <span className="font-medium">{field.name}</span>
                    {field.is_mandatory && <span className="text-red-500 ms-0.5">*</span>}
                    <span className="text-xs text-muted-foreground ms-2">{field.column_name}</span>
                  </div>
                  <Badge variant="outline" className="text-xs">
                    {field.reference_name ?? "—"}
                  </Badge>
                  <span className="text-xs text-muted-foreground w-10 text-end">#{field.seq_no}</span>
                  {field.is_displayed ? (
                    <Eye className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <EyeOff className="h-3.5 w-3.5 text-muted-foreground/40" />
                  )}
                  {field.is_read_only && (
                    <Badge variant="outline" className="text-xs text-amber-600 border-amber-200">
                      {t("fieldLayout.readOnly")}
                    </Badge>
                  )}
                </div>
              ))}
          </div>
        </div>
      ))}
    </div>
  );
}
