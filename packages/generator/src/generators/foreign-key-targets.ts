/**
 * Where each foreign key points, for the generators: `common/language/foreign-keys.ts` read with
 * a parsed model's relationships, and with the tables the entities are stored in.
 */

import { foreignKeyTargets as byEntity } from "../../../../common/language/foreign-keys";
import type { Relationship } from "@appwithai/core/types";

type Lines = Array<
  Pick<Relationship, "sourceEntity" | "targetEntity"> & Partial<Pick<Relationship, "cardinality">>
>;

interface Entity {
  name: string;
  originalName?: string;
  attributes?: Array<{ name: string; columnName?: string; isForeignKey?: boolean }>;
}

/** For each entity, its foreign keys and the entity each points at, all as the model spells them. */
export function entityTargets(
  entities: Entity[],
  relationships: Lines
): Map<string, Map<string, string>> {
  return byEntity(
    entities.map((entity) => ({
      name: entity.originalName || entity.name,
      attributes: (entity.attributes ?? []).map((attribute) => ({
        name: attribute.columnName || attribute.name,
        isForeignKey: attribute.isForeignKey,
      })),
    })),
    relationships.map((line) =>
      line.cardinality === "manyToOne"
        ? { parent: line.targetEntity, child: line.sourceEntity }
        : { parent: line.sourceEntity, child: line.targetEntity }
    )
  );
}

export interface ForeignKeyTarget {
  /** The table the column is on. */
  table: string;
  column: string;
  /** The table it points at. */
  target: string;
}

/**
 * The columns whose name is not their table's, and the table each points at.
 *
 * `patient_id` is `bus_patient`, which every reader works out for itself. The rest are written
 * into the application, its sample data and its tests from here.
 */
export function foreignKeyTargets(
  entities: Array<Entity & { tableName: string }>,
  relationships: Lines
): ForeignKeyTarget[] {
  const targets = entityTargets(entities, relationships);
  const tableOf = new Map(
    entities.map((entity) => [entity.originalName || entity.name, entity.tableName])
  );
  return entities.flatMap((entity) =>
    [...(targets.get(entity.originalName || entity.name) ?? [])].flatMap(([column, name]) => {
      const target = tableOf.get(name);
      if (!target || target === `bus_${column.replace(/_id$/, "")}`) return [];
      return [{ table: entity.tableName, column, target }];
    })
  );
}
