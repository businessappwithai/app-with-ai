/**
 * The Application Dictionary as the user sees it: windows, their tabs, and
 * the fields on each tab.
 *
 * When the dictionary has finished syncing, this answers from the local
 * TanStack DB collections: no request, no loading state, and no waterfall.
 * Until then — and in a deployment with sync switched off — the same hook
 * fetches over HTTP, so a screen renders correctly either way.
 *
 * `sys_table` and `sys_column` are the storage layer, where a value is kept.
 * `sys_window`, `sys_tab` and `sys_field` are the view layer: which screens
 * exist, what they are called, which fields they show, in what order and
 * under what label. The labels themselves come from the i18n files (lib/labels.tsx).
 * Every screen that names an entity or a field to a person
 * (the rule editor, Report Designs, the document designer) names it from here.
 *
 * Each field still carries the key the runtime reads (`table_name`,
 * `column_name`): rules and report bindings are stored against those, because
 * that is what the engine evaluates. The key travels as a value and is never
 * the label.
 */

import { useCallback, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useElectric } from "@/providers/electric-provider";
import { getSysCollections, useCollectionRows } from "@/lib/sys-collections";
import { apiClient } from "@/lib/api-client";
import { type Labels, useLabels } from "@/lib/labels";

interface SysWindowRow {
  sys_window_id: string;
  name: string;
  i18n_key?: string | null;
  help?: string | null;
}

interface SysTabRow {
  sys_tab_id: string;
  sys_window_id: string;
  name: string;
  i18n_key?: string | null;
  help?: string | null;
  tab_level: number;
  seq_no: number;
  is_active?: boolean;
}

interface SysFieldRow {
  sys_field_id: string;
  sys_tab_id: string;
  name: string;
  i18n_key?: string | null;
  seq_no: number;
  is_active?: boolean;
  column_name: string;
  table_name: string;
}

export interface DictionaryField {
  /** The key the runtime reads. Stored, never shown. */
  value: string;
  /** The field's label, as the window shows it. */
  label: string;
}

export interface DictionaryTab {
  tabId: string;
  windowId: string;
  /** "Fee Invoice", or "Fee Invoice › Invoice Line" for a tab below the first level. */
  label: string;
  /** The part of an address that names this tab: the dictionary's name, in no language. */
  slug: string;
  help: string;
  level: number;
  /** The storage key rules and report designs are filed under. Never shown. */
  tableName: string;
  fields: DictionaryField[];
}

/**
 * The join — windows × tabs × fields → DictionaryTab[]. Used by both the
 * local and HTTP paths so the two answers are visibly the same shape.
 */
function buildDictionaryTabs(
  windowRows: SysWindowRow[],
  tabRows: SysTabRow[],
  fieldRows: SysFieldRow[],
  labels: Labels,
): DictionaryTab[] {
  const windowById = new Map(windowRows.map((w) => [w.sys_window_id, w]));

  const fieldsByTab = new Map<string, SysFieldRow[]>();
  for (const field of fieldRows) {
    if (field.is_active === false) continue;
    const list = fieldsByTab.get(field.sys_tab_id) ?? [];
    list.push(field);
    fieldsByTab.set(field.sys_tab_id, list);
  }

  return tabRows
    .filter((tab) => tab.is_active !== false && windowById.has(tab.sys_window_id))
    .map((tab): DictionaryTab | null => {
      const window = windowById.get(tab.sys_window_id);
      const own = [...(fieldsByTab.get(tab.sys_tab_id) ?? [])].sort((a, b) => a.seq_no - b.seq_no);
      const tableName = own[0]?.table_name;
      if (!window || !tableName) return null;
      return {
        tabId: tab.sys_tab_id,
        windowId: tab.sys_window_id,
        label:
          tab.tab_level > 0
            ? `${labels.name(window.i18n_key, tableName)} › ${labels.name(tab.i18n_key, tableName)}`
            : labels.name(window.i18n_key, tableName),
        slug: slugifyWindowName(tab.tab_level > 0 ? `${window.name} › ${tab.name}` : window.name),
        help: (tab.tab_level > 0 ? tab.help : window.help) ?? "",
        level: tab.tab_level,
        tableName,
        fields: own.map((field) => ({
          value: field.column_name,
          label: labels.name(field.i18n_key, field.column_name),
        })),
      };
    })
    .filter((tab): tab is DictionaryTab => tab !== null)
    .sort((a, b) => a.label.localeCompare(b.label));
}

async function loadDictionary() {
  const [windows, tabs, fields] = await Promise.all([
    apiClient.get<{ data?: SysWindowRow[] }>("/sys/windows?limit=1000"),
    apiClient.get<{ data?: SysTabRow[] }>("/sys/tabs?limit=5000"),
    apiClient.get<{ data?: SysFieldRow[] }>("/sys/fields?limit=100000"),
  ]);
  return { windows: windows.data ?? [], tabs: tabs.data ?? [], fields: fields.data ?? [] };
}

/** Every tab of every window, with its fields in window order. */
export function useDictionaryTabs() {
  const { isSynced } = useElectric();
  const labels = useLabels();
  const collections = getSysCollections();
  const local = isSynced && !!collections;

  const windows = useCollectionRows<SysWindowRow>(collections?.windows);
  const tabs = useCollectionRows<SysTabRow>(collections?.tabs);
  const fields = useCollectionRows<SysFieldRow>(collections?.fields);

  const localData = useMemo(
    () => (local ? buildDictionaryTabs(windows, tabs, fields, labels) : undefined),
    [local, windows, tabs, fields, labels],
  );

  const remote = useQuery({
    queryKey: ["dictionary", "tabs"],
    queryFn: loadDictionary,
    select: useCallback(
      (rows: Awaited<ReturnType<typeof loadDictionary>>) =>
        buildDictionaryTabs(rows.windows, rows.tabs, rows.fields, labels),
      [labels],
    ),
    staleTime: 5 * 60 * 1000,
    enabled: !local,
  });

  if (local) {
    return { data: localData, isLoading: false };
  }
  return { data: remote.data, isLoading: remote.isLoading };
}

/** The tab a storage key is shown as — its first-level tab when there are several. */
export function tabForTable(
  tabs: DictionaryTab[] | undefined,
  tableName: string | undefined
): DictionaryTab | undefined {
  if (!tabs || !tableName) return undefined;
  const matches = tabs.filter((tab) => tab.tableName === tableName);
  return matches.find((tab) => tab.level === 0) ?? matches[0];
}

/** "Fee Invoice" → "fee-invoice", "Budget" → "budget". */
export function slugifyWindowName(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Find the top-level tab whose slug matches a URL slug. */
export function tabForSlug(
  tabs: DictionaryTab[] | undefined,
  slug: string | undefined
): DictionaryTab | undefined {
  if (!tabs || !slug) return undefined;
  const topLevel = tabs.filter((tab) => tab.level === 0);
  return topLevel.find((tab) => tab.slug === slug);
}
