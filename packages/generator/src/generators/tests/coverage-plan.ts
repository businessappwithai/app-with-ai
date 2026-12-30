/**
 * The checklist a generated application's tests are held to: one line for every thing
 * the model declares that a test can prove.
 *
 * The suites report against it (`proved` and `notTested` in `harness/coverage.ts`), and
 * the last suite of a full run fails for a line that is neither proved nor explained.
 * It is worked out from the model rather than from the suites, so an entity, a column
 * or an arrow no suite reaches is a failing test and not a quiet gap.
 *
 * What the model itself rules out (a write to a tab it made read-only) is explained here,
 * with one of the reasons `harness/coverage.ts` lists.
 */

export type CoverageKind =
  | "operation"
  | "column"
  | "constraint"
  | "logic"
  | "rule"
  | "workflow"
  | "hook"
  | "flow"
  | "role"
  | "trigger"
  | "screen"
  | "report";

/** A key of `REASONS` in `templates/tanstack-start-nestjs/tests/harness/coverage.ts.hbs`. */
export type CoverageReason = "lockedTab" | "drawnRule" | "deleteWritesNothing";

export interface CoverageItem {
  /** `<Entity>/<kind>/<what>`: the same text a suite passes to `proved`. */
  id: string;
  entity: string;
  kind: CoverageKind;
  /** Set when the model leaves nothing to test. */
  notTested?: CoverageReason;
}

export interface CoverageField {
  name: string;
  required: boolean;
  unique: boolean;
  isForeignKey: boolean;
  maxLength?: number;
  enumValues?: string[];
  type: string;
  updatable?: boolean;
  hasDefault?: boolean;
  bounds?: { min?: number; max?: number };
  logic?: { display?: string; readonly?: string; mandatory?: string };
}

export interface CoverageEntity {
  name: string;
  tableName: string;
  /** `%%tab <E> readOnly: true | insert: false`. */
  locked: boolean;
  /** Columns a person may write: not the application's own, not the status. */
  fields: CoverageField[];
  computed: string[];
  uniqueTogether: string[][];
}

export interface CoverageModel {
  entities: CoverageEntity[];
  /** Foreign keys the database constrains. */
  foreignKeys: Array<{ childTable: string; column: string; parentTable: string; onDelete: string }>;
  actions: Array<{ rule: string; tableName: string; operation: string; type: string }>;
  graphs: Array<{ rule: string; tableName: string; decides: boolean }>;
  workflows: Array<{ name: string; tableName: string }>;
  hooks: Array<{ tableName: string; type: string; handler: string; status: string }>;
  machines: Array<{
    tableName: string;
    ends: string[];
    edges: Array<{ from: string; to: string; trigger: string }>;
  }>;
  /** `%%rbac` on an operation. */
  access: Array<{ tableName: string; operation: string }>;
  /** `%%rbac` on a move of the status flow. */
  moves: Array<{ tableName: string; from: string; to: string }>;
  triggers: Array<{ key: string; entity: string }>;
  reports: Array<{ name: string; entity: string }>;
}

/** The checklist, in the order the model declares things. */
export function coveragePlan(model: CoverageModel): CoverageItem[] {
  const items = new Map<string, CoverageItem>();
  const byTable = new Map(model.entities.map((entity) => [entity.tableName, entity]));

  const add = (entity: string, kind: CoverageKind, what: string, notTested?: CoverageReason) => {
    const id = `${entity}/${kind}/${what}`;
    if (!items.has(id)) items.set(id, { id, entity, kind, ...(notTested ? { notTested } : {}) });
  };
  /** Something declared on a table: explained at once when nobody may write the table. */
  const on = (table: string, kind: CoverageKind, what: string, notTested?: CoverageReason) => {
    const entity = byTable.get(table);
    if (entity) add(entity.name, kind, what, entity.locked ? "lockedTab" : notTested);
  };

  for (const entity of model.entities) {
    for (const operation of ["create", "read", "update", "delete"]) {
      add(entity.name, "operation", operation);
    }
    // What a person sees: the browser suites prove these.
    for (const screen of ["list", "form", "create", "record", "edit", "delete"]) {
      add(
        entity.name,
        "screen",
        screen,
        entity.locked && screen !== "list" ? "lockedTab" : undefined
      );
    }
    if (entity.locked) continue;
    for (const field of entity.fields) {
      add(entity.name, "column", field.name);
      if (field.updatable === false) add(entity.name, "constraint", `${field.name} fixed`);
      if (field.hasDefault) add(entity.name, "constraint", `${field.name} default`);
      else if (field.required) add(entity.name, "constraint", `${field.name} required`);
      if (field.unique) add(entity.name, "constraint", `${field.name} unique`);
      if (field.enumValues?.length) add(entity.name, "constraint", `${field.name} list`);
      if (isTextWithLimit(field)) add(entity.name, "constraint", `${field.name} length`);
      if (field.bounds?.min !== undefined) add(entity.name, "constraint", `${field.name} min`);
      if (field.bounds?.max !== undefined) add(entity.name, "constraint", `${field.name} max`);
      for (const kind of ["display", "readonly", "mandatory"] as const) {
        if (field.logic?.[kind]) add(entity.name, "logic", `${field.name} ${kind}`);
      }
    }
    for (const column of entity.computed) add(entity.name, "column", `${column} computed`);
    for (const columns of entity.uniqueTogether) {
      add(entity.name, "constraint", `${columns.join("+")} unique`);
    }
  }

  for (const key of model.foreignKeys) {
    const parent = byTable.get(key.parentTable);
    on(key.childTable, "constraint", `${key.column} reference`);
    if (parent && !parent.locked && key.onDelete === "RESTRICT") {
      on(key.childTable, "constraint", `${key.column} holds its parent`);
    }
  }

  const perRule = new Map<string, number>();
  for (const action of model.actions) {
    const key = `${action.tableName}.${action.rule}`;
    const number = (perRule.get(key) ?? 0) + 1;
    perRule.set(key, number);
    const nothing = action.operation === "DELETE" && action.type === "transform";
    on(
      action.tableName,
      "rule",
      `${action.rule} ${number}`,
      nothing ? "deleteWritesNothing" : undefined
    );
  }
  for (const graph of model.graphs) {
    on(graph.tableName, "rule", graph.rule, graph.decides ? undefined : "drawnRule");
  }

  for (const machine of model.machines) {
    for (const edge of machine.edges) on(machine.tableName, "flow", `${edge.from} -> ${edge.to}`);
    for (const end of machine.ends) on(machine.tableName, "flow", `${end} locks the record`);
  }
  for (const workflow of model.workflows) on(workflow.tableName, "workflow", workflow.name);
  for (const hook of model.hooks) on(hook.tableName, "hook", hookName(hook));
  for (const rule of model.access) {
    const entity = byTable.get(rule.tableName);
    if (entity) add(entity.name, "role", rule.operation);
  }
  for (const move of model.moves) on(move.tableName, "role", `${move.from} -> ${move.to}`);
  for (const trigger of model.triggers) add(trigger.entity, "trigger", trigger.key);
  for (const report of model.reports) {
    add(report.entity || "Reports", "report", report.name);
  }
  return [...items.values()];
}

export const hookName = (hook: { type: string; handler: string; status: string }): string =>
  `${hook.type}${hook.status ? `@${hook.status}` : ""} ${hook.handler}`;

const isTextWithLimit = (field: CoverageField): boolean =>
  (field.type === "string" || field.type === "text") &&
  !field.isForeignKey &&
  !field.name.endsWith("_id") &&
  !field.enumValues?.length &&
  typeof field.maxLength === "number" &&
  field.maxLength > 0;
