/**
 * `record.*`: read the records of an entity the ingest learned.
 *
 * Not written by hand per entity. Every `tools/list` derives them from what the caller can reach
 * right now — active, shown entities in data sources they can use, where their data-source roles
 * grant `select` — so an entity ingested, hidden or taken away from a role changes the list at
 * the next call, with no deployment and no stale tool. Two capabilities per entity:
 *
 *   record.<entity><id>.list   one page, optionally filtered by a text search
 *   record.<entity><id>.get    one record by primary key (entities with a single-column key)
 *
 * The name carries the first eight hex digits of the entity's id so two entities that share a
 * name in different data sources never share a tool, and a rename does not turn one entity's
 * tool into another's. It is resolved by matching the caller's own list, never by parsing.
 *
 * Three more per table, `.create`, `.update` and `.delete`, only where a write is possible right
 * now: the data source has `agent_writes` on and is not a generated application's database (whose
 * own API is the only way in), and the caller holds an insert, update or delete grant on the
 * table. Every one asks for confirmation, and none exists for a view.
 */

import { z } from "zod/v4";
import type { SessionUser } from "@/lib/auth/session";
import * as records from "@/lib/services/records";
import { RECORD_READ } from "@/lib/services/records";
import * as recordWrites from "@/lib/services/record-writes";
import { usableDataSourceIds } from "../caller-enums";
import { buildEntitySchema, type EntityDictionary, loadEntityDictionary } from "../entity-schema";
import { buildWriteSchema } from "../entity-write-schema";
import { defineCapability, type AnyCapability } from "../types";
import { MAX_AGENT_PAGE_SIZE, pageInput, rowId, serviceCall } from "./common";
import { isPermitted } from "../permitted";

export const RECORD_PREFIX = "record.";

const RECORD_PERMISSION = { resource: RECORD_READ.resource, actions: [RECORD_READ.action] } as const;

/** `bus_opportunity` → `busOpportunity`; always starts with a letter. */
export function entitySlug(name: string): string {
  const words = name.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const camel = words
    .map((word, index) =>
      index === 0 ? word.charAt(0).toLowerCase() + word.slice(1) : word.charAt(0).toUpperCase() + word.slice(1)
    )
    .join("");
  return /^[a-z]/.test(camel) ? camel : `e${camel}`;
}

/** The capability name stem for one entity: `record.busOpportunity3fa9c21d`. */
export function recordStem(entity: Pick<records.OfferedEntity, "id" | "name">): string {
  const suffix = entity.id.replace(/[^a-f0-9]/gi, "").toLowerCase().slice(0, 8);
  return `${RECORD_PREFIX}${entitySlug(entity.name)}${suffix}`;
}

function where(entity: records.OfferedEntity): string {
  return `${entity.name}${entity.schema ? ` (schema ${entity.schema})` : ""} in data source "${entity.dataSourceName}"`;
}

function capabilitiesOf(entity: records.OfferedEntity): AnyCapability[] {
  const stem = recordStem(entity);
  const outputSchema = async () => {
    const dictionary = await loadEntityDictionary(entity.id);
    if (!dictionary) return {};
    return buildEntitySchema(dictionary);
  };
  const common = {
    permission: RECORD_PERMISSION,
    effect: "read" as const,
    confirm: false,
    longRunning: false,
    outputSchema,
  };

  const list = defineCapability({
    ...common,
    name: `${stem}.list`,
    title: `List ${entity.name}`,
    description: `List the records of ${where(entity)}, one page at a time. Only the columns you may read are returned. \`search\` matches the text columns; \`sort\` names a column.`,
    input: z.strictObject({
      ...pageInput.shape,
      search: z.string().max(200).optional().describe("Text to look for in the text columns."),
      sort: z.string().max(255).optional().describe("A column to sort by; the primary key when absent."),
      order: z.enum(["asc", "desc"]).default("asc"),
    }),
    handler: (input, context) =>
      records.listRecords(serviceCall(context, `${stem}.list`), entity.id, {
        page: input.page,
        pageSize: Math.min(input.pageSize, MAX_AGENT_PAGE_SIZE),
        ...(input.search !== undefined && { search: input.search }),
        ...(input.sort !== undefined && { sort: input.sort }),
        order: input.order,
      }),
  });

  if (entity.type === "view") return [list];

  const get = defineCapability({
    ...common,
    name: `${stem}.get`,
    title: `Read one ${entity.name}`,
    description: `Read one record of ${where(entity)} by its primary key. Only the columns you may read are returned.`,
    input: z.strictObject({ id: rowId(entity.name) }),
    handler: (input, context) =>
      records.getRecord(serviceCall(context, `${stem}.get`), entity.id, input.id),
  });
  return [list, get];
}

function writeCapabilitiesOf(
  entity: records.OfferedEntity,
  operations: readonly recordWrites.WriteOperation[],
  dictionary: EntityDictionary
): AnyCapability[] {
  const stem = recordStem(entity);
  const common = {
    permission: RECORD_PERMISSION,
    confirm: true,
    longRunning: false,
    outputSchema: async () => buildEntitySchema(dictionary),
  };
  const found: AnyCapability[] = [];

  if (operations.includes("insert")) {
    found.push(
      defineCapability({
        ...common,
        name: `${stem}.create`,
        title: `Add a ${entity.name}`,
        description: `Add one record to ${where(entity)}. \`values\` carries the columns to set; columns the database fills itself are not accepted. It is checked against the table's dictionary and the caller is asked to confirm before it is written.`,
        effect: "write",
        input: z.strictObject({ values: buildWriteSchema(dictionary, "create") }),
        handler: (input, context) =>
          recordWrites.createRecord(serviceCall(context, `${stem}.create`), entity.id, input.values),
      })
    );
  }
  if (operations.includes("update")) {
    found.push(
      defineCapability({
        ...common,
        name: `${stem}.update`,
        title: `Change a ${entity.name}`,
        description: `Change columns of one record of ${where(entity)}, found by its primary key. Only the columns named in \`values\` change. The caller is asked to confirm before it is written.`,
        effect: "write",
        input: z.strictObject({
          id: rowId(entity.name),
          values: buildWriteSchema(dictionary, "update"),
        }),
        handler: (input, context) =>
          recordWrites.updateRecord(
            serviceCall(context, `${stem}.update`),
            entity.id,
            input.id,
            input.values
          ),
      })
    );
  }
  if (operations.includes("delete")) {
    found.push(
      defineCapability({
        ...common,
        name: `${stem}.delete`,
        title: `Delete a ${entity.name}`,
        description: `Delete one record of ${where(entity)}, found by its primary key. It cannot be undone. The caller is asked to confirm first.`,
        effect: "destructive",
        input: z.strictObject({ id: rowId(entity.name) }),
        handler: (input, context) =>
          recordWrites.deleteRecord(serviceCall(context, `${stem}.delete`), entity.id, input.id),
      })
    );
  }
  return found;
}

/** The `record.*` capabilities this caller is offered right now, entity by entity. */
export async function recordCapabilitiesFor(actor: SessionUser): Promise<AnyCapability[]> {
  if (!isPermitted({ permission: RECORD_PERMISSION }, actor)) return [];

  const dataSourceIds = await usableDataSourceIds(actor);
  const offered = await records.offeredEntities(actor, dataSourceIds);
  const capabilities = offered.flatMap(capabilitiesOf);

  for (const { entity, operations } of await recordWrites.writableEntities(actor, dataSourceIds)) {
    const dictionary = await loadEntityDictionary(entity.id);
    if (dictionary) capabilities.push(...writeCapabilitiesOf(entity, operations, dictionary));
  }
  return capabilities;
}
