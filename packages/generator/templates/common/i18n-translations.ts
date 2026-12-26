/**
 * The translation tables: `sys_language` and `sys_translation`.
 *
 * The generator writes `i18n/<language>/` from the model and the shipped words;
 * `importTranslations` loads that into the database on every setup, and from
 * then on the database is what the application reads and Admin → Translations
 * writes. A word changed there is kept; one nobody changed follows the files.
 */

import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { type Kysely, sql } from 'kysely';
import {
  buildCatalogue,
  DEFAULT_LOCALE,
  type LabelCatalogue,
  parseCatalogue,
  parseMessages,
} from './i18n-catalogue';
import { helpTranslator } from './i18n-help';
import { readDictionary } from './i18n-store';

export type Scope = 'dictionary' | 'ui' | 'api';
const SCOPES: readonly Scope[] = ['dictionary', 'ui', 'api'];

export interface StoredTranslation {
  scope: Scope;
  key: string;
  /** Null takes the translation away. */
  text: string | null;
  plural: string | null;
  /** The default text it was translated from. */
  source: string | null;
}

const BATCH = 500;

export async function storedLanguages(db: Kysely<any>): Promise<string[]> {
  const { rows } = await sql<{ locale: string }>`
    SELECT locale FROM sys_language WHERE NOT removed ORDER BY locale`.execute(db);
  return rows.map((row) => row.locale);
}

export async function addStoredLanguage(db: Kysely<any>, locale: string): Promise<void> {
  await sql`
    INSERT INTO sys_language (locale) VALUES (${locale})
    ON CONFLICT (locale) DO UPDATE SET removed = FALSE`.execute(db);
}

/** Kept as removed, so that the next setup does not bring it back from its files. */
export async function removeStoredLanguage(db: Kysely<any>, locale: string): Promise<void> {
  await sql`UPDATE sys_language SET removed = TRUE WHERE locale = ${locale}`.execute(db);
}

export async function storedTranslations(
  db: Kysely<any>,
  locale: string,
): Promise<StoredTranslation[]> {
  const { rows } = await sql<StoredTranslation>`
    SELECT scope, i18n_key AS key, text, plural, source
      FROM sys_translation WHERE locale = ${locale} AND text IS NOT NULL
     ORDER BY scope, i18n_key`.execute(db);
  return rows;
}

export async function writeStoredTranslations(
  db: Kysely<any>,
  locale: string,
  entries: StoredTranslation[],
): Promise<void> {
  await db.transaction().execute(async (trx) => {
    for (let at = 0; at < entries.length; at += BATCH) {
      const values = entries
        .slice(at, at + BATCH)
        .map(
          (e) => sql`(${locale}, ${e.scope}, ${e.key}, ${e.text}, ${e.plural}, ${e.source})`,
        );
      await sql`
        INSERT INTO sys_translation (locale, scope, i18n_key, text, plural, source)
        VALUES ${sql.join(values)}
        ON CONFLICT (locale, scope, i18n_key) DO UPDATE
           SET text = EXCLUDED.text, plural = EXCLUDED.plural,
               source = EXCLUDED.source, updated_at = now()`.execute(trx);
    }
  });
}

export async function clearStoredTranslations(db: Kysely<any>, locale: string): Promise<void> {
  await sql`
    UPDATE sys_translation SET text = NULL, plural = NULL, source = NULL, updated_at = now()
     WHERE locale = ${locale} AND text IS NOT NULL`.execute(db);
}

/** One language's folder as rows. A file that is not there holds nothing. */
async function delivered(folder: string): Promise<StoredTranslation[]> {
  const read = async <T>(name: string, parse: (text: string) => T, empty: T): Promise<T> => {
    const file = path.join(folder, `${name}.json`);
    const text = await fs.readFile(file, 'utf-8').catch(() => null);
    if (text === null) return empty;
    try {
      return parse(text);
    } catch (error) {
      console.warn(`✗ ${file} was not loaded: ${(error as Error).message}`);
      return empty;
    }
  };
  const sources = await read('source', parseMessages, {});
  const out: StoredTranslation[] = [];
  for (const scope of SCOPES) {
    const entries: LabelCatalogue =
      scope === 'dictionary'
        ? await read(scope, parseCatalogue, {})
        : Object.fromEntries(
            Object.entries(await read(scope, parseMessages, {})).map(([key, name]) => [
              key,
              { name },
            ]),
          );
    for (const [key, entry] of Object.entries(entries)) {
      out.push({
        scope,
        key,
        text: entry.name,
        plural: entry.plural ?? null,
        source: sources[`${scope}:${key}`] ?? null,
      });
    }
  }
  return out;
}

/**
 * Load `i18n/<language>/` into the tables. A row somebody translated or cleared
 * in the application, which no longer says what was delivered, is left as it is.
 */
export async function importTranslations(
  db: Kysely<any>,
  root: string,
): Promise<{ languages: number; texts: number }> {
  const { rows: removed } = await sql<{ locale: string }>`
    SELECT locale FROM sys_language WHERE removed`.execute(db);
  const skip = new Set([DEFAULT_LOCALE, ...removed.map((row) => row.locale)]);
  const folders = await fs.readdir(root, { withFileTypes: true }).catch(() => []);
  let languages = 0;
  let texts = 0;
  for (const folder of folders) {
    if (!folder.isDirectory() || skip.has(folder.name)) continue;
    const entries = await delivered(path.join(root, folder.name));
    await addStoredLanguage(db, folder.name);
    languages += 1;
    texts += entries.length;
    for (let at = 0; at < entries.length; at += BATCH) {
      const values = entries.slice(at, at + BATCH).map(
        (e) =>
          sql`(${folder.name}, ${e.scope}, ${e.key}, ${e.text}, ${e.plural}, ${e.source}, ${e.text}, ${e.plural})`,
      );
      const untouched = sql`(t.text IS NOT DISTINCT FROM t.delivered AND t.plural IS NOT DISTINCT FROM t.delivered_plural)`;
      await sql`
        INSERT INTO sys_translation AS t
          (locale, scope, i18n_key, text, plural, source, delivered, delivered_plural)
        VALUES ${sql.join(values)}
        ON CONFLICT (locale, scope, i18n_key) DO UPDATE
           SET text = CASE WHEN ${untouched} THEN EXCLUDED.text ELSE t.text END,
               plural = CASE WHEN ${untouched} THEN EXCLUDED.plural ELSE t.plural END,
               source = CASE WHEN ${untouched} THEN EXCLUDED.source ELSE t.source END,
               delivered = EXCLUDED.delivered,
               delivered_plural = EXCLUDED.delivered_plural`.execute(db);
    }
  }
  return { languages, texts };
}

/** A dictionary key that holds help rather than a label. */
const HELP_KEY = /\.(help|description|about)$/;

/**
 * Every help text the dictionary holds, put into each language and stored in
 * `sys_translation`, from the sentences and patterns in `i18n/<language>/help.json`
 * and the labels already stored. A row somebody translated or cleared in the
 * application is left as it is.
 */
export async function syncHelpTranslations(db: Kysely<any>, root: string): Promise<number> {
  const english = buildCatalogue(await readDictionary(db));
  const helps = Object.entries(english).filter(([key]) => HELP_KEY.test(key));
  let written = 0;
  for (const locale of await storedLanguages(db)) {
    if (locale === DEFAULT_LOCALE) continue;
    const file = path.join(root, locale, 'help.json');
    const text = await fs.readFile(file, 'utf-8').catch(() => null);
    if (text === null) continue;
    let memory: Record<string, string>;
    try {
      memory = parseMessages(text);
    } catch (error) {
      console.warn(`✗ ${file} was not loaded: ${(error as Error).message}`);
      continue;
    }
    const labels = new Map<string, string>();
    for (const row of await storedTranslations(db, locale)) {
      const own = english[row.key];
      if (row.scope !== 'dictionary' || !own || !row.text || HELP_KEY.test(row.key)) continue;
      labels.set(own.name.toLowerCase(), row.text);
      if (own.plural && row.plural) labels.set(own.plural.toLowerCase(), row.plural);
    }
    const translate = helpTranslator(locale, memory, (word) => labels.get(word.toLowerCase()));
    const values = [];
    for (const [key, entry] of helps) {
      const translated = translate(entry.name);
      if (!translated) continue;
      values.push(
        sql`(${locale}, 'dictionary', ${key}, ${translated}, NULL, ${entry.name}, ${translated}, NULL)`,
      );
    }
    const untouched = sql`(t.text IS NOT DISTINCT FROM t.delivered AND t.plural IS NOT DISTINCT FROM t.delivered_plural)`;
    for (let at = 0; at < values.length; at += BATCH) {
      await sql`
        INSERT INTO sys_translation AS t
          (locale, scope, i18n_key, text, plural, source, delivered, delivered_plural)
        VALUES ${sql.join(values.slice(at, at + BATCH))}
        ON CONFLICT (locale, scope, i18n_key) DO UPDATE
           SET text = CASE WHEN ${untouched} THEN EXCLUDED.text ELSE t.text END,
               source = CASE WHEN ${untouched} THEN EXCLUDED.source ELSE t.source END,
               delivered = EXCLUDED.delivered`.execute(db);
    }
    written += values.length;
  }
  return written;
}
