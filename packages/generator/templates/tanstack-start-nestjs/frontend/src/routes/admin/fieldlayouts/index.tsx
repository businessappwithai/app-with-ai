import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState, useMemo } from "react";
import {
  ArrowLeft,
  LayoutGrid,
  Search,
  RefreshCw,
  AppWindow,
  Layers,
} from "lucide-react";
import { ADBreadcrumb, type BreadcrumbLevel } from "@/components/admin/ad-breadcrumb";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { WindowHelpButton } from "@/components/admin/window-help-button";
import { apiClient, type PaginatedResponse } from "@/lib/api-client";
import { t } from "@/lib/translate";

export const Route = createFileRoute("/admin/fieldlayouts/")({
  component: FieldLayoutsListPage,
});

function useBreadcrumbNav() {
  const navigate = useNavigate();
  return (to: string) => () => navigate({ to });
}

interface SysWindow {
  sys_window_id: string;
  name: string;
  description?: string | null;
  help?: string | null;
}

interface SysTab {
  sys_tab_id: string;
  sys_window_id: string;
  sys_table_id: string;
  name: string;
  tab_level: number;
  seq_no: number;
  is_active?: boolean;
}

interface LayoutEntry {
  windowId: string;
  windowName: string;
  tabId: string;
  tabName: string;
  tabLevel: number;
  seqNo: number;
  isActive: boolean;
}

function FieldLayoutsListPage() {
  const nav = useBreadcrumbNav();
  const [search, setSearch] = useState("");
  const [windowFilter, setWindowFilter] = useState("all");

  const { data: windowsRes, isLoading: wLoading, refetch } = useQuery({
    queryKey: ["fieldlayouts", "windows"],
    queryFn: () => apiClient.get<PaginatedResponse<SysWindow>>("/sys/windows", { limit: 1000 }),
  });

  const { data: tabsRes, isLoading: tLoading } = useQuery({
    queryKey: ["fieldlayouts", "tabs"],
    queryFn: () => apiClient.get<PaginatedResponse<SysTab>>("/sys/tabs", { limit: 5000 }),
  });

  const isLoading = wLoading || tLoading;

  const windows: SysWindow[] = (windowsRes as any)?.data ?? [];
  const tabs: SysTab[] = (tabsRes as any)?.data ?? [];

  const windowMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const w of windows) m.set(w.sys_window_id, w.name);
    return m;
  }, [windows]);

  const entries: LayoutEntry[] = useMemo(() => {
    return tabs
      .map((tab) => ({
        windowId: tab.sys_window_id,
        windowName: windowMap.get(tab.sys_window_id) ?? t("common.unknown"),
        tabId: tab.sys_tab_id,
        tabName: tab.name,
        tabLevel: tab.tab_level,
        seqNo: tab.seq_no,
        isActive: tab.is_active !== false,
      }))
      .sort((a, b) => a.windowName.localeCompare(b.windowName) || a.seqNo - b.seqNo);
  }, [tabs, windowMap]);

  const uniqueWindows = useMemo(() => {
    const seen = new Set<string>();
    return entries
      .filter((e) => { if (seen.has(e.windowId)) return false; seen.add(e.windowId); return true; })
      .map((e) => ({ id: e.windowId, name: e.windowName }));
  }, [entries]);

  const filtered = useMemo(() => {
    let list = entries;
    if (windowFilter !== "all") {
      list = list.filter((e) => e.windowId === windowFilter);
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      list = list.filter(
        (e) =>
          e.windowName.toLowerCase().includes(q) ||
          e.tabName.toLowerCase().includes(q)
      );
    }
    return list;
  }, [entries, windowFilter, search]);

  return (
    <div className="max-w-[1200px] mx-auto px-6 py-6 space-y-6">
      {/* Header */}
      <div>
        <ADBreadcrumb levels={[
          { label: t("common.administration"), onClick: nav("/admin") },
          { label: t("adminPages.fieldLayouts") },
        ]} />
        <div className="flex items-center justify-between mt-2">
          <div className="flex items-center gap-3">
            <Link to="/admin">
              <Button variant="ghost" size="icon" className="h-8 w-8">
                <ArrowLeft className="h-4 w-4" />
              </Button>
            </Link>
            <LayoutGrid className="h-5 w-5 text-primary" />
            <h1 className="text-xl font-semibold">{t("fieldLayout.fieldLayouts")}</h1>
            <WindowHelpButton tableName="sys_field" entityLabel={t("fieldLayout.fieldLayouts")} />
          </div>
          <Button variant="outline" size="sm" onClick={() => refetch()}>
            <RefreshCw className="h-3.5 w-3.5 me-1.5" />
            {t("common.refresh")}
          </Button>
        </div>
        <p className="text-sm text-muted-foreground mt-1 ms-11">
          {t("fieldLayout.selectWindowTabArrangeFields")}
        </p>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 gap-4">
        <div className="rounded-lg border border-border bg-card p-4">
          <div className="text-sm text-muted-foreground">{t("common.windows")}</div>
          <div className="text-2xl font-bold mt-1">{isLoading ? "…" : uniqueWindows.length}</div>
        </div>
        <div className="rounded-lg border border-border bg-card p-4">
          <div className="text-sm text-muted-foreground">{t("common.tabs")}</div>
          <div className="text-2xl font-bold mt-1">{isLoading ? "…" : entries.length}</div>
        </div>
      </div>

      {/* Search and filter */}
      <div className="flex items-center gap-3">
        <div className="relative flex-1">
          <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder={t("fieldLayout.searchWindowTabName")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="ps-9"
          />
        </div>
        <select
          value={windowFilter}
          onChange={(e) => setWindowFilter(e.target.value)}
          className="h-9 rounded-md border border-input bg-background px-3 text-sm"
        >
          <option value="all">{t("fieldLayout.allWindows")}</option>
          {uniqueWindows.map((w) => (
            <option key={w.id} value={w.id}>{w.name}</option>
          ))}
        </select>
      </div>

      {/* Table */}
      {isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-12 w-full" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <LayoutGrid className="h-10 w-10 text-muted-foreground/30 mb-3" />
          <p className="text-muted-foreground">{t("fieldLayout.noMatchingLayoutsFound")}</p>
        </div>
      ) : (
        <div className="rounded-lg border border-border overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-muted/50 border-b border-border">
                <th className="text-start px-4 py-3 font-medium text-muted-foreground">#</th>
                <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t("fieldLayout.window")}</th>
                <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t("fieldLayout.tab")}</th>
                <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t("fieldLayout.level")}</th>
                <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t("common.status")}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((entry, idx) => (
                <tr
                  key={`${entry.windowId}-${entry.tabId}`}
                  className="border-b border-border last:border-0 hover:bg-muted/30 transition-colors"
                >
                  <td className="px-4 py-3 text-muted-foreground">{idx + 1}</td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <AppWindow className="h-3.5 w-3.5 text-muted-foreground" />
                      <span className="font-medium">{entry.windowName}</span>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <Link
                      to="/admin/fieldlayouts/window/$windowId/tab/$tabId"
                      params={{ windowId: entry.windowId, tabId: entry.tabId }}
                      className="font-medium text-primary hover:underline flex items-center gap-2"
                    >
                      <Layers className="h-3.5 w-3.5" />
                      {entry.tabName}
                    </Link>
                  </td>
                  <td className="px-4 py-3">
                    <Badge variant="secondary" className="text-xs">
                      {entry.tabLevel === 0 ? t("fieldLayout.main") : t("fieldLayout.level2", { tabLevel: entry.tabLevel })}
                    </Badge>
                  </td>
                  <td className="px-4 py-3">
                    {entry.isActive ? (
                      <Badge variant="outline" className="text-xs text-emerald-600 border-emerald-200 bg-emerald-50">
                        {t("common.active")}
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="text-xs text-gray-500">
                        {t("common.inactive")}
                      </Badge>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
