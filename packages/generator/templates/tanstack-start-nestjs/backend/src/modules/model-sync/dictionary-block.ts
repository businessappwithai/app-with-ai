/**
 * The Application Dictionary, written back into the model.
 *
 * An administrator changes a field's default, a tab's order, a role's
 * description or a setting on the admin screens; the database is what the
 * running application reads, and the model is what the next generation reads.
 * This module turns the dictionary into the directive lines that state it, so a
 * regeneration from definition/model.eml.mmd gives back the same dictionary:
 *
 *   %%field <Entity>.<column> <key>: <value>   (field-properties.ts)
 *   %%tab <Entity> order: | where: | readOnly: | insert:
 *   %%role <role> help: | master:
 *   %%config <SETTING>: <value>
 *   %%entity <Entity> mobile: true
 *
 * `applyDictionaryBlock` removes every line of those kinds from the document —
 * a `%%field` line only when its key is one of the properties, so `enum:`,
 * `help:` and the logic keys stay where the author wrote them — and writes one
 * block in their place, after the last line of the model's preamble. Pure: no
 * database, no file, so the round-trip test drives it directly.
 *
 * Enum labels are not written back: they live on the model's own `%%enum` line,
 * which this module does not rewrite.
 */

import {
  type FieldProperties,
  formatFieldProperty,
  parseFieldPropertyLine,
  propertiesFromDictionary,
} from "../../common/field-properties";

export const BLOCK_START = "%% ---- Application Dictionary: kept in step by the application ----";
export const BLOCK_END = "%% ---- end of the Application Dictionary ----";

/** Columns every table carries; the generator decides them, never the model. */
const MANAGED_COLUMNS = new Set([
  "id",
  "version",
  "created_by",
  "updated_by",
  "created_at",
  "updated_at",
  "deleted_at",
  "is_active",
  "doc_status",
  "doc_status_message",
]);

/** The seeded settings and the value each is seeded with. */
const CONFIG_DEFAULTS: Record<string, string> = {
  CHAT_ENABLED: "true",
  CHAT_ONLY_MODE: "false",
  AUDIT_READS: "false",
};

const BUILT_IN_ROLES = new Set(["administrator", "user"]);

export interface DictionaryColumn {
  table: string;
  column: string;
  /** The `sys_column` row. */
  columnRow: Record<string, unknown>;
  /** The column's `sys_field` row on its entity's own tab, if any. */
  fieldRow?: Record<string, unknown>;
}

export interface DictionaryTab {
  table: string;
  order_by_clause?: string | null;
  where_clause?: string | null;
  is_read_only?: boolean | null;
  is_insert_record?: boolean | null;
}

export interface DictionaryRole {
  role_key: string;
  description?: string | null;
  is_master_role?: boolean | null;
}

export interface DictionarySnapshot {
  /** The tables whose own window is switched on for the phone app. */
  mobile?: string[];
  columns: DictionaryColumn[];
  tabs: DictionaryTab[];
  roles: DictionaryRole[];
  /** `sys_system` config_key → config_value. */
  config: Record<string, string | null>;
}

/** `InvoiceLine`, `INVOICE_LINE` and `invoice line` → `invoice_line`, as the generator names tables. */
export function snake(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
}

/** `bus_<table>` → the entity name the model's erDiagram uses for it. */
export function entityNamesByTable(source: string): Map<string, string> {
  const names = new Map<string, string>();
  let inDiagram = false;
  for (const line of source.split("\n")) {
    const trimmed = line.trim();
    if (/^erDiagram\b/.test(trimmed)) inDiagram = true;
    else if (/^(flowchart|graph|stateDiagram(-v2)?)\b/.test(trimmed)) inDiagram = false;
    if (!inDiagram) continue;
    const match = trimmed.match(/^([A-Za-z_][\w-]*)\s*(\["[^"]*"\])?\s*\{/);
    if (match?.[1]) {
      const base = snake(match[1]);
      names.set(base.startsWith("bus_") ? base : `bus_${base}`, match[1]);
    }
  }
  return names;
}

function tabLines(entity: string, tab: DictionaryTab): string[] {
  const lines: string[] = [];
  if (tab.order_by_clause) lines.push(`%%tab ${entity} order: ${tab.order_by_clause}`);
  if (tab.where_clause) lines.push(`%%tab ${entity} where: ${tab.where_clause}`);
  if (tab.is_read_only === true) lines.push(`%%tab ${entity} readOnly: true`);
  if (tab.is_insert_record === false) lines.push(`%%tab ${entity} insert: false`);
  return lines;
}

/** The block's lines, in a stable order, or none when the dictionary declares nothing. */
export function renderDictionaryBlock(snapshot: DictionarySnapshot, source: string): string[] {
  const entities = entityNamesByTable(source);
  const body: string[] = [];

  const columns = [...snapshot.columns].sort(
    (a, b) => a.table.localeCompare(b.table) || a.column.localeCompare(b.column)
  );
  for (const column of columns) {
    const entity = entities.get(column.table);
    if (!entity || MANAGED_COLUMNS.has(column.column)) continue;
    const props: FieldProperties = propertiesFromDictionary(column.columnRow, column.fieldRow);
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined) continue;
      body.push(formatFieldProperty(entity, column.column, key, value));
    }
  }

  for (const table of [...(snapshot.mobile ?? [])].sort()) {
    const entity = entities.get(table);
    if (entity) body.push(`%%entity ${entity} mobile: true`);
  }

  for (const tab of [...snapshot.tabs].sort((a, b) => a.table.localeCompare(b.table))) {
    const entity = entities.get(tab.table);
    if (entity) body.push(...tabLines(entity, tab));
  }

  for (const role of [...snapshot.roles].sort((a, b) => a.role_key.localeCompare(b.role_key))) {
    const key = role.role_key.trim().replace(/\s+/g, "_");
    if (BUILT_IN_ROLES.has(key.toLowerCase())) continue;
    const help = (role.description ?? "").trim();
    if (help && !help.startsWith("Declared by %%rbac as ")) {
      body.push(`%%role ${key} help: ${help.replace(/\s+/g, " ")}`);
    }
    if (role.is_master_role === true) body.push(`%%role ${key} master: true`);
  }

  for (const key of Object.keys(CONFIG_DEFAULTS)) {
    const value = snapshot.config[key];
    if (value !== null && value !== undefined && value !== CONFIG_DEFAULTS[key]) {
      body.push(`%%config ${key}: ${value}`);
    }
  }

  return body;
}

function isManagedLine(line: string): boolean {
  // A tab's help is not in the snapshot, so the block does not replace it.
  if (/^\s*%%tab\s+\w+\s+(order|where|readOnly|insert)\s*:/.test(line)) return true;
  if (/^\s*%%(role|config)\b/.test(line)) return true;
  if (/^\s*%%entity\s+\w+\s+mobile\s*:/.test(line)) return true;
  return parseFieldPropertyLine(line) !== null;
}

/** The text without any dictionary line or block: what the block replaces. */
export function stripDictionaryLines(text: string): string {
  const kept: string[] = [];
  let inBlock = false;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === BLOCK_START) {
      inBlock = true;
      continue;
    }
    if (inBlock) {
      if (trimmed === BLOCK_END) inBlock = false;
      continue;
    }
    if (!isManagedLine(line)) kept.push(line);
  }
  return kept.join("\n");
}

/**
 * The document with every dictionary line replaced by one block, written after
 * the preamble (the lines before the first rules or workflow section). Running
 * it twice gives the same document.
 */
export function applyDictionaryBlock(preamble: string, snapshot: DictionarySnapshot): string {
  const body = renderDictionaryBlock(snapshot, preamble);
  const text = stripDictionaryLines(preamble).replace(/\n{3,}/g, "\n\n").trimEnd();
  if (!body.length) return text;
  return `${text}\n\n${BLOCK_START}\n${body.join("\n")}\n${BLOCK_END}`;
}
