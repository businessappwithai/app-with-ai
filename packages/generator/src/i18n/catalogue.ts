/**
 * The default-language label file, derived from the Application Dictionary.
 *
 * `i18n/en/dictionary.json` holds what every window, tab, field, section, list
 * value, category and status is called. The running application reads its labels
 * from there and nowhere else; the dictionary's names are what the file is
 * written from. This module is the one reading of both: the generator writes the
 * first file with it, and the application keeps that file in step with it.
 *
 * A row's help and description stand beside its label, as `<key>.help`,
 * `<key>.description` and, for a table's, `<key>.about`.
 *
 * `ui.json` (the words of the screens) and `api.json` (the API's messages) stand
 * beside it: key → text, their English written by the generator.
 *
 * A key is made of table and column names, never of a label or a row id: a label
 * changes when somebody renames it, and the ids are new on every seed.
 *
 * packages/generator/src/i18n/catalogue.ts and templates/common/i18n-catalogue.ts
 * are byte copies of each other, held by a test. No imports: it runs in a browser tab.
 */

export const DEFAULT_LOCALE = "en";

export interface LabelEntry {
  name: string;
  /** Windows and tabs only: the title of a list of them. */
  plural?: string;
}

export type LabelCatalogue = Record<string, LabelEntry>;

interface Row {
  id: string;
  name: string;
  help?: string | null;
  description?: string | null;
  /** `i18n_key`, once it has been given. It never changes afterwards. */
  key?: string | null;
  /** Off: keeps its key, is on no screen and in no file. */
  active?: boolean;
}

export interface DictionaryRows {
  /** `route` is set on an administrative window, which shows no table. */
  windows: Array<Row & { route?: string | null }>;
  tables: Array<Row & { tableName: string; windowId?: string | null }>;
  tabs: Array<Row & { windowId: string; tableId: string; level: number }>;
  fields: Array<Row & { tabId: string; columnName: string }>;
  groups: Array<Row & { tabId: string }>;
  categories: Array<Row & { code: string }>;
  values: Array<Row & { list: string; value: string }>;
  /** The APP_HELP setting: help for the application itself, filed as `application.help`. */
  applicationHelp?: string | null;
}

export type RowKind = Exclude<keyof DictionaryRows, "applicationHelp">;

/** What a status flow contributes: the values its column may hold. */
export interface LifecycleStates {
  hasMachine: boolean;
  values: string[];
}

/** The plural of a label, for a list's title. A label already plural is left alone. */
export function pluralLabel(label: string): string {
  // A name in capitals stays in capitals ("DEPRECIATION ENTRIES"); a short one is an acronym ("CAPAs").
  if (label.length > 5 && !/[a-z]/.test(label)) return plural(label.toLowerCase()).toUpperCase();
  return plural(label);
}

function plural(label: string): string {
  if (/[^aeiou]y$/i.test(label)) return `${label.slice(0, -1)}ies`;
  if (/is$/i.test(label)) return `${label.slice(0, -2)}es`;
  if (/(ss|us|sh|ch|x|z)$/i.test(label)) return `${label}es`;
  if (/s$/i.test(label)) return label;
  return `${label}s`;
}

/** `closed_won` → "Closed won": the words a status button shows, as `moveLabel` spells them. */
export function stateLabel(state: string): string {
  const words = state.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  const text = words === words.toUpperCase() ? words.toLowerCase() : words;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function slug(text: string): string {
  return (
    text
      .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, "_")
      .replace(/^_+|_+$/g, "") || "unnamed"
  );
}

/** A table's name in a key: `bus_sales_order` → `sales_order`. */
export function tableStem(tableName: string): string {
  return tableName.replace(/^bus_/, "");
}

export function stateKey(tableName: string, state: string): string {
  return `state.${tableStem(tableName)}.${state}`;
}

export function reopenKey(tableName: string): string {
  return `action.${tableStem(tableName)}.reopen`;
}

/** The table a window is about: the one on its first-level tab, else the one that names it. */
function ownTable(rows: DictionaryRows, windowId: string) {
  const tab = rows.tabs
    .filter((candidate) => candidate.windowId === windowId)
    .sort((a, b) => a.level - b.level)[0];
  return (
    rows.tables.find((table) => table.id === tab?.tableId) ??
    rows.tables.find((table) => table.windowId === windowId)
  );
}

export interface GivenKey {
  kind: RowKind;
  id: string;
  key: string;
}

/**
 * Give a key to every row that has none, and return the ones given. A row that
 * has a key keeps it, whatever it has been renamed to. A table is the exception:
 * its key says which window or tab names its records, so it is worked out again.
 */
export function assignKeys(rows: DictionaryRows): GivenKey[] {
  const given: GivenKey[] = [];
  const kinds: RowKind[] = ["windows", "tabs", "fields", "groups", "categories", "values"];
  const taken = new Set<string>();
  for (const kind of kinds) for (const row of rows[kind]) if (row.key) taken.add(row.key);

  const give = (kind: RowKind, row: Row, wanted: string) => {
    if (row.key) return;
    let key = wanted;
    for (let n = 2; taken.has(key); n++) key = `${wanted}_${n}`;
    taken.add(key);
    row.key = key;
    given.push({ kind, id: row.id, key });
  };

  for (const window of rows.windows) {
    const table = ownTable(rows, window.id);
    const route = window.route?.replace(/^\/(admin\/)?/, "");
    give(
      "windows",
      window,
      route
        ? `window.sys.${slug(route)}`
        : `window.${table ? tableStem(table.tableName) : slug(window.name)}`
    );
  }
  const windows = new Map(rows.windows.map((window) => [window.id, window]));
  const tables = new Map(rows.tables.map((table) => [table.id, table]));
  for (const tab of rows.tabs) {
    const window = windows.get(tab.windowId)?.key?.replace(/^window\./, "") ?? "none";
    const table = tables.get(tab.tableId);
    give("tabs", tab, `tab.${window}.${table ? tableStem(table.tableName) : slug(tab.name)}`);
  }
  const tabs = new Map(rows.tabs.map((tab) => [tab.id, tab.key?.replace(/^tab\./, "") ?? "none"]));
  for (const field of rows.fields) {
    give("fields", field, `field.${tabs.get(field.tabId) ?? "none"}.${field.columnName}`);
  }
  for (const group of rows.groups) {
    give("groups", group, `group.${tabs.get(group.tabId) ?? "none"}.${slug(group.name)}`);
  }
  for (const category of rows.categories) {
    give("categories", category, `category.${slug(category.code)}`);
  }
  // The value as it is stored: "A+" and "A-" are two values and one slug.
  for (const value of rows.values) {
    give("values", value, `enum.${slug(value.list)}.${value.value}`);
  }

  for (const table of rows.tables) {
    const own = rows.tabs
      .filter((tab) => tab.tableId === table.id)
      .sort((a, b) => a.level - b.level)[0];
    const window = windows.get(own?.windowId ?? table.windowId ?? "");
    const key =
      (own && own.level > 0 ? own.key : window?.key) ?? `table.${tableStem(table.tableName)}`;
    if (key !== table.key) {
      table.key = key;
      given.push({ kind: "tables", id: table.id, key });
    }
  }
  return given;
}

/** The labels the dictionary gives, in a stable order. Every row must have its key. */
export function buildCatalogue(
  rows: DictionaryRows,
  lifecycles: Record<string, LifecycleStates> = {}
): LabelCatalogue {
  const out: LabelCatalogue = {};
  const put = (row: Row, withPlural = false) => {
    if (!row.key || row.active === false) return;
    out[row.key] = withPlural
      ? { name: row.name, plural: pluralLabel(row.name) }
      : { name: row.name };
  };
  for (const row of rows.windows) put(row, true);
  for (const row of rows.tabs) put(row, true);
  for (const row of rows.tables) if (row.key?.startsWith("table.")) put(row, true);
  for (const row of rows.fields) put(row);
  for (const row of rows.groups) put(row);
  for (const row of rows.categories) put(row);
  for (const row of rows.values) put(row);
  const text = (key: string | null | undefined, suffix: string, value?: string | null) => {
    if (key && out[key] && value?.trim()) out[`${key}.${suffix}`] = { name: value };
  };
  for (const kind of ["windows", "tabs", "fields", "groups"] as const) {
    for (const row of rows[kind]) {
      text(row.key, "help", row.help);
      text(row.key, "description", row.description);
    }
  }
  for (const table of rows.tables) text(table.key, "about", table.description);
  if (rows.applicationHelp?.trim()) out["application.help"] = { name: rows.applicationHelp };
  for (const [tableName, lifecycle] of Object.entries(lifecycles)) {
    if (!lifecycle.hasMachine) continue;
    for (const state of lifecycle.values) {
      out[stateKey(tableName, state)] = { name: stateLabel(state) };
    }
    out[reopenKey(tableName)] = { name: "Reopen" };
  }
  return sorted(out);
}

function sorted(catalogue: LabelCatalogue): LabelCatalogue {
  return Object.fromEntries(
    Object.entries(catalogue).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
  );
}

/**
 * The default file as it should now read. The dictionary decides every name it
 * has a place for. What it has no place for is the file's own and is kept: a
 * plural somebody corrected, while the name it belongs to is the same, and the
 * words of a status, which only this file holds.
 */
export function mergeDefault(derived: LabelCatalogue, file: LabelCatalogue): LabelCatalogue {
  const out: LabelCatalogue = {};
  for (const [key, entry] of Object.entries(derived)) {
    const written = file[key];
    if (/^(state|action)\./.test(key)) {
      out[key] = { name: written?.name || entry.name };
      continue;
    }
    out[key] =
      entry.plural !== undefined && written?.plural && written.name === entry.name
        ? { name: entry.name, plural: written.plural }
        : entry;
  }
  return out;
}

/**
 * The file after the model has been generated again, from the last generated file
 * (`baseline`), the file as it stands (`live`) and the new one. A word somebody
 * changed stays; one nobody changed follows the model; an entry the application
 * added is kept until it next starts and reads its own dictionary.
 */
export function mergeRegenerated(
  baseline: LabelCatalogue,
  live: LabelCatalogue,
  next: LabelCatalogue
): LabelCatalogue {
  const out: LabelCatalogue = {};
  for (const [key, entry] of Object.entries(live)) if (!baseline[key]) out[key] = entry;
  for (const [key, entry] of Object.entries(next)) {
    const before = baseline[key];
    const now = live[key];
    const changed = !!now && (!before || now.name !== before.name || now.plural !== before.plural);
    out[key] = changed ? now : entry;
  }
  return sorted(out);
}

export function serializeCatalogue(catalogue: LabelCatalogue): string {
  return `${JSON.stringify(catalogue, null, 2)}\n`;
}

/** Read a label file. Throws on text that is not one; drops an entry with no name. */
export function parseCatalogue(text: string): LabelCatalogue {
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("a label file is one JSON object of key → { name }");
  }
  const out: LabelCatalogue = {};
  for (const [key, value] of Object.entries(parsed)) {
    const entry = value as { name?: unknown; plural?: unknown } | null;
    if (typeof entry?.name !== "string" || !entry.name.trim()) continue;
    out[key] = { name: entry.name };
    if (typeof entry.plural === "string" && entry.plural.trim()) out[key].plural = entry.plural;
  }
  return out;
}

/** `ui.json` and `api.json`: key → text. */
export type MessageCatalogue = Record<string, string>;

export function serializeMessages(messages: MessageCatalogue): string {
  const keys = Object.keys(messages).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return `${JSON.stringify(Object.fromEntries(keys.map((key) => [key, messages[key]])), null, 2)}\n`;
}

/** Read a file of messages. Throws on text that is not one; drops an entry with no text. */
export function parseMessages(text: string): MessageCatalogue {
  const parsed: unknown = JSON.parse(text);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("a file of messages is one JSON object of key → text");
  }
  const entries = Object.entries(parsed).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string" && !!entry[1].trim()
  );
  return Object.fromEntries(entries);
}

/** `mergeRegenerated` for messages: a text somebody changed stays, the rest is the new one. */
export function mergeMessages(
  baseline: MessageCatalogue,
  live: MessageCatalogue,
  next: MessageCatalogue
): MessageCatalogue {
  const out: MessageCatalogue = {};
  for (const [key, text] of Object.entries(live)) if (!(key in baseline)) out[key] = text;
  for (const [key, text] of Object.entries(next)) {
    out[key] = key in live && live[key] !== baseline[key] ? live[key]! : text;
  }
  return out;
}

/** The names in braces a text has: `{count} rows` → `count`. */
export function placeholders(text: string): string[] {
  return [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]!))];
}

/**
 * The keys a language needs for one English file. English has a form for one and
 * a form for the rest; another language may have more (`few`, `many`) or only one,
 * and each is a key of its own, translated from English's `_other`.
 */
export function neededKeys(
  source: MessageCatalogue,
  forms: readonly string[]
): Map<string, string> {
  const out = new Map<string, string>();
  for (const [key, text] of Object.entries(source)) {
    const base = /^(.*)_(one|other)$/.exec(key);
    if (!base || !(`${base[1]}_one` in source) || !(`${base[1]}_other` in source)) {
      out.set(key, text);
      continue;
    }
    if (base[2] === "one") continue;
    for (const form of forms) out.set(`${base[1]}_${form}`, source[`${base[1]}_${form}`] ?? text);
  }
  return out;
}
