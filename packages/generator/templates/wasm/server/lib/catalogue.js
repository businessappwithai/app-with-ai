/**
 * The labels and the translations, in the database.
 *
 * One direction: the Application Dictionary's rows are the source, the default
 * language's entries in `sys_i18n` are written from them, and the screens read
 * those. Nothing goes back. A deployed application keeps the same entries in
 * `i18n/<language>/*.json`; a tab has no files, so here they are rows.
 */

import english from "../words.en.js";
import screens from "../../ui/words.en.js";
import { badRequest, conflict, notFound } from "./http.js";
import { placeholders, say } from "./say.js";

export const DEFAULT_LOCALE = "en";

/** A field, a file of texts: what a translation may be as long as. */
const LONGEST = 4000;

/** The screen sends a longer sheet in parts. */
const MOST_AT_ONCE = 1000;

const SOURCES = { ui: screens, api: english };

/** The dictionary tables whose rows have a label, and what each is found by. */
const LABELLED = [
  "sys_window",
  "sys_tab",
  "sys_field",
  "sys_field_group",
  "sys_category",
  "sys_ref_list",
];

/** Run `UPDATE … FROM (VALUES …)` over `rows`, a few hundred at a time. */
async function inBatches(db, rows, statement) {
  for (let at = 0; at < rows.length; at += 300) {
    const batch = rows.slice(at, at + 300);
    const width = batch[0].length;
    const values = batch
      .map((_, row) => `(${batch[0].map((__, cell) => `$${row * width + cell + 1}::text`).join(", ")})`)
      .join(", ");
    await db.query(statement(values), batch.flat());
  }
}

/** Put the model's keys on the dictionary's rows. */
export async function giveKeys(db, model) {
  const dictionary = model.dictionary || {};
  const keyed = (list, ...columns) =>
    (list || []).filter((row) => row.i18nKey).map((row) => [row.i18nKey, ...columns.map((column) => row[column])]);

  await inBatches(db, keyed(dictionary.windows, "name"), (values) =>
    `UPDATE sys_window t SET i18n_key = v.key FROM (VALUES ${values}) AS v(key, name) WHERE t.name = v.name`);
  await inBatches(db, keyed(dictionary.tables, "tableName"), (values) =>
    `UPDATE sys_table t SET i18n_key = v.key FROM (VALUES ${values}) AS v(key, table_name)
      WHERE t.table_name = v.table_name`);
  await inBatches(db, keyed(dictionary.tabs, "tableName", "window"), (values) =>
    `UPDATE sys_tab t SET i18n_key = v.key
       FROM (VALUES ${values}) AS v(key, table_name, window_name), sys_table s, sys_window w
      WHERE s.table_name = v.table_name AND w.name = v.window_name
        AND t.sys_table_id = s.sys_table_id AND t.sys_window_id = w.sys_window_id`);
  await inBatches(db, keyed(dictionary.fields, "tableName", "columnName"), (values) =>
    `UPDATE sys_field f SET i18n_key = v.key
       FROM (VALUES ${values}) AS v(key, table_name, column_name), sys_table s, sys_column c
      WHERE s.table_name = v.table_name AND c.sys_table_id = s.sys_table_id
        AND c.column_name = v.column_name AND f.sys_column_id = c.sys_column_id`);
  await inBatches(db, keyed(dictionary.fieldGroups, "tableName", "name"), (values) =>
    `UPDATE sys_field_group g SET i18n_key = v.key
       FROM (VALUES ${values}) AS v(key, table_name, name), sys_table s, sys_tab t
      WHERE s.table_name = v.table_name AND t.sys_table_id = s.sys_table_id
        AND g.sys_tab_id = t.sys_tab_id AND g.name = v.name`);
  await inBatches(db, keyed(model.categories, "name"), (values) =>
    `UPDATE sys_category t SET i18n_key = v.key FROM (VALUES ${values}) AS v(key, name) WHERE t.name = v.name`);
  await inBatches(
    db,
    (model.enums || []).flatMap((declared) =>
      Object.entries(declared.i18nKeys || {}).map(([value, key]) => [key, declared.referenceId, value])
    ),
    (values) =>
      `UPDATE sys_ref_list t SET i18n_key = v.key FROM (VALUES ${values}) AS v(key, reference, value)
        WHERE t.sys_reference_id = v.reference::int AND t.value = v.value`
  );
}

/**
 * Write the default language's labels from the dictionary as it stands.
 *
 * What the dictionary has no column for comes from the model: the plural of a
 * window's or tab's name, while the name is still the model's, and the words of
 * a status and of Reopen.
 */
export async function writeDefaultLabels(db, model) {
  const labels = model.i18n?.labels || {};
  const rows = [];
  for (const table of LABELLED) {
    rows.push(...(await db.query(`SELECT i18n_key AS key, name FROM ${table} WHERE i18n_key IS NOT NULL`)));
  }
  for (const [key, entry] of Object.entries(labels)) {
    if (/^(state|action)\./.test(key)) rows.push({ key, name: entry.name });
  }
  await db.query("INSERT INTO sys_language (locale) VALUES ($1) ON CONFLICT DO NOTHING", [DEFAULT_LOCALE]);
  await inBatches(
    db,
    rows.map(({ key, name }) => [key, name, labels[key]?.name === name ? (labels[key].plural ?? null) : null]),
    (values) => `
      INSERT INTO sys_i18n (locale, file, key, text, plural)
      SELECT '${DEFAULT_LOCALE}', 'dictionary', key, text, plural FROM (VALUES ${values}) AS v(key, text, plural)
      ON CONFLICT (locale, file, key) DO UPDATE
        SET text = EXCLUDED.text, plural = EXCLUDED.plural, updated_at = NOW()`
  );
}

/** After one row of the dictionary was saved: its label follows it. */
export async function writeDefaultLabel(db, { i18n_key: key, name }) {
  if (!key) return;
  await db.query(
    `INSERT INTO sys_i18n (locale, file, key, text) VALUES ($1, 'dictionary', $2, $3)
       ON CONFLICT (locale, file, key) DO UPDATE SET text = EXCLUDED.text, updated_at = NOW()`,
    [DEFAULT_LOCALE, key, name]
  );
}

export async function languages(db) {
  return (await db.query("SELECT locale FROM sys_language ORDER BY locale")).map((row) => row.locale);
}

/** The language asked for, its parent, or the default. Takes a code or an Accept-Language header. */
export function nearest(asked, locales) {
  for (const part of String(asked ?? "").split(",").slice(0, 10)) {
    const tag = part.split(";")[0].trim().toLowerCase();
    if (!tag) continue;
    const found =
      locales.find((locale) => locale.toLowerCase() === tag) ??
      locales.find((locale) => locale.toLowerCase() === tag.split("-")[0]);
    if (found) return found;
  }
  return DEFAULT_LOCALE;
}

async function entriesOf(db, locale, file) {
  const rows = await db.query("SELECT key, text, plural FROM sys_i18n WHERE locale = $1 AND file = $2", [
    locale,
    file,
  ]);
  return new Map(rows.map((row) => [row.key, row]));
}

const texts = (entries) => Object.fromEntries([...entries].map(([key, row]) => [key, row.text]));

/** The words of the screens in one language, over English's. */
export async function screenWords(db, asked) {
  const locales = await languages(db);
  const locale = nearest(asked, locales);
  const own = locale === DEFAULT_LOCALE ? {} : texts(await entriesOf(db, locale, "ui"));
  return { locale, defaultLocale: DEFAULT_LOCALE, locales, messages: { ...screens, ...own } };
}

/** What the API needs to say a message in the language a request asks for. Null when that is English. */
export async function speakerFor(db, acceptLanguage) {
  if (!acceptLanguage) return null;
  const locale = nearest(acceptLanguage, await languages(db));
  if (locale === DEFAULT_LOCALE) return null;
  return {
    locale,
    messages: texts(await entriesOf(db, locale, "api")),
    labels: texts(await entriesOf(db, locale, "dictionary")),
  };
}

/**
 * Whose a label is: the tables a reader must be able to read to be shown it.
 * None for a category or a list value, which everybody signed in may see. A key
 * says what a table and its columns are called.
 */
const audiences = new WeakMap();
function audienceOf(model) {
  let audience = audiences.get(model);
  if (audience) return audience;
  audience = new Map();
  const add = (key, table) => {
    if (!key) return;
    if (!audience.has(key)) audience.set(key, []);
    if (table) audience.get(key).push(table);
  };
  const dictionary = model.dictionary || {};
  const windowKeys = new Map((dictionary.windows || []).map((window) => [window.name, window.i18nKey]));
  for (const tab of dictionary.tabs || []) {
    add(tab.i18nKey, tab.tableName);
    // A line item's reader sees the name of the window it is in.
    add(windowKeys.get(tab.window), tab.tableName);
  }
  for (const row of [...(dictionary.fieldGroups || []), ...(dictionary.fields || [])]) {
    add(row.i18nKey, row.tableName);
  }
  for (const category of model.categories || []) add(category.i18nKey);
  for (const declared of model.enums || []) {
    for (const key of Object.values(declared.i18nKeys || {})) add(key);
  }
  for (const table of Object.keys(model.lifecycle || {})) {
    const stem = table.replace(/^bus_/, "");
    add(`action.${stem}.reopen`, table);
    for (const state of model.lifecycle[table].values || []) add(`state.${stem}.${state}`, table);
  }
  audiences.set(model, audience);
  return audience;
}

/**
 * The labels in one language, over the default language's, for the tables this
 * caller may read (`readable` null: all of them). A key the model does not know
 * is the administrator's alone.
 */
export async function labelsFor(db, model, asked, readable, isAdmin) {
  const locales = await languages(db);
  const locale = nearest(asked, locales);
  const base = await entriesOf(db, DEFAULT_LOCALE, "dictionary");
  const own = locale === DEFAULT_LOCALE ? base : await entriesOf(db, locale, "dictionary");
  const audience = audienceOf(model);
  const entries = {};
  for (const [key, row] of base) {
    const tables = audience.get(key);
    if (!tables && !isAdmin) continue;
    if (tables?.length && readable && !tables.some((table) => readable.has(table))) continue;
    // A translation with no plural uses its own name, not English's plural.
    const shown = own.get(key) ?? row;
    entries[key] = { name: shown.text, ...(shown.plural ? { plural: shown.plural } : {}) };
  }
  return { locale, defaultLocale: DEFAULT_LOCALE, locales, entries };
}

// ── Translations ─────────────────────────────────────────────────────────────

/** The keys a language needs for one English file: a form for each way it counts. */
export function neededKeys(source, forms) {
  const out = new Map();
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

/** Every text a language needs, with the English it is translated from. */
async function needed(db, locale) {
  const out = new Map();
  const put = (entry) => out.set(`${entry.file}:${entry.key}`, entry);
  const labels = await entriesOf(db, DEFAULT_LOCALE, "dictionary");
  for (const [key, row] of [...labels].sort(([a], [b]) => (a < b ? -1 : 1))) {
    put({ file: "dictionary", key, source: row.text, ...(row.plural ? { sourcePlural: row.plural } : {}) });
  }
  const forms = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
  for (const [file, source] of Object.entries(SOURCES)) {
    for (const [key, text] of neededKeys(source, forms)) put({ file, key, source: text });
  }
  return out;
}

const sourceText = (entry) => (entry.sourcePlural ? `${entry.source}\n${entry.sourcePlural}` : entry.source);

/** A language that is here and is not the default, spelled as it is stored. */
async function another(db, asked) {
  const locale = (await languages(db)).find((each) => each === asked);
  if (!locale) throw notFound(say("i18n.noSuchLanguage", { code: asked }));
  if (locale === DEFAULT_LOCALE) throw badRequest(say("i18n.defaultIsWritten"));
  return locale;
}

export async function translations(db, asked) {
  const locale = await another(db, asked);
  const rows = await db.query("SELECT file, key, text, plural, source FROM sys_i18n WHERE locale = $1", [locale]);
  const has = new Map(rows.map((row) => [`${row.file}:${row.key}`, row]));
  const entries = [...(await needed(db, locale))].map(([id, entry]) => {
    const own = has.get(id);
    if (!own) return entry;
    return {
      ...entry,
      text: own.text,
      ...(own.plural ? { plural: own.plural } : {}),
      ...(own.source && own.source !== sourceText(entry) ? { changed: true } : {}),
    };
  });
  return { locale, entries };
}

/** What came in, or a refusal of something that is not a translation at all. */
function writeOf(body) {
  const { file, key, text = null, plural = null, source = null } = body ?? {};
  const words = (value) => value === null || typeof value === "string";
  if (!["dictionary", "ui", "api"].includes(file) || typeof key !== "string" || ![text, plural, source].every(words)) {
    throw badRequest(say("i18n.badWrite"));
  }
  return { file, key, text: text?.trim() ?? "", plural: plural?.trim() ?? "", source: source?.trim() ?? "" };
}

/** Why a translation cannot be used, or null. */
function refusalOf(entry, { text, plural }) {
  if (Math.max(text.length, entry.sourcePlural ? plural.length : 0) > LONGEST) {
    return say("i18n.tooLong", { limit: LONGEST });
  }
  if (entry.file === "dictionary") return null;
  // A name in braces the application does not fill in would be shown as it is typed.
  const known = placeholders(entry.source);
  const unknown = placeholders(text).filter((name) => !known.includes(name));
  if (!unknown.length) return null;
  return say("i18n.unknownPlaceholder", { names: unknown.map((name) => `{${name}}`).join(", ") });
}

/** Write one text of one language, or take it away. */
export async function translate(db, asked, body) {
  const write = writeOf(body);
  const { file, key, text } = write;
  const locale = await another(db, asked);
  const entry = (await needed(db, locale)).get(`${file}:${key}`);
  if (!entry) throw notFound(say("i18n.noSuchEntry", { key }));
  const refusal = refusalOf(entry, write);
  if (refusal) throw badRequest(refusal);
  if (!text) {
    await db.remove("sys_i18n", { locale, file, key });
    return entry;
  }
  const plural = entry.sourcePlural ? write.plural : "";
  await save(db, locale, [[file, key, text, plural || null, sourceText(entry)]]);
  return { ...entry, text, ...(plural ? { plural } : {}) };
}

/**
 * Write what a sheet holds. One that cannot be used is answered with its reason
 * and does not stop the others.
 */
export async function translateAll(db, asked, body) {
  const entries = body?.entries;
  if (!Array.isArray(entries) || entries.length > MOST_AT_ONCE) {
    throw badRequest(say("i18n.badSheet", { limit: MOST_AT_ONCE }));
  }
  const writes = entries.map(writeOf);
  const locale = await another(db, asked);
  const known = await needed(db, locale);
  const refused = [];
  const good = new Map();
  const gone = [];
  for (const write of writes) {
    const { file, key, text } = write;
    const entry = known.get(`${file}:${key}`);
    const message = entry ? refusalOf(entry, write) : say("i18n.noSuchEntry", { key });
    if (message) refused.push({ file, key, message });
    else if (!text) gone.push({ locale, file, key });
    else {
      const plural = entry.sourcePlural ? write.plural : "";
      good.set(`${file}:${key}`, [file, key, text, plural || null, write.source || sourceText(entry)]);
    }
  }
  // One transaction: outside one, the browser writes its database out after every statement.
  await db.transaction(async (tx) => {
    for (const row of gone) await tx.remove("sys_i18n", row);
    await save(tx, locale, [...good.values()]);
  });
  return { saved: good.size + gone.length, refused };
}

/** Rows of file, key, text, plural and the default text they were translated from. */
const save = (db, locale, rows) =>
  inBatches(
    db,
    rows.map((row) => [locale, ...row]),
    (values) => `
      INSERT INTO sys_i18n (locale, file, key, text, plural, source)
      SELECT * FROM (VALUES ${values}) AS v(locale, file, key, text, plural, source)
      ON CONFLICT (locale, file, key) DO UPDATE
        SET text = EXCLUDED.text, plural = EXCLUDED.plural, source = EXCLUDED.source, updated_at = NOW()`
  );

/** A language's code as it is written, or null for one that is not a language. */
function canonical(asked) {
  try {
    const [locale] = Intl.getCanonicalLocales(String(asked ?? "").trim());
    if (!locale || locale.length > 35) return null;
    const names = new Intl.DisplayNames([DEFAULT_LOCALE], { type: "language", fallback: "none" });
    return names.of(locale) ? locale : null;
  } catch {
    return null;
  }
}

/** Start a language: it is offered at once, in English until it is translated. */
export async function addLanguage(db, asked) {
  const locale = canonical(asked);
  if (!locale) throw badRequest(say("i18n.notALanguage", { code: String(asked ?? "") }));
  const added = await db.one(
    "INSERT INTO sys_language (locale) VALUES ($1) ON CONFLICT DO NOTHING RETURNING locale",
    [locale]
  );
  if (!added) throw conflict(say("i18n.languageExists", { code: locale }));
  return { locale };
}

/** Take away every translation of one language, those of texts no longer said too. */
export async function clearTranslations(db, asked) {
  const locale = await another(db, asked);
  const cleared = await db.count("sys_i18n", { locale });
  await db.remove("sys_i18n", { locale });
  return { cleared };
}

/** Take away a language nobody has translated anything into. */
export async function removeLanguage(db, asked) {
  const locale = await another(db, asked);
  const count = await db.count("sys_i18n", { locale });
  if (count > 0) throw conflict(say("i18n.languageInUse", { code: locale, count }));
  await db.remove("sys_language", { locale });
}
