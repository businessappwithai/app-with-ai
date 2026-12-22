/**
 * Sync Service
 *
 * Integrates with datasource inspection to automatically create and update
 * metadata_entity_header and metadata_entity_field records.
 */

import type { KyselyDB } from "@/lib/db/kysely-db";
import { sql } from "kysely";
import { getDb } from "@/lib/db/config";
import { getConnection } from "@/lib/db/connection-manager";
import { introspectSchema } from "@/lib/sql/schema-introspection";
import type { SchemaInfo, TableInfo } from "@/types/api";
import type { MetadataEntityField } from "@/types/database";

// metadata tables not in main schema
type PlatformDb = KyselyDB;

/**
 * Sync Service
 */
// service class pattern with cohesive static methods
export class SyncService {
  /**
   * Sync a single datasource (create/update entity and field metadata)
   */
  static async syncDataSource(
    dataSourceId: string,
    userId?: string
  ): Promise<{
    entitiesCreated: number;
    entitiesUpdated: number;
    fieldsCreated: number;
    fieldsUpdated: number;
    errors: string[];
  }> {
    const db = getDb();

    const dataSource = await db
      .selectFrom("data_sources")
      .selectAll()
      .where("id", "=", dataSourceId)
      .executeTakeFirst();

    if (!dataSource) {
      throw new Error(`Data source ${dataSourceId} not found`);
    }

    const connection = await getConnection({
      id: dataSourceId,
      name: dataSource.name,
      client_type: dataSource.client_type as "pg" | "mysql" | "sqlite3" | "mssql",
      connection_config: dataSource.connection_config,
      is_active: dataSource.is_active,
      created_at: dataSource.created_at,
      updated_at: dataSource.updated_at,
    });

    if (!connection) {
      throw new Error("Failed to establish connection to datasource");
    }

    const introspectionResult = await introspectSchema(
      connection,
      dataSource.client_type as "pg" | "mysql" | "sqlite3" | "mssql"
    );

    const applied = await db.transaction().execute(async (trx: PlatformDb) => {
      const result = await SyncService.applySchema(
        trx,
        dataSourceId,
        introspectionResult.schema,
        userId
      );

      if (userId) {
        await trx
          .insertInto("audit_log")
          .values({
            id: crypto.randomUUID(),
            user_id: userId,
            action: "create",
            resource_type: "metadata_entity",
            resource_id: dataSourceId,
            details: JSON.stringify({
              operation: "sync_datasource",
              ...result,
              table_count: introspectionResult.schema.tables.length,
              view_count: introspectionResult.schema.views.length,
            }),
            ip_address: null,
            user_agent: null,
            created_at: new Date().toISOString(),
          })
          .execute();
      }
      return result;
    });

    return applied;
  }

  /**
   * Write an introspected schema into `metadata_entity_header` / `metadata_entity_field`: the one
   * writer behind both Sync and Inspect. Tables and views alike; an entity or field that exists is
   * updated in place, one that does not is created hidden and inactive.
   *
   * What the database declares (type, nullability, keys, enum values, uniqueness, default) is
   * refreshed on every run. What a person wrote — an entity's or a field's description, display
   * flag, order, section — is never overwritten: a column comment fills a description only while
   * it is empty.
   */
  static async applySchema(
    trx: PlatformDb,
    dataSourceId: string,
    schema: SchemaInfo,
    userId?: string
  ): Promise<{
    entitiesCreated: number;
    entitiesUpdated: number;
    fieldsCreated: number;
    fieldsUpdated: number;
    errors: string[];
  }> {
    let entitiesCreated = 0;
    let entitiesUpdated = 0;
    let fieldsCreated = 0;
    let fieldsUpdated = 0;
    const errors: string[] = [];

    const entities: Array<{ info: TableInfo; entityType: "table" | "view"; definition?: string }> =
      [
        ...schema.tables.map((info) => ({ info, entityType: "table" as const })),
        ...schema.views.map((v) => ({
          info: { name: v.name, schema: v.schema, columns: v.columns } satisfies TableInfo,
          entityType: "view" as const,
          definition: v.definition,
        })),
      ];

    for (const { info, entityType, definition } of entities) {
      // One savepoint per entity: a failure on one table is reported and the rest still land
      // (Kysely cannot nest `transaction()` on a transaction, so the savepoint is raw SQL).
      try {
        await sql`SAVEPOINT sync_entity`.execute(trx);
        await (async (sp: PlatformDb) => {
          const now = new Date().toISOString();
          const existing = await sp
            .selectFrom("metadata_entity_header")
            .select("id")
            .where("data_source_id", "=", dataSourceId)
            .where("entity_name", "=", info.name)
            .where((eb) =>
              info.schema ? eb("entity_schema", "=", info.schema) : eb("entity_schema", "is", null)
            )
            .executeTakeFirst();

          const schemaMetadata = JSON.stringify({
            tableName: info.name,
            schema: info.schema,
            entityType,
            primaryKey: info.primaryKey,
            foreignKeys: info.foreignKeys || [],
            indexes: info.indexes || [],
            columns: info.columns || [],
            ...(definition ? { definition } : {}),
          });

          if (existing) {
            await sp
              .updateTable("metadata_entity_header")
              .set({
                entity_type: entityType,
                schema_metadata: schemaMetadata,
                last_introspected_at: now,
                updated_at: now,
              })
              .where("id", "=", existing.id)
              .execute();
            const fieldResult = await SyncService.syncFields(sp, existing.id, info);
            entitiesUpdated++;
            fieldsCreated += fieldResult.created;
            fieldsUpdated += fieldResult.updated;
          } else {
            const headerId = crypto.randomUUID();
            await sp
              .insertInto("metadata_entity_header")
              .values({
                id: headerId,
                data_source_id: dataSourceId,
                entity_name: info.name,
                entity_schema: info.schema || null,
                entity_type: entityType,
                schema_metadata: schemaMetadata,
                last_introspected_at: now,
                is_active: false,
                is_hidden: true,
                created_by: userId ?? null,
                updated_at: now,
                created_at: now,
              })
              .execute();
            const fieldResult = await SyncService.syncFields(sp, headerId, info, true);
            entitiesCreated++;
            fieldsCreated += fieldResult.created;
            fieldsUpdated += fieldResult.updated;
          }
        })(trx);
        await sql`RELEASE SAVEPOINT sync_entity`.execute(trx);
      } catch (error) {
        await sql`ROLLBACK TO SAVEPOINT sync_entity`.execute(trx);
        errors.push(`Error syncing entity ${info.name}: ${error}`);
      }
    }

    return { entitiesCreated, entitiesUpdated, fieldsCreated, fieldsUpdated, errors };
  }

  /**
   * Sync fields for an entity
   */
  private static async syncFields(
    trx: PlatformDb,
    entityHeaderId: string,
    tableInfo: TableInfo,
    isNewEntity = false
  ): Promise<{ created: number; updated: number }> {
    let created = 0;
    let updated = 0;

    const existingFieldsMap = new Map<string, MetadataEntityField>();
    if (!isNewEntity) {
      const existingFields = await trx
        .selectFrom("metadata_entity_field")
        .selectAll()
        .where("entity_header_id", "=", entityHeaderId)
        .execute();

      for (const field of existingFields as MetadataEntityField[]) {
        existingFieldsMap.set(field.field_name, field);
      }
    }

    for (const column of tableInfo.columns || []) {
      const now = new Date().toISOString();
      const existingField = existingFieldsMap.get(column.name);

      const fkInfo = tableInfo.foreignKeys?.find((fk) => fk.column === column.name);

      const fieldData = {
        entity_header_id: entityHeaderId,
        field_name: column.name,
        data_type: column.type || "unknown",
        is_nullable: column.nullable ?? true,
        is_primary_key:
          (tableInfo.primaryKey?.includes(column.name) ?? false) || !!column.isPrimaryKey,
        is_foreign_key: !!fkInfo,
        foreign_key_table: fkInfo?.referencedTable ?? null,
        foreign_key_column: fkInfo?.referencedColumn ?? null,
        default_value:
          column.defaultValue !== undefined && column.defaultValue !== null
            ? String(column.defaultValue)
            : null,
        enum_values:
          column.enumValues && column.enumValues.length > 0
            ? JSON.stringify(column.enumValues)
            : null,
        is_unique: column.isUnique ?? false,
      };

      if (existingField) {
        // A comment in the database describes a column until a person writes their own words.
        const description = existingField.description?.trim()
          ? existingField.description
          : (column.comment ?? existingField.description ?? null);
        await trx
          .updateTable("metadata_entity_field")
          .set({ ...fieldData, description, updated_at: now })
          .where("id", "=", existingField.id)
          .execute();
        updated++;
      } else {
        await trx
          .insertInto("metadata_entity_field")
          .values({
            id: crypto.randomUUID(),
            ...fieldData,
            description: column.comment ?? null,
            is_display_field: false,
            is_searchable: true,
            display_order: null,
            relationship_ui_type: null,
            created_at: now,
            updated_at: now,
          })
          .execute();
        created++;
      }
    }

    return { created, updated };
  }

  static async getStaleDataSources(
    staleThresholdHours = 24
  ): Promise<Array<{ id: string; name: string; last_synced?: string }>> {
    const db = getDb();
    const dataSources = await db
      .selectFrom("data_sources")
      .select(["id", "name"])
      .where("is_active", "=", true)
      .execute();

    const staleSources: Array<{ id: string; name: string; last_synced?: string }> = [];

    for (const ds of dataSources as Array<{ id: string; name: string }>) {
      const entities = await db
        .selectFrom("metadata_entity_header")
        .select("last_introspected_at")
        .where("data_source_id", "=", ds.id)
        .orderBy("last_introspected_at", "desc")
        .limit(1)
        .execute();

      if (entities.length === 0) {
        staleSources.push({ id: ds.id, name: ds.name, last_synced: undefined });
      } else {
        const lastSynced = new Date(entities[0]?.last_introspected_at ?? 0);
        const staleDate = new Date();
        staleDate.setHours(staleDate.getHours() - staleThresholdHours);

        if (lastSynced < staleDate) {
          staleSources.push({ id: ds.id, name: ds.name, last_synced: lastSynced.toISOString() });
        }
      }
    }

    return staleSources;
  }

  static async syncStaleDataSources(
    staleThresholdHours = 24,
    userId?: string
  ): Promise<{
    processed: number;
    succeeded: number;
    failed: number;
    details: Array<{
      dataSourceId: string;
      dataSourceName: string;
      success: boolean;
      error?: string;
    }>;
  }> {
    const staleSources = await SyncService.getStaleDataSources(staleThresholdHours);
    const details: Array<{
      dataSourceId: string;
      dataSourceName: string;
      success: boolean;
      error?: string;
    }> = [];
    let succeeded = 0;
    let failed = 0;

    for (const ds of staleSources) {
      try {
        await SyncService.syncDataSource(ds.id, userId);
        details.push({ dataSourceId: ds.id, dataSourceName: ds.name, success: true });
        succeeded++;
      } catch (error) {
        details.push({
          dataSourceId: ds.id,
          dataSourceName: ds.name,
          success: false,
          error: String(error),
        });
        failed++;
      }
    }

    return { processed: staleSources.length, succeeded, failed, details };
  }
}
