/**
 * The generated application's manual, as one HTML page.
 *
 * A generated application explains itself in fragments: a column's help text
 * sits under its control, a rule's decision table is behind an admin screen, a
 * state machine is a diagram nobody navigates to, and the relationship between
 * three entities exists only in the model file. Someone handed the running
 * application has no way to read the *whole* of what it does — which is the one
 * question a person who did not write the model always asks first.
 *
 * So the last thing generation does is write the model back out as prose. Every
 * entity, every field with its type and its help text, the workflow each entity
 * moves through, the rules that fire on it, and who is allowed to see it.
 *
 * ## Why one self-contained file
 *
 * No stylesheet, no script file, no font, no image. The manual is served by three
 * different things — a Service Worker in the browser stack, a static directory
 * in the NestJS stack, and a file:// double-click out of the downloaded zip —
 * and the only form that survives all three is a single file with its CSS
 * inline. It is also the form that still opens in five years, which is the
 * point of a manual.
 *
 * ## Why it is generated rather than written
 *
 * A manual maintained by hand describes the application it described when
 * somebody last edited it. This one is derived from the same `ParsedModel` the
 * schema, the dictionary and the guards are derived from, so it cannot describe
 * an entity that does not exist or miss one that does. The cost is that its
 * prose is only as good as the model's `%%entity help:` and `%%field help:`
 * text — which is the argument for writing them, and is why the manual says so
 * where they are missing rather than quietly rendering a blank cell.
 *
 * ## One page, wherever it comes from
 *
 * The browser stack writes it into the file map; the NestJS stack writes it into
 * the front end's static directory, which is what puts it in the downloadable
 * zip. Both call this function. The running application makes the same page from its
 * own dictionary. `page.ts` is what the page says and looks like, for all of them.
 */

import type { Entity, EntityAttribute, Relationship } from "@appwithai/core/types";
import { formatDisplayName, identifierColumnNames } from "@appwithai/core/types";
import { moveLabel } from "../../../../common/language/state-field";
import { DictionaryGenerator } from "../generators/dictionary.generator";
import { entityTargets } from "../generators/foreign-key-targets";
import { GRID_NOISE, referenceIdFor, tableNameFor } from "../generators/wasm/model-bundle";
import type { ParsedModel } from "../pipeline/generate-application";
import { deriveAccess } from "../rbac/roles";
import { sagaStart } from "../workflows/steps";
import {
  CONTROL_NAMES,
  formulaInWords,
  logicInWords,
  type ManualEntity,
  type ManualField,
  type ManualLink,
  refusalsIn,
  renderManualPage,
  rollupInWords,
} from "./page";

export interface ManualOptions {
  name: string;
  version: string;
  description: string;
  /** Where the reader signs in, printed with the seeded accounts. */
  adminEmail?: string;
  adminPassword?: string;
  /** Which stack produced this application — the manual says so. */
  stack?: "browser" | "nestjs";
  /** Where the application serves its PDF (`page.ts`). */
  pdf?: string;
  /** The module that makes its PDF in a browser, where a page can load one (`page.ts`). */
  pdfModule?: string;
  /** Generation timestamp; supplied so two callers can agree on it. */
  generatedAt?: string;
}

/** `SupportCase` -> `support-case`, for an anchor a reader can read in the URL. */
function slug(value: string): string {
  return String(value)
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/**
 * `support_case` / `SupportCase` -> `Support Case`, from core.
 *
 * This was a third implementation and it lowered acronyms, so the manual told
 * a reader a column "points at Kyc Record" about an entity its own dictionary
 * called KYC Record.
 */
export const title = (value: string): string => formatDisplayName(String(value));

/* ------------------------------------------------------- what a field *is* */

/**
 * What the reader will actually see in the form, in words.
 *
 * The reference type is the thing that decides the control, so it is what the
 * manual reports — not the SQL type. A reader looking at "Lookup" learns that
 * the field is a dropdown of other records; "Text" tells them it is a box they
 * type into. `string` tells them neither.
 */
export function controlFor(attribute: EntityAttribute, referenceId: number): string {
  if (attribute.computedKind) return "Computed (read only)";
  if (attribute.enumValues?.length) return "Choice";
  return CONTROL_NAMES[referenceId] ?? "Text";
}

/**
 * What a computed field is, in a sentence: where its value comes from and that
 * nothing stores it. Shared by the manual and the assistant's skills, so the
 * two describe the field the same way.
 */
export function computedSentence(
  attribute: EntityAttribute,
  label: (column: string) => string = title
): string | null {
  if (attribute.computedKind === "rollup" && attribute.rollup) {
    const { fn, childEntity, childColumn, where } = attribute.rollup;
    return rollupInWords(fn, title(childEntity), childColumn && title(childColumn), where);
  }
  if (attribute.computedKind === "calculated" && attribute.computedExpression) {
    return formulaInWords(attribute.computedExpression, label);
  }
  return null;
}

/* ------------------------------------------------------------- one record type */

const LOGIC_WORDS = [
  ["displayLogic", "Shown only when"],
  ["readOnlyLogic", "Read only when"],
  ["mandatoryLogic", "Required when"],
] as const;

/** What this model calls things, and where on the page each record type is. */
interface Names {
  link: (entity: string) => ManualLink;
  label: (column: string) => string;
}

/** One field as the reader meets it: its label, what it takes and what it is for. */
function fieldOf(
  model: ParsedModel,
  entity: Entity,
  attribute: EntityAttribute,
  targets: Map<string, string>,
  names: Names
): ManualField {
  const isPrimary = attribute.name === (entity.primaryKey || "id");
  const labels =
    model.enums.find((list) => list.referenceId === attribute.enumReferenceId)?.labels ?? {};
  const marks: string[] = [];
  if (attribute.required && !isPrimary) marks.push("Required");
  if (attribute.unique) marks.push("Unique");
  if (attribute.maxLength) marks.push(`Up to ${attribute.maxLength} characters`);
  const target = attribute.isForeignKey ? targets.get(attribute.name) : undefined;
  const computed = computedSentence(attribute, names.label);
  return {
    label: names.label(attribute.name),
    control: controlFor(attribute, referenceIdFor(attribute, isPrimary)),
    marks,
    help: attribute.description,
    choices: attribute.enumValues?.map((value) => labels[value] ?? title(value)),
    chosenFrom: target ? names.link(target) : undefined,
    notes: [
      ...(computed ? [computed] : []),
      ...LOGIC_WORDS.flatMap(([key, words]) =>
        attribute[key] ? [`${words} ${logicInWords(attribute[key], names.label)}.`] : []
      ),
    ],
  };
}

/** The form, under the headings and in the order the screen draws them. */
function formOf(
  model: ParsedModel,
  entity: Entity,
  layout: ManualLayout | undefined,
  targets: Map<string, string>,
  names: Names
): ManualEntity["sections"] {
  if (!layout) return [];
  const attributes = new Map(entity.attributes.map((attribute) => [attribute.name, attribute]));
  const sections = new Map(
    layout.sections.map((section) => [
      section.name,
      { name: section.name, help: section.help, fields: [] as ManualField[] },
    ])
  );
  for (const field of layout.fields) {
    const attribute = attributes.get(field.column);
    if (!attribute || !field.onForm || GRID_NOISE.has(field.column)) continue;
    const name = field.section ?? "Fields";
    const section = sections.get(name) ?? { name, help: undefined, fields: [] };
    section.fields.push(fieldOf(model, entity, attribute, targets, names));
    sections.set(name, section);
  }
  return [...sections.values()];
}

/**
 * How a relationship reads from the side of the record being described.
 *
 * The model states a cardinality operator; a reader wants a sentence.
 */
function relationPhrase(relationship: Relationship, entityName: string): string {
  const outgoing = relationship.sourceEntity === entityName;
  switch (relationship.cardinality) {
    case "oneToMany":
      return outgoing ? "Each {name} has many" : "Each {name} belongs to one";
    case "manyToOne":
      return outgoing ? "Each {name} belongs to one" : "Each {name} has many";
    case "manyToMany":
      return "Each {name} is linked to many";
    default:
      return "Each {name} has one";
  }
}

function relatedTo(model: ParsedModel, entity: Entity, names: Names): ManualEntity["related"] {
  return model.relationships
    .filter((one) => one.sourceEntity === entity.name || one.targetEntity === entity.name)
    .map((one) => ({
      words: relationPhrase(one, entity.name),
      link: names.link(one.sourceEntity === entity.name ? one.targetEntity : one.sourceEntity),
    }));
}

/** A status as the application shows it, which is also what the button into it is called. */
const stateName = (state: string): string => moveLabel(undefined, state);

function lifecycleOf(model: ParsedModel, entity: Entity): ManualEntity["lifecycle"] {
  const workflow = model.workflows.find((one) => one.entity === entity.name);
  if (!workflow) return undefined;
  const pressedBy = (from: string, to: string, event?: string) => {
    const roles = model.rbac.transitions
      .filter(
        (grant) =>
          grant.entity === entity.name &&
          (grant.transition === event || grant.transition === `${from}->${to}`)
      )
      .flatMap((grant) => grant.roles);
    return roles.length > 0
      ? [...new Set(roles)].map(title).join(", ")
      : "Anyone who may edit the record";
  };
  return {
    first: workflow.initial ? stateName(workflow.initial) : undefined,
    last: workflow.terminal.map(stateName),
    moves: workflow.transitions.map((move) => ({
      from: stateName(move.from),
      to: stateName(move.to),
      by: pressedBy(move.from, move.to, move.trigger),
    })),
  };
}

const RULE_WHEN = {
  CREATE: "it is created",
  UPDATE: "it is changed",
  DELETE: "it is deleted",
  ALL: "it is saved or deleted",
} as const;

/** One entity's screen layout, as the Application Dictionary records it. */
export interface ManualLayout {
  window: string;
  tab: string;
  /** The `%%section` groups on this tab, in order. Empty when there are none. */
  sections: Array<{ name: string; help?: string; seqNo: number }>;
  fields: Array<{
    column: string;
    label: string;
    section?: string;
    /** `row 2, left`, `row 3, full width` — where in the section's grid. */
    place?: string;
    onForm: boolean;
    inGrid: boolean;
    formSeq: number;
    readOnly: boolean;
  }>;
}

export type ManualDictionary = Map<string, ManualLayout>;

/**
 * Run the dictionary derivation once and index it by entity name.
 *
 * `DictionaryGenerator` links its rows by temporary ids rather than by name —
 * a field names a tab, a tab names a window and a table — so this resolves
 * those once rather than per entity.
 */
export function manualDictionary(model: ParsedModel): ManualDictionary {
  const context = new DictionaryGenerator({
    databaseType: "postgresql",
    includeRbac: true,
    randomizeFieldOrder: false,
  }).generateDictionaryContext(model.entities, model.relationships);

  const tableOf = new Map(context.sysTables.map((table) => [table._tempId, table.table_name]));
  const windowOf = new Map(context.sysWindows.map((w) => [w._tempId, w.name]));
  const columnOf = new Map(context.sysColumns.map((c) => [c._tempId, c.column_name]));
  const tabOf = new Map(
    context.sysTabs.map((tab) => [
      tab._tempId,
      {
        name: tab.name,
        window: windowOf.get(tab._windowRef) ?? tab.name,
        table: tableOf.get(tab._tableRef) ?? "",
      },
    ])
  );

  const byTable = new Map<string, ManualLayout>();
  for (const tab of tabOf.values()) {
    if (tab.table && !byTable.has(tab.table)) {
      byTable.set(tab.table, { window: tab.window, tab: tab.name, sections: [], fields: [] });
    }
  }
  const groupOf = new Map(context.sysFieldGroups.map((group) => [group._tempId, group]));
  for (const group of context.sysFieldGroups) {
    const tab = group._tabRef ? tabOf.get(group._tabRef) : undefined;
    const layout = tab?.table ? byTable.get(tab.table) : undefined;
    layout?.sections.push({
      name: group.name,
      help: group.description,
      seqNo: group.seq_no ?? 0,
    });
  }
  for (const field of context.sysFields) {
    const tab = tabOf.get(field._tabRef);
    if (!tab?.table) continue;
    const layout = byTable.get(tab.table);
    if (!layout) continue;
    const column = columnOf.get(field._columnRef) ?? "";
    const group = field._groupRef ? groupOf.get(field._groupRef) : undefined;
    layout.fields.push({
      column,
      label: field.name,
      section: group?.name,
      place: group
        ? field.column_span === 2
          ? "full width"
          : field.is_same_line
            ? "beside the field before it"
            : "starts a row"
        : undefined,
      onForm: field.is_displayed !== false,
      /* `DictionaryGenerator` marks every column grid-visible and each consumer
         narrows it — the browser stack through `isNoise`, the NestJS seed
         through its own `GRID_NOISE`. The manual has to narrow it the same way
         or it reports a list with eight audit columns the application does not
         draw. Same set, imported rather than restated. */
      inGrid: field.is_displayed_grid !== false && !GRID_NOISE.has(column),
      formSeq: field.seq_no ?? 0,
      readOnly: !!field.is_read_only,
    });
  }
  for (const layout of byTable.values()) {
    layout.fields.sort((a, b) => a.formSeq - b.formSeq);
    layout.sections.sort((a, b) => a.seqNo - b.seqNo);
  }

  /* Keyed by entity name for the caller, which holds entities rather than
     table names. */
  const byEntity: ManualDictionary = new Map();
  for (const entity of model.entities) {
    const layout = byTable.get(tableNameFor(entity));
    if (layout) byEntity.set(entity.name, layout);
  }
  return byEntity;
}

/* ------------------------------------------------------------------- render */

/**
 * Turn a parsed model into the manual.
 *
 * Pure: the browser stack calls it from a bundle inside a tab. What the page says and how
 * it looks is `page.ts`; this only gathers what the model says.
 */
export function renderManual(model: ParsedModel, options: ManualOptions): string {
  const access = deriveAccess(model.rbac, {
    projectId: slug(options.name) || "app",
    adminEmail: options.adminEmail,
    entities: model.entities.map((entity) => entity.name),
  });
  const targets = entityTargets(model.entities, model.relationships);
  const dictionary = manualDictionary(model);

  // A line item lives on a tab of its parent's window, so it goes by its own name here: the
  // window's would list the parent twice.
  const headings = new Map(
    model.entities.map((entity) => [
      entity.name,
      entity.parentEntity
        ? title(entity.name)
        : (dictionary.get(entity.name)?.window ?? title(entity.name)),
    ])
  );
  const linkTo = (name: string): ManualLink => ({
    to: `entity-${slug(name)}`,
    text: headings.get(name) ?? title(name),
  });

  const entityOf = (entity: Entity): ManualEntity => {
    const layout = dictionary.get(entity.name);
    const labels = new Map(layout?.fields.map((field) => [field.column, field.label]));
    const label = (column: string) => labels.get(column) ?? title(column);
    const readers = access.entityVisibility[entity.name];
    return {
      id: slug(entity.name),
      name: linkTo(entity.name).text,
      help: entity.description,
      tab: layout?.tab,
      tabHelp: entity.tabHelp,
      calledBy: identifierColumnNames(
        entity.attributes,
        entity.primaryKey || "id",
        entity.name,
        entity.identifierColumns
      ).map(label),
      needed: entity.attributes
        .filter(
          (one) =>
            one.required && one.name !== (entity.primaryKey || "id") && !GRID_NOISE.has(one.name)
        )
        .map((one) => label(one.name)),
      keptInside: entity.parentEntity ? linkTo(entity.parentEntity) : undefined,
      lineItems: model.entities
        .filter((other) => other.parentEntity === entity.name)
        .map((other) => linkTo(other.name)),
      sections: formOf(model, entity, layout, targets.get(entity.name) ?? new Map(), {
        link: linkTo,
        label,
      }),
      lifecycle: lifecycleOf(model, entity),
      rules: model.rules
        .filter((rule) => rule.entity === entity.name)
        .map((rule) => ({
          name: title(rule.name),
          when: RULE_WHEN[rule.operation],
          refusals: refusalsIn(rule.jdmContent),
        })),
      processes: model.sagas
        .filter((saga) => saga.entity === entity.name)
        .map((saga) => ({ to: `process-${slug(saga.name)}`, text: title(saga.name) })),
      readers: readers?.length ? readers.map(title) : undefined,
      writes: model.rbac.operations
        .filter((rule) => rule.entity === entity.name && rule.operation !== "read")
        .map((rule) => ({ action: title(rule.operation), roles: rule.roles.map(title) })),
      related: relatedTo(model, entity, { link: linkTo, label }),
      layout: layout && {
        ...layout,
        handlers: model.hooks
          .filter((hook) => hook.entity === entity.name)
          .map((hook) => [hook.type, hook.field, hook.status].filter(Boolean).join(" ")),
      },
    };
  };

  /* By area, in the order the model declares them, and in the order a dashboard lists them within one. */
  const sorted = [...model.entities].sort((a, b) => a.name.localeCompare(b.name));
  const areaOf = new Map(
    model.categories.flatMap((category) => category.entities.map((name) => [name, category.name]))
  );
  const areas = [
    ...model.categories.map((category) => ({
      name: category.name,
      help: category.description,
      entities: sorted.filter((entity) => areaOf.get(entity.name) === category.name).map(entityOf),
    })),
    {
      name: model.categories.length ? "Other records" : "Records",
      help: undefined,
      entities: sorted.filter((entity) => !areaOf.has(entity.name)).map(entityOf),
    },
  ].filter((area) => area.entities.length > 0);

  const reportTitles = new Map(model.reports.map((report) => [report.name, report.title]));
  return renderManualPage({
    name: options.name,
    version: options.version,
    description: options.description,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
    stack: options.stack ?? "nestjs",
    pdf: options.pdf,
    pdfModule: options.pdfModule,
    about: model.applicationHelp,
    areas,
    accounts: access.users.map((user) => ({
      role: user.roleName,
      email: user.email,
      sees: user.isAdmin
        ? `all ${model.entities.length}`
        : `${access.entityCounts[user.roleName] ?? 0} of ${model.entities.length}`,
    })),
    password: options.adminPassword,
    processes: model.sagas.map((saga) => ({
      id: slug(saga.name),
      name: title(saga.name),
      on: linkTo(saga.entity),
      when: sagaStart(saga),
      steps: saga.steps.map((step) => ({ label: step.label, type: title(step.type) })),
    })),
    dashboards: model.dashboards.map((board) => ({
      title: board.title,
      role: board.role ? title(board.role) : undefined,
      help: board.help,
      reports: board.reports.map((name) => reportTitles.get(name) ?? title(name)),
    })),
    reports: model.reports.map((report) => ({
      title: report.title,
      help: report.help,
      entity: report.entity ? linkTo(report.entity) : undefined,
    })),
  });
}
