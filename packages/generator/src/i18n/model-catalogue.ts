/**
 * The labels a model gives, before there is a database: the rows the seeds are
 * about to write, read by the same functions the running application uses on
 * the rows they wrote. Both must say the same, or the application would take
 * the difference for a word somebody typed into the file; suite 33-i18n of a
 * generated application compares them.
 */

import { type DictionaryContext, DictionaryGenerator } from "../generators/dictionary.generator";
import { lifecycleTable } from "../generators/tanstack-start-nestjs/lifecycle-module";
import type { ParsedModel } from "../pipeline/parse-model";
import {
  assignKeys,
  buildCatalogue,
  type DictionaryRows,
  type LabelCatalogue,
  type LifecycleStates,
} from "./catalogue";

/** The administrative windows seeded by templates/common/seeds/sys-dictionary.ts.hbs. */
export const ADMIN_WINDOWS: ReadonlyArray<[name: string, route: string]> = [
  ["Automations", "/admin/automations"],
  ["Audit Log", "/admin/audit"],
  ["Table and Column", "/admin/tables"],
  ["Window, Tab and Field", "/admin/windows"],
  ["User", "/admin/users"],
  ["Role", "/admin/roles"],
  ["System Configuration", "/admin/system-config"],
  ["Access Controls", "/admin/access-controls"],
];

/** The columns every form ends with, in the seed's words, whatever the model called them. */
const SYSTEM_FIELDS: ReadonlyArray<[column: string, name: string]> = [
  ["is_active", "Active"],
  ["created_by", "Created By"],
  ["created_at", "Created Date"],
  ["updated_by", "Updated By"],
  ["updated_at", "Updated Date"],
];

/** `pending_review` → "Pending Review", as the references seed spells a value with no label. */
function valueLabel(value: string): string {
  return value
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/** What both stacks seed alike: the tables, the tabs and the values of every list. */
function sharedRows(model: ParsedModel, context: DictionaryContext) {
  return {
    tables: context.sysTables.map((table) => ({
      id: table._tempId,
      name: table.name,
      tableName: table.table_name,
    })),
    tabs: context.sysTabs.map((tab) => ({
      id: tab._tempId,
      name: tab.name,
      windowId: tab._windowRef,
      tableId: tab._tableRef,
      level: tab.tab_level ?? 0,
    })),
    values: model.enums.flatMap((list) =>
      list.values.map((value) => ({
        id: `${list.referenceId}.${value}`,
        name: list.labels?.[value] ?? valueLabel(value),
        list: list.name,
        value,
      }))
    ),
  };
}

function flowsOf(model: ParsedModel, context: DictionaryContext): Record<string, LifecycleStates> {
  return lifecycleTable(
    model.entities.map((entity, index) => ({
      name: entity.name,
      tableName: context.sysTables[index]?.table_name ?? "",
      attributes: entity.attributes,
    })),
    model.workflows
  );
}

/**
 * The browser application's labels, and the key of each of its rows by the id
 * the dictionary context gave it. That application seeds the context as it is:
 * no administrative windows, no sections the model did not declare, and every
 * column under the name the model gives it.
 */
export function browserCatalogue(
  model: ParsedModel,
  context: DictionaryContext
): { labels: LabelCatalogue; keys: Map<string, string> } {
  const columns = new Map(context.sysColumns.map((column) => [column._tempId, column.column_name]));
  const rows: DictionaryRows = {
    ...sharedRows(model, context),
    windows: context.sysWindows.map((window) => ({ id: window._tempId, name: window.name })),
    fields: context.sysFields.map((field) => ({
      id: field._tempId,
      name: field.name,
      tabId: field._tabRef,
      columnName: columns.get(field._columnRef) ?? "",
    })),
    groups: context.sysFieldGroups
      .filter((group) => group._tabRef)
      .map((group) => ({ id: group._tempId, name: group.name, tabId: group._tabRef as string })),
    categories: model.categories.map((category) => ({
      id: `category.${category.name}`,
      name: category.name,
      code: category.code,
    })),
  };
  assignKeys(rows);
  const keys = new Map(
    Object.values(rows)
      .flat()
      .map((row) => [row.id, row.key ?? ""])
  );
  return { labels: buildCatalogue(rows, flowsOf(model, context)), keys };
}

export function modelCatalogue(model: ParsedModel): LabelCatalogue {
  const context = new DictionaryGenerator({
    databaseType: "postgresql",
    includeRbac: true,
    randomizeFieldOrder: false,
  }).generateDictionaryContext(model.entities, model.relationships);

  const windowNames = new Set(context.sysWindows.map((window) => window.name));
  const columns = new Map(context.sysColumns.map((column) => [column._tempId, column.column_name]));
  const rows: DictionaryRows = {
    ...sharedRows(model, context),
    windows: [
      ...context.sysWindows.map((window) => ({ id: window._tempId, name: window.name })),
      ...ADMIN_WINDOWS.map(([name, route]) => ({
        id: route,
        name: windowNames.has(name) ? `${name} Management` : name,
        route,
      })),
    ],
    fields: [],
    groups: [],
    categories: (model.categories.length > 0
      ? model.categories
      : [{ name: "General", code: "general" }]
    ).map((category) => ({ id: category.code, name: category.name, code: category.code })),
  };

  for (const tab of context.sysTabs) {
    const fields = context.sysFields.filter((field) => field._tabRef === tab._tempId);
    for (const field of fields) {
      const columnName = columns.get(field._columnRef);
      if (!columnName || SYSTEM_FIELDS.some(([system]) => system === columnName)) continue;
      rows.fields.push({
        id: field._tempId,
        name: field.name,
        tabId: tab._tempId,
        columnName,
        active: field.is_active !== false,
      });
    }
    for (const [columnName, name] of SYSTEM_FIELDS) {
      rows.fields.push({
        id: `${tab._tempId}.${columnName}`,
        name,
        tabId: tab._tempId,
        columnName,
      });
    }
    const declared = context.sysFieldGroups.filter((group) => group._tabRef === tab._tempId);
    const names =
      declared.length > 0 ? declared.map((group) => group.name) : ["General", "Details"];
    for (const name of ["Highlights", ...names, "System"]) {
      rows.groups.push({ id: `${tab._tempId}.${rows.groups.length}`, name, tabId: tab._tempId });
    }
  }

  assignKeys(rows);
  return buildCatalogue(rows, flowsOf(model, context));
}
