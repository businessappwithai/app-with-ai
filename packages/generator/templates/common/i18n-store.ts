/**
 * The database side of the label file: reading the dictionary as rows, giving
 * rows their keys, and carrying a renamed label over the seed.
 *
 * The seed empties the dictionary and writes the model's names again on every
 * start. `sys_i18n_label` holds, per key, the name the model gave last time
 * (`declared`); where the dictionary said something else, somebody renamed it,
 * and that word is put back.
 */

import { type Kysely, sql } from 'kysely';
import {
  assignKeys,
  type DictionaryRows,
  type RowKind,
} from './i18n-catalogue';

/** Where each kind of row lives. */
const TABLES: Record<RowKind, { table: string; id: string }> = {
  windows: { table: 'sys_window', id: 'sys_window_id' },
  tables: { table: 'sys_table', id: 'sys_table_id' },
  tabs: { table: 'sys_tab', id: 'sys_tab_id' },
  fields: { table: 'sys_field', id: 'sys_field_id' },
  groups: { table: 'sys_field_group', id: 'sys_field_group_id' },
  categories: { table: 'sys_category', id: 'sys_category_id' },
  values: { table: 'sys_ref_list', id: 'sys_ref_list_id' },
};

/** The kinds whose name is a label. A table is shown under its window's or tab's. */
const LABELLED: RowKind[] = ['windows', 'tabs', 'fields', 'groups', 'categories', 'values'];

/**
 * The dictionary as the catalogue reads it. Ordered by what the rows say rather
 * than by id, so two rows wanting one key get the same ones on every seed.
 */
export async function readDictionary(db: Kysely<any>): Promise<DictionaryRows> {
  const read = async <T>(query: ReturnType<typeof sql<T>>): Promise<T[]> =>
    (await query.execute(db)).rows;
  const [windows, tables, tabs, fields, groups, categories, values] = await Promise.all([
    read<any>(sql`
      SELECT sys_window_id AS id, name, i18n_key AS key, is_active AS active, help,
             CASE WHEN COALESCE(description, '') NOT LIKE '/%' THEN description END AS description,
             CASE WHEN entity_type = 'S' AND description LIKE '/%' THEN description END AS route
        FROM sys_window ORDER BY created_at, name, sys_window_id`),
    read<any>(sql`
      SELECT sys_table_id AS id, name, i18n_key AS key, is_active AS active, description,
             table_name AS "tableName", sys_window_id AS "windowId"
        FROM sys_table ORDER BY table_name`),
    read<any>(sql`
      SELECT sys_tab_id AS id, name, i18n_key AS key, is_active AS active, help, description,
             sys_window_id AS "windowId", sys_table_id AS "tableId", COALESCE(tab_level, 0) AS level
        FROM sys_tab ORDER BY tab_level, seq_no, created_at, name, sys_tab_id`),
    read<any>(sql`
      SELECT f.sys_field_id AS id, f.name, f.i18n_key AS key, f.is_active AS active, f.help,
             COALESCE(NULLIF(f.description, ''), c.description) AS description,
             f.sys_tab_id AS "tabId", c.column_name AS "columnName"
        FROM sys_field f JOIN sys_column c ON c.sys_column_id = f.sys_column_id
       ORDER BY f.seq_no, f.created_at, f.name, f.sys_field_id`),
    read<any>(sql`
      SELECT sys_field_group_id AS id, name, i18n_key AS key, is_active AS active, description,
             sys_tab_id AS "tabId"
        FROM sys_field_group ORDER BY seq_no, created_at, name, sys_field_group_id`),
    read<any>(sql`
      SELECT sys_category_id AS id, name, i18n_key AS key, is_active AS active, code
        FROM sys_category ORDER BY code`),
    // From 1000 up are the application's own lists; the ones below are the
    // dictionary's vocabulary, which no business screen shows.
    read<any>(sql`
      SELECT l.sys_ref_list_id AS id, l.name, l.i18n_key AS key, l.is_active AS active,
             r.name AS list, l.value
        FROM sys_ref_list l JOIN sys_reference r ON r.sys_reference_id = l.sys_reference_id
       WHERE l.sys_reference_id >= 1000
       ORDER BY l.sys_reference_id, l.value`),
  ]);
  const { rows: help } = await sql<{ value: string | null }>`
    SELECT config_value AS value FROM sys_system
     WHERE config_key = 'APP_HELP' AND is_active`.execute(db);
  const applicationHelp = help[0]?.value ?? null;
  return { windows, tables, tabs, fields, groups, categories, values, applicationHelp };
}

/** Give every row without a key its key. */
export async function giveKeys(db: Kysely<any>, rows: DictionaryRows): Promise<void> {
  const given = assignKeys(rows);
  for (const kind of Object.keys(TABLES) as RowKind[]) {
    const mine = given.filter((entry) => entry.kind === kind);
    const { table, id } = TABLES[kind];
    for (let at = 0; at < mine.length; at += 500) {
      const pairs = mine.slice(at, at + 500).map((entry) => sql`(${entry.id}, ${entry.key})`);
      await sql`
        UPDATE ${sql.table(table)} AS t SET i18n_key = v.key
          FROM (VALUES ${sql.join(pairs)}) AS v(id, key)
         WHERE t.${sql.ref(id)}::text = v.id`.execute(db);
    }
  }
}

async function setNames(
  db: Kysely<any>,
  rows: DictionaryRows,
  names: Map<string, string>,
): Promise<number> {
  let changed = 0;
  for (const kind of LABELLED) {
    const { table, id } = TABLES[kind];
    for (const row of rows[kind]) {
      const name = row.key ? names.get(row.key) : undefined;
      if (!name || name === row.name) continue;
      await sql`UPDATE ${sql.table(table)} SET name = ${name}, updated_at = now()
                 WHERE ${sql.ref(id)}::text = ${String(row.id)}`.execute(db);
      row.name = name;
      changed += 1;
    }
  }
  return changed;
}

function labelled(rows: DictionaryRows): Array<{ key: string; name: string }> {
  return LABELLED.flatMap((kind) => rows[kind])
    .filter((row) => row.key)
    .map((row) => ({ key: row.key as string, name: row.name }));
}

/** Before the seeds: remember every label that no longer says what the model said. */
export async function rememberRenames(db: Kysely<any>): Promise<void> {
  // A run that stopped half-way left its own answer, taken from the dictionary
  // before it was emptied. Read again now, it would be the model's words.
  const { rows: unfinished } = await sql`SELECT 1 FROM sys_i18n_label WHERE kept IS NOT NULL LIMIT 1`.execute(db);
  if (unfinished.length > 0) return;
  const rows = await readDictionary(db);
  const entries = labelled(rows);
  for (let at = 0; at < entries.length; at += 500) {
    const pairs = entries.slice(at, at + 500).map(({ key, name }) => sql`(${key}, ${name})`);
    await sql`
      UPDATE sys_i18n_label AS l SET kept = v.name
        FROM (VALUES ${sql.join(pairs)}) AS v(key, name)
       WHERE l.i18n_key = v.key AND l.declared <> v.name`.execute(db);
  }
}

/** After the seeds: note what the model says now, and put the renamed labels back. */
export async function restoreRenames(db: Kysely<any>): Promise<number> {
  const rows = await readDictionary(db);
  await giveKeys(db, rows);
  const entries = labelled(rows);
  for (let at = 0; at < entries.length; at += 500) {
    const pairs = entries.slice(at, at + 500).map(({ key, name }) => sql`(${key}, ${name})`);
    await sql`
      INSERT INTO sys_i18n_label (i18n_key, declared) VALUES ${sql.join(pairs)}
      ON CONFLICT (i18n_key) DO UPDATE
         SET declared = EXCLUDED.declared`.execute(db);
  }
  const { rows: kept } = await sql<{ i18n_key: string; kept: string }>`
    SELECT i18n_key, kept FROM sys_i18n_label WHERE kept IS NOT NULL`.execute(db);
  const restored = await setNames(db, rows, new Map(kept.map((row) => [row.i18n_key, row.kept])));
  await sql`UPDATE sys_i18n_label SET kept = NULL WHERE kept IS NOT NULL`.execute(db);
  return restored;
}
