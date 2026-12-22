/**
 * Write what a generated application's model says about its tables into the entity dictionary.
 *
 * The ingest (`SyncService`) learns a database's shape: tables, columns, types, keys, enum types,
 * comments. A model says more — what an entity is for, what a column means, which columns name a
 * record, what a lifecycle column may hold, how the form orders its fields. The reporting pack
 * carries that as `dictionary`; this applies it on top of what the ingest wrote, so an agent that
 * reads an entity is told what the application's own screens say.
 *
 * Re-running is safe and never overwrites a person. Text is filled only while it is empty; a
 * display column is flagged only when none is; order and section are set only when unset. The one
 * thing refreshed on every run is what the seed itself wrote to `schema_field_instructions`
 * (marked `updated_by = 'reporting-pack'`), so a regenerated model's changed `%%enum` arrives —
 * until an administrator edits that row, after which it is theirs. `llm_instructions` is never
 * read or written here.
 */

import type { KyselyDB } from "@/lib/db/kysely-db";

type PlatformDb = KyselyDB;

/** The marker a seeded instruction row carries, so a person's later edit can be told apart. */
export const SEED_MARKER = "reporting-pack";

/** Mirrors `DictionaryColumnSpec` / `DictionaryTableSpec` in the generator's `reporting/pack.ts`. */
export interface PackDictionaryColumn {
  name: string;
  description?: string;
  enumValues?: string[];
  isDisplay: boolean;
  order: number;
  section?: string;
}

export interface PackDictionaryTable {
  table: string;
  description?: string;
  columns: PackDictionaryColumn[];
}

export interface DictionarySeedResult {
  /** Pack tables found in the ingested schema and made visible. */
  entities: number;
  fieldsUpdated: number;
  instructionsWritten: number;
  /** Pack tables the ingest did not find: the application's schema is not there yet, or differs. */
  missing: string[];
}

/** The existing text when a person (or an earlier run) left some; otherwise the seeded text. */
export function fillIfEmpty(
  existing: string | null | undefined,
  seeded: string | undefined
): string | null {
  if (existing?.trim()) return existing;
  return seeded?.trim() ? seeded : (existing ?? null);
}

/** Whether a row's last writer was this seed, so the seed may refresh it. */
export function isSeedOwned(updatedBy: string | null | undefined): boolean {
  return updatedBy == null || updatedBy === SEED_MARKER;
}

export async function applyPackDictionary(
  db: PlatformDb,
  dataSourceId: string,
  tables: readonly PackDictionaryTable[]
): Promise<DictionarySeedResult> {
  const result: DictionarySeedResult = {
    entities: 0,
    fieldsUpdated: 0,
    instructionsWritten: 0,
    missing: [],
  };
  const stamp = new Date().toISOString();

  await db.transaction().execute(async (trx: PlatformDb) => {
    for (const spec of tables) {
      const header = await trx
        .selectFrom("metadata_entity_header")
        .selectAll()
        .where("data_source_id", "=", dataSourceId)
        .where("entity_name", "=", spec.table)
        .executeTakeFirst();
      if (!header) {
        result.missing.push(spec.table);
        continue;
      }

      await trx
        .updateTable("metadata_entity_header")
        .set({
          is_active: true,
          is_hidden: false,
          description: fillIfEmpty(header.description, spec.description),
          updated_at: stamp,
        })
        .where("id", "=", header.id)
        .execute();
      result.entities++;

      const fields = await trx
        .selectFrom("metadata_entity_field")
        .selectAll()
        .where("entity_header_id", "=", header.id)
        .execute();
      const byName = new Map(fields.map((f) => [f.field_name, f]));
      const hasDisplay = fields.some((f) => f.is_display_field === true);

      for (const column of spec.columns) {
        const field = byName.get(column.name);
        if (!field) continue;

        await trx
          .updateTable("metadata_entity_field")
          .set({
            description: fillIfEmpty(field.description, column.description),
            is_display_field: field.is_display_field === true || (!hasDisplay && column.isDisplay),
            display_order: field.display_order ?? column.order,
            section_name: field.section_name ?? column.section ?? null,
            updated_at: stamp,
          })
          .where("id", "=", field.id)
          .execute();
        result.fieldsUpdated++;

        const constraints =
          column.enumValues && column.enumValues.length > 0
            ? JSON.stringify(column.enumValues)
            : null;
        if (!column.description && !constraints) continue;

        const instruction = await trx
          .selectFrom("schema_field_instructions")
          .select(["id", "updated_by"])
          .where("data_source_id", "=", dataSourceId)
          .where("table_name", "=", spec.table)
          .where("field_name", "=", column.name)
          .executeTakeFirst();

        if (!instruction) {
          await trx
            .insertInto("schema_field_instructions")
            .values({
              id: crypto.randomUUID(),
              data_source_id: dataSourceId,
              table_name: spec.table,
              field_name: column.name,
              field_type: field.data_type,
              is_nullable: field.is_nullable !== false,
              is_primary_key: field.is_primary_key === true,
              is_foreign_key: field.is_foreign_key === true,
              foreign_key_table: field.foreign_key_table ?? null,
              foreign_key_field: field.foreign_key_column ?? null,
              description: column.description ?? null,
              constraints,
              created_at: stamp,
              updated_at: stamp,
              created_by: SEED_MARKER,
              updated_by: SEED_MARKER,
            })
            .execute();
          result.instructionsWritten++;
        } else if (isSeedOwned(instruction.updated_by)) {
          await trx
            .updateTable("schema_field_instructions")
            .set({
              description: column.description ?? null,
              constraints,
              updated_at: stamp,
              updated_by: SEED_MARKER,
            })
            .where("id", "=", instruction.id)
            .execute();
          result.instructionsWritten++;
        }
      }
    }
  });

  return result;
}
