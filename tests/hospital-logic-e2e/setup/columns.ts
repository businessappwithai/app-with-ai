/**
 * Which columns a scenario may write, and which tables each part of the suite owns.
 *
 * Two decisions here are what make it safe to run every file at once.
 *
 * **Markers.** A rule's condition and a workflow's `%%guard` are both keyed on
 * a marker value in one text column of the record. A record without that exact
 * marker is invisible to the rule or workflow, so a hundred of them can be live
 * on one table while other tests write to it, and the seeded data never trips
 * one. The marker column is a free text column — not unique, not an enum, not a
 * foreign key, not a code or number, not a column the model's own rules read or
 * transform. A second such column is where an effect lands (a transform, an
 * UpdateEntity), so a scenario can see that it happened.
 *
 * **Tables.** A status flow replaces a table's whole lifecycle for every record
 * of it, so a table cannot have its flow redrawn while another test presses a
 * workflow bound to one of its states. The 51 status machines are split once,
 * deterministically: some host the state-bound workflows and press-time rules,
 * two host the edge cases that deliberately break flows, and the rest — at
 * least 34, three flows each — belong to the status-flow shards alone.
 */

import {
  entities,
  generated,
  stateMachines,
  type EntityMeta,
  type FieldMeta,
  type StateMachine,
} from "./app";

const transformed = new Set(generated.transforms.map((t) => `${t.tableName}.${t.column}`));

/** Free text columns, optional ones first, in field order. */
export function textColumns(entity: EntityMeta): FieldMeta[] {
  const refused = generated.columnsNamedByRefusals(entity.tableName);
  const fit = entity.fields.filter(
    (f) =>
      (f.type === "string" || f.type === "text") &&
      !f.unique &&
      !f.isForeignKey &&
      !(f.enumValues && f.enumValues.length > 0) &&
      !/_id$|code|number|^status$|^state$|^stage$/.test(f.name) &&
      // Formats the API validates: a marker is not an email address or a phone number.
      !/email|phone|url|website|^ip_|_ip$|ip_address|ifsc|time$/.test(f.name) &&
      (f.maxLength === undefined || f.maxLength >= 48) &&
      !refused.has(f.name) &&
      !transformed.has(`${entity.tableName}.${f.name}`)
  );
  return [...fit.filter((f) => !f.required), ...fit.filter((f) => f.required)];
}

export interface HostColumns {
  /** The column a scenario's marker goes in. */
  marker: string;
  /** The column a scenario's effect is written to. */
  effect: string;
}

/** The marker and effect columns of an entity, or null when it has fewer than two. */
export function hostColumns(entity: EntityMeta): HostColumns | null {
  const [marker, effect] = textColumns(entity);
  return marker && effect ? { marker: marker.name, effect: effect.name } : null;
}

/** As `hostColumns`, for a table that is known to host scenarios. */
export function columnsOf(table: string): HostColumns {
  const found = hostColumns(entityOf(table));
  if (!found) throw new Error(`${table} has no marker and effect columns`);
  return found;
}

export function entityOf(table: string): EntityMeta {
  const found = entities.find((e) => e.tableName === table);
  if (!found) throw new Error(`The hospital model has no table ${table}`);
  return found;
}

export function machineOf(table: string): StateMachine {
  const found = stateMachines.find((m) => m.tableName === table);
  if (!found) throw new Error(`${table} has no status machine in the hospital model`);
  return found;
}

/** A machine's states in walking order: the initial state, then along its edges. */
export function statesOf(machine: StateMachine): string[] {
  const order = [machine.initial];
  for (let guard = 0; guard < 64; guard++) {
    const last = order[order.length - 1];
    const next = machine.edges.find((e) => e.from === last && !order.includes(e.to));
    if (!next) break;
    order.push(next.to);
  }
  for (const e of machine.edges) {
    if (!order.includes(e.from)) order.push(e.from);
    if (!order.includes(e.to)) order.push(e.to);
  }
  return order;
}

const byName = <T extends { tableName: string }>(a: T, b: T) =>
  a.tableName.localeCompare(b.tableName);
const machines = [...stateMachines].sort(byName);
const machineTables = new Set(machines.map((m) => m.tableName));
const canHost = (table: string) => hostColumns(entityOf(table)) !== null;

/** How many status-machine tables host state-bound workflows and press-time rules. */
export const PRESS_TABLE_COUNT = 15;

/**
 * Machine tables whose buttons the workflow and rule suites press. Their flows are never redrawn.
 */
export const PRESS_TABLES: string[] = machines
  .map((m) => m.tableName)
  .filter(canHost)
  .slice(0, PRESS_TABLE_COUNT);

/** Machine tables the status-flow edge cases own: flows that are refused, half-drawn, in use. */
export const EDGE_FLOW_TABLES: string[] = machines
  .map((m) => m.tableName)
  .filter((t) => !PRESS_TABLES.includes(t) && statesOf(machineOf(t)).length >= 4)
  .slice(0, 2);

/** Machine tables that belong to the status-flow shards alone. */
export const FLOW_TABLES: string[] = machines
  .map((m) => m.tableName)
  .filter((t) => !PRESS_TABLES.includes(t) && !EDGE_FLOW_TABLES.includes(t));

/**
 * Tables that host create/update/delete rules and workflows: every entity with a
 * marker and an effect column, except a machine whose flow a shard redraws.
 */
export const CRUD_HOSTS: string[] = [...entities]
  .sort(byName)
  .map((e) => e.tableName)
  .filter((t) => canHost(t) && (!machineTables.has(t) || PRESS_TABLES.includes(t)));

/**
 * A table the model gave no status machine, which nothing else in the suite
 * writes to: `edge-status-flows` draws a flow on it (the table then runs on
 * doc_status) and removes it again. A line item is avoided, so a record needs
 * few parents.
 */
export const DOC_STATUS_FLOW_TABLE: string = (() => {
  const free = [...entities]
    .sort(byName)
    .map((e) => e.tableName)
    .filter((t) => !machineTables.has(t) && !CRUD_HOSTS.includes(t) && !t.endsWith("_line"));
  if (!free[0]) {
    throw new Error("no table without a status machine is free for the flow edge cases");
  }
  return free[0];
})();

/**
 * Values a new record is given so the model's own rules leave its status alone.
 *
 * The hospital model's `escalateEmergency` transform writes `status: TRIAGED` on an
 * ENCOUNTER whose `triage_priority` is EMERGENCY — after the create commits, so a
 * suite that read the record as ARRIVED then pressed a move from a state it had
 * already left. A record this suite makes gets a non-emergency priority unless the
 * caller says otherwise.
 */
export const QUIET_VALUES: Record<string, Record<string, unknown>> = (() => {
  const priority = entityOf("bus_encounter").fields.find((f) => f.name === "triage_priority");
  const calm = priority?.enumValues?.find((v) => v !== "EMERGENCY");
  if (!calm) throw new Error("bus_encounter.triage_priority has no non-EMERGENCY value");
  return { bus_encounter: { triage_priority: calm } };
})();

export const quiet = (table: string, overrides: Record<string, unknown>) => ({
  ...QUIET_VALUES[table],
  ...overrides,
});
