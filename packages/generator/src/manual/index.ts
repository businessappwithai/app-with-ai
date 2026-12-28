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
 * No stylesheet, no script, no font, no image. The manual is served by three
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
 * ## One renderer, both stacks
 *
 * The browser stack writes it into the file map; the NestJS stack writes it into
 * the front end's static directory, which is what puts it in the downloadable
 * zip. Both call this function, so the manual cannot describe one stack's
 * application and ship with the other's.
 */

import type { Entity, EntityAttribute, Relationship } from "@appwithai/core/types";
import { formatDisplayName, ReferenceType } from "@appwithai/core/types";
import { DictionaryGenerator } from "../generators/dictionary.generator";
import { GRID_NOISE, referenceIdFor, tableNameFor } from "../generators/wasm/model-bundle";
import type { ParsedModel } from "../pipeline/generate-application";
import { deriveAccess } from "../rbac/roles";
import { sagaStart } from "../workflows/steps";

export interface ManualOptions {
  name: string;
  version: string;
  description: string;
  /** Where the reader signs in, printed with the seeded accounts. */
  adminEmail?: string;
  adminPassword?: string;
  /** Which stack produced this application — the manual says so. */
  stack?: "browser" | "nestjs";
  /** Generation timestamp; supplied so two callers can agree on it. */
  generatedAt?: string;
}

/* ------------------------------------------------------------------ escaping */

/**
 * Everything interpolated goes through this.
 *
 * Entity names, help text and enum values all come from a model file somebody
 * else may have written, and a manual that executes what it was asked to
 * describe is a worse failure than one that renders a stray angle bracket.
 */
function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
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

/** Reference id -> the words the dictionary uses for it on screen. */
const REFERENCE_NAMES: Record<number, string> = {
  [ReferenceType.STRING]: "Text",
  [ReferenceType.INTEGER]: "Whole number",
  [ReferenceType.AMOUNT]: "Amount",
  [ReferenceType.ID]: "Identifier",
  [ReferenceType.TEXT]: "Long text",
  [ReferenceType.DATE]: "Date",
  [ReferenceType.DATETIME]: "Date and time",
  [ReferenceType.LIST]: "List",
  [ReferenceType.TABLE]: "Table reference",
  [ReferenceType.TABLE_DIRECT]: "Lookup",
  [ReferenceType.YES_NO]: "Yes / No",
  [ReferenceType.URL]: "Web address",
  [ReferenceType.COLOR]: "Colour",
  [ReferenceType.JSON]: "JSON",
  [ReferenceType.PASSWORD]: "Password",
  [ReferenceType.EMAIL]: "Email address",
  [ReferenceType.PHONE]: "Telephone",
};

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
  return REFERENCE_NAMES[referenceId] ?? "Text";
}

const ROLLUP_WORDS: Record<string, string> = {
  sum: "total",
  avg: "average",
  min: "smallest",
  max: "largest",
  count: "number",
};

/**
 * What a computed field is, in a sentence: where its value comes from and that
 * nothing stores it. Shared by the manual and the assistant's skills, so the
 * two describe the field the same way.
 */
export function computedSentence(attribute: EntityAttribute): string | null {
  if (attribute.computedKind === "rollup" && attribute.rollup) {
    const { fn, childEntity, childColumn, where } = attribute.rollup;
    const of = childColumn ? `${title(childColumn)} over its ` : "";
    return (
      `Computed on screen, not stored: the ${ROLLUP_WORDS[fn] ?? fn} of ${of}` +
      `${title(childEntity)} rows${where ? ` where ${where}` : ""}.`
    );
  }
  if (attribute.computedKind === "calculated" && attribute.computedExpression) {
    return `Computed on screen, not stored: = ${attribute.computedExpression}`;
  }
  return null;
}

/** `owner_id` -> `Owner`; the parent a lookup points at. */
/**
 * The entity a foreign key points at, as the model spells it.
 *
 * `declared` maps a squashed lower-case name to the real one, because the
 * column cannot be trusted to carry the entity's case: `kyc_record_id`
 * reconstructs to `KycRecord`, and the model said `KYCRecord`. Rebuilding the
 * name from the column is what had the manual telling a reader a field
 * "points at Kyc Record" about an entity its own dictionary called KYC Record.
 */
export function referenceTarget(column: string, declared: Map<string, string>): string | null {
  const name = column.toLowerCase();
  if (name.endsWith("_by") || name.endsWith("_by_id")) return "User";
  if (!name.endsWith("_id")) return null;
  const stem = name.slice(0, -3);
  return declared.get(stem.replace(/_/g, "")) ?? title(stem).replace(/\s+/g, "");
}

/** Every entity the model declares, by its name with separators and case removed. */
export function declaredNames(model: ParsedModel): Map<string, string> {
  return new Map(
    model.entities.map((entity) => [entity.name.toLowerCase().replace(/_/g, ""), entity.name])
  );
}

/**
 * The entity each reference column points at.
 *
 * A column named after its parent (`party_id`) resolves by name. One that is not
 * (`owner_id`, whose parent is `User`) cannot be resolved that way, and the
 * parsed relationship's `foreignKey` is not reliable either (it reads `user_id`
 * there). So a column left unresolved is paired with the parent no other column
 * claimed — when exactly one of each is left. Anything still ambiguous is left
 * unresolved rather than guessed.
 */
export function referenceTargets(
  model: ParsedModel,
  entity: Entity,
  declared: Map<string, string>
): Map<string, string> {
  const declaredNames = new Set(declared.values());
  const targets = new Map<string, string>();
  const unresolved: string[] = [];
  for (const attribute of entity.attributes) {
    if (!attribute.isForeignKey) continue;
    const target = referenceTarget(attribute.name, declared);
    if (target && declaredNames.has(target)) targets.set(attribute.name, target);
    else unresolved.push(attribute.name);
  }
  const parents = model.relationships
    .filter(
      (relationship) =>
        (relationship.targetEntity === entity.name && relationship.cardinality === "oneToMany") ||
        (relationship.sourceEntity === entity.name && relationship.cardinality === "manyToOne")
    )
    .map((relationship) =>
      relationship.targetEntity === entity.name
        ? relationship.sourceEntity
        : relationship.targetEntity
    );
  const claimed = new Set(targets.values());
  const unclaimed = [...new Set(parents.filter((parent) => !claimed.has(parent)))];
  if (unresolved.length === 1 && unclaimed.length === 1) {
    targets.set(unresolved[0] as string, unclaimed[0] as string);
  }
  return targets;
}

/* ------------------------------------------------------------------ sections */

/** A model's help, a paragraph for each line it wrote. */
function prose(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeHtml(paragraph.trim())}</p>`)
    .join("\n      ");
}

const LOGIC_WORDS = [
  ["displayLogic", "Shown only when"],
  ["readOnlyLogic", "Read only when"],
  ["mandatoryLogic", "Required when"],
] as const;

/** One field as the reader meets it: its label, what it takes and what it is for. */
function fieldEntry(
  entity: Entity,
  attribute: EntityAttribute,
  label: string,
  targets: Map<string, string>,
  labels: Record<string, string>
): string {
  const isPrimary = attribute.name === (entity.primaryKey || "id");
  const control = controlFor(attribute, referenceIdFor(attribute, isPrimary));
  const marks = [control];
  if (attribute.required && !isPrimary) marks.push("Required");
  if (attribute.unique) marks.push("Unique");
  if (attribute.maxLength) marks.push(`Up to ${attribute.maxLength} characters`);

  const detail: string[] = [];
  if (attribute.enumValues?.length) {
    detail.push(
      `Choices: ${attribute.enumValues.map((value) => escapeHtml(labels[value] ?? title(value))).join(", ")}.`
    );
  }
  if (attribute.isForeignKey) {
    const target = targets.get(attribute.name);
    if (target) {
      detail.push(
        `Chosen from <a href="#entity-${slug(target)}">${escapeHtml(title(target))}</a> records.`
      );
    }
  }
  const computed = computedSentence(attribute);
  if (computed) detail.push(escapeHtml(computed));
  for (const [key, words] of LOGIC_WORDS) {
    const logic = attribute[key];
    if (logic) detail.push(`${words} <code>${escapeHtml(logic)}</code>.`);
  }

  return `        <div class="field">
          <dt>${escapeHtml(label)} <span class="marks">${marks.map(escapeHtml).join(" &middot; ")}</span></dt>
          <dd>${
            attribute.description
              ? prose(attribute.description)
              : '<p class="missing">The model gives this field no help.</p>'
          }${detail.length ? `<p class="detail">${detail.join(" ")}</p>` : ""}</dd>
        </div>`;
}

/** The form, field by field, under the headings and in the order the screen draws them. */
function fieldReference(
  model: ParsedModel,
  entity: Entity,
  layout: ManualLayout | undefined,
  declared: Map<string, string>
): string {
  if (!layout) return "";
  const targets = referenceTargets(model, entity, declared);
  const attributes = new Map(entity.attributes.map((attribute) => [attribute.name, attribute]));
  const labelsOf = (attribute: EntityAttribute) =>
    model.enums.find((list) => list.referenceId === attribute.enumReferenceId)?.labels ?? {};
  const groups = new Map<string, string[]>(layout.sections.map((section) => [section.name, []]));
  for (const field of layout.fields) {
    const attribute = attributes.get(field.column);
    if (!attribute || !field.onForm || GRID_NOISE.has(field.column)) continue;
    const name = field.section ?? "Fields";
    const list = groups.get(name) ?? [];
    list.push(fieldEntry(entity, attribute, field.label, targets, labelsOf(attribute)));
    groups.set(name, list);
  }

  return [...groups]
    .filter(([, fields]) => fields.length > 0)
    .map(([name, fields]) => {
      const help = layout.sections.find((section) => section.name === name)?.help;
      return `      <h4>${escapeHtml(name)}</h4>
${help ? `      <p class="section-help">${escapeHtml(help)}</p>\n` : ""}      <dl class="fields">
${fields.join("\n")}
      </dl>`;
    })
    .join("\n");
}

/** What a reader checks before starting: what names a record, what must be filled, what hangs off it. */
function atAGlance(model: ParsedModel, entity: Entity, layout: ManualLayout | undefined): string {
  const labelOf = new Map(layout?.fields.map((field) => [field.column, field.label]));
  const label = (column: string) => labelOf.get(column) ?? title(column);
  const required = entity.attributes
    .filter((a) => a.required && a.name !== (entity.primaryKey || "id") && !GRID_NOISE.has(a.name))
    .map((a) => label(a.name));
  const lines = model.entities.filter((other) => other.parentEntity === entity.name);
  const reports = model.reports.filter((report) => report.entity === entity.name);
  const facts: Array<[string, string]> = [];
  if (entity.identifierColumns?.length) {
    facts.push(["A record is called by", entity.identifierColumns.map(label).join(", ")]);
  }
  if (required.length) facts.push(["Needed to save", required.join(", ")]);
  if (entity.parentEntity) facts.push(["Kept inside", title(entity.parentEntity)]);
  if (lines.length) facts.push(["Line items", lines.map((other) => title(other.name)).join(", ")]);
  if (reports.length) facts.push(["Reports about it", reports.map((r) => r.title).join(", ")]);
  if (facts.length === 0) return "";
  return `      <dl class="facts">
${facts.map(([term, value]) => `        <div><dt>${escapeHtml(term)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("\n")}
      </dl>`;
}

function reportsSection(model: ParsedModel): string {
  if (model.reports.length === 0) return "";
  const titles = new Map(model.reports.map((report) => [report.name, report.title]));
  const dashboards = model.dashboards
    .map(
      (board) => `    <div class="process">
      <h3>${escapeHtml(board.title)}</h3>
      ${board.role ? `<p class="meta">For ${escapeHtml(title(board.role))}</p>` : ""}
      ${board.help ? prose(board.help) : ""}
      <p class="detail">${board.reports.map((name) => escapeHtml(titles.get(name) ?? title(name))).join(" &middot; ")}</p>
    </div>`
    )
    .join("\n");
  return `  <section id="reports">
    <h2>Reports and dashboards</h2>
    <p>Each report answers one question about the records described above.</p>
${dashboards}
    <dl class="fields">
${model.reports
  .map(
    (report) =>
      `      <div class="field"><dt>${escapeHtml(report.title)}${report.entity ? ` <span class="marks">${escapeHtml(title(report.entity))}</span>` : ""}</dt><dd>${report.help ? prose(report.help) : ""}</dd></div>`
  )
  .join("\n")}
    </dl>
  </section>`;
}

/**
 * How this entity reads to a person, rather than how it reads to a schema.
 *
 * The model states a cardinality operator; a reader wants a sentence. Which
 * side of the relationship the entity we are describing sits on decides the
 * sentence, so the phrase is built per entity rather than per relationship.
 */
function relationshipPhrase(relationship: Relationship, entityName: string): string {
  const outgoing = relationship.sourceEntity === entityName;
  const other = outgoing ? relationship.targetEntity : relationship.sourceEntity;
  const link = `<a href="#entity-${slug(other)}">${escapeHtml(title(other))}</a>`;

  switch (relationship.cardinality) {
    case "oneToMany":
      return outgoing ? `has many ${link} records` : `belongs to one ${link}`;
    case "manyToOne":
      return outgoing ? `belongs to one ${link}` : `has many ${link} records`;
    case "manyToMany":
      return `is linked to many ${link} records`;
    default:
      return `has one ${link}`;
  }
}

function relationshipsFor(model: ParsedModel, entity: Entity): string {
  const related = model.relationships.filter(
    (relationship) =>
      relationship.sourceEntity === entity.name || relationship.targetEntity === entity.name
  );
  if (related.length === 0) return "";

  const items = related
    .map(
      (relationship) =>
        `<li>Each <b>${escapeHtml(title(entity.name))}</b> ${relationshipPhrase(relationship, entity.name)}.</li>`
    )
    .join("\n          ");

  return `      <h4>Related records</h4>
      <ul class="plain">
          ${items}
      </ul>`;
}

/**
 * The window, the tab and the fields on it — the layer between a column and a
 * screen.
 *
 * A column is where a value is *stored*; a field is where it is *placed*. The
 * running application does not draw the fields table above — it draws
 * `sys_field`, joined to the `sys_tab` it sits on and the `sys_window` that tab
 * belongs to, which is why a field can be hidden or reordered in a live
 * application without regenerating it. A manual that stopped at the columns
 * described the storage and left out the screen.
 *
 * **Derived from `DictionaryGenerator`, never re-derived here.** It is the same
 * call `model-bundle.ts` and the NestJS dictionary generator make, so the window
 * this page names is the window the application actually opens. Working it out
 * again from the entity list would be a second answer to the same question, and
 * the first time the derivation changed the manual would start describing a
 * layout the application does not have.
 */
function screensFor(dictionary: ManualDictionary, entity: Entity): string {
  const layout = dictionary.get(entity.name);
  if (!layout) return "";

  const sectioned = layout.sections.length > 0;
  const rows = layout.fields
    .map(
      (field) =>
        `          <tr>
            <td><code>${escapeHtml(field.column)}</code></td>
            <td>${escapeHtml(field.label)}</td>${
              sectioned
                ? `
            <td>${escapeHtml(field.section ?? "—")}</td>
            <td>${escapeHtml(field.place ?? "—")}</td>`
                : ""
            }
            <td>${field.onForm ? "Yes" : "No"}</td>
            <td>${field.inGrid ? "Yes" : "No"}</td>
            <td>${field.formSeq}</td>
            <td>${field.readOnly ? "Yes" : "No"}</td>
          </tr>`
    )
    .join("\n");

  /* `%%section`: the form's headings and what each is for, before the fields
     placed under them. */
  const sections = sectioned
    ? `
      <p>The form is laid out in ${layout.sections.length} section${layout.sections.length === 1 ? "" : "s"}, each a grid of two columns:</p>
      <ul class="plain">
          ${layout.sections
            .map(
              (section) =>
                `<li><b>${escapeHtml(section.name)}</b>${section.help ? ` &mdash; ${escapeHtml(section.help)}` : ""}</li>`
            )
            .join("\n          ")}
      </ul>`
    : "";

  return `      <details class="layout">
      <summary>Where it appears</summary>
      <p>The application opens this record in the <b>${escapeHtml(layout.window)}</b> window, on the <b>${escapeHtml(layout.tab)}</b> tab. These are its ${layout.fields.length} field${layout.fields.length === 1 ? "" : "s"} &mdash; what the screen draws, in the order it draws them. An administrator can change any of this in Application Dictionary &rarr; Fields without regenerating the application.</p>${sections}
      <table>
        <thead><tr><th>Column</th><th>Label</th>${sectioned ? "<th>Section</th><th>Place</th>" : ""}<th>On the form</th><th>In the list</th><th>Order</th><th>Read only</th></tr></thead>
        <tbody>
${rows}
        </tbody>
      </table>
      </details>`;
}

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

function workflowFor(model: ParsedModel, entity: Entity): string {
  const workflows = model.workflows.filter((workflow) => workflow.entity === entity.name);
  if (workflows.length === 0) return "";

  return workflows
    .map((workflow) => {
      const pressedBy = (from: string, to: string, event?: string) => {
        const roles = model.rbac.transitions
          .filter(
            (grant) =>
              grant.entity === entity.name &&
              (grant.transition === event || grant.transition === `${from}->${to}`)
          )
          .flatMap((grant) => grant.roles);
        return roles.length > 0
          ? [...new Set(roles)].map((role) => escapeHtml(title(role))).join(", ")
          : "Anyone who may edit the record";
      };
      const rows = workflow.transitions
        .map(
          (transition) =>
            `          <tr><td>${escapeHtml(title(transition.from))}</td><td>${escapeHtml(title(transition.to))}</td><td>${transition.trigger ? escapeHtml(title(transition.trigger)) : "&mdash;"}</td><td>${pressedBy(transition.from, transition.to, transition.trigger)}</td></tr>`
        )
        .join("\n");

      return `      <h4>Lifecycle &mdash; ${escapeHtml(workflow.name)}</h4>
      <p>A record starts at <code>${escapeHtml(workflow.initial ?? "—")}</code>${
        workflow.terminal.length
          ? ` and finishes at ${workflow.terminal.map((state) => `<code>${escapeHtml(state)}</code>`).join(" or ")}`
          : ""
      }. These are the moves it may make, and no others:</p>
      <table>
        <thead><tr><th>From</th><th>To</th><th>Button</th><th>Who may press it</th></tr></thead>
        <tbody>
${rows}
        </tbody>
      </table>`;
    })
    .join("\n");
}

function rulesFor(model: ParsedModel, entity: Entity): string {
  const rules = model.rules.filter((rule) => rule.entity === entity.name);
  const hooks = model.hooks.filter((hook) => hook.entity === entity.name);
  const sagas = model.sagas.filter((saga) => saga.entity === entity.name);
  if (rules.length === 0 && hooks.length === 0 && sagas.length === 0) return "";

  const parts: string[] = ["      <h4>What happens when it is written</h4>"];

  if (rules.length > 0) {
    parts.push(`      <table>
        <thead><tr><th>Rule</th><th>Runs on</th><th>Order</th></tr></thead>
        <tbody>
${rules
  .map(
    (rule) =>
      `          <tr><td><code>${escapeHtml(rule.name)}</code></td><td>${escapeHtml(rule.event)} (${escapeHtml(rule.operation)})</td><td>${rule.priority}</td></tr>`
  )
  .join("\n")}
        </tbody>
      </table>`);
  }

  if (hooks.length > 0) {
    parts.push(
      `      <p><b>Handlers:</b> ${hooks
        .map(
          (hook) =>
            `<code>${escapeHtml(hook.type)}</code>${hook.field ? ` on <code>${escapeHtml(hook.field)}</code>` : ""}${hook.status ? ` when it becomes ${escapeHtml(title(hook.status))}` : ""}`
        )
        .join(", ")}</p>`
    );
  }

  if (sagas.length > 0) {
    parts.push(
      `      <p><b>Processes:</b> ${sagas
        .map((saga) => `<a href="#process-${slug(saga.name)}">${escapeHtml(saga.name)}</a>`)
        .join(", ")}</p>`
    );
  }

  return parts.join("\n");
}

function accessFor(
  model: ParsedModel,
  entity: Entity,
  visibility: Record<string, string[]>
): string {
  const readers = visibility[entity.name];
  const rules = model.rbac.operations.filter((rule) => rule.entity === entity.name);
  if (!readers && rules.length === 0) return "";

  const parts: string[] = ["      <h4>Who may use it</h4>"];

  parts.push(
    readers && readers.length > 0
      ? `      <p>Visible to ${readers.map((role) => `<b>${escapeHtml(title(role))}</b>`).join(", ")}, and to the Administrator. Nobody else sees it at all &mdash; it is absent from their menu rather than refused when opened.</p>`
      : "      <p>Visible to every signed-in user; the model places no restriction on reading it.</p>"
  );

  const writes = rules.filter((rule) => rule.operation !== "read");
  if (writes.length > 0) {
    parts.push(`      <table>
        <thead><tr><th>Action</th><th>Permitted to</th></tr></thead>
        <tbody>
${writes
  .map(
    (rule) =>
      `          <tr><td>${escapeHtml(title(rule.operation))}</td><td>${rule.roles.map((role) => escapeHtml(title(role))).join(", ")}</td></tr>`
  )
  .join("\n")}
        </tbody>
      </table>`);
  }

  return parts.join("\n");
}

/* ------------------------------------------------------------------- render */

/**
 * Turn a parsed model into the manual.
 *
 * Pure and dependency-free by design: the browser stack calls it from a bundle
 * inside a tab, so it may not reach a filesystem, a template loader or a
 * markdown library.
 */
export function renderManual(model: ParsedModel, options: ManualOptions): string {
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const access = deriveAccess(model.rbac, {
    projectId: slug(options.name) || "app",
    adminEmail: options.adminEmail,
    entities: model.entities.map((entity) => entity.name),
  });

  const categoryOf = new Map<string, string>();
  for (const category of model.categories) {
    for (const name of category.entities) categoryOf.set(name, category.name);
  }

  const entities = [...model.entities].sort((a, b) => a.name.localeCompare(b.name));
  const declared = declaredNames(model);
  /* One derivation for the whole page: the window/tab/field layout every entity
     section reports, taken from the same generator the application's own
     dictionary is built by. */
  const dictionary = manualDictionary(model);

  // A line item lives on a tab of its parent's window, so it goes by its own name here:
  // the window's would list the parent twice.
  const headingOf = (entity: Entity) =>
    entity.parentEntity
      ? title(entity.name)
      : (dictionary.get(entity.name)?.window ?? title(entity.name));
  const grouped = new Map<string, Entity[]>();
  for (const entity of entities) {
    const area = categoryOf.get(entity.name) ?? "Records";
    grouped.set(area, [...(grouped.get(area) ?? []), entity]);
  }
  const contents = `
  <nav class="toc" aria-label="Contents">
    <p class="product">${escapeHtml(options.name)}</p>
    <ul>
      <li><a href="#overview">About the application</a></li>
      <li><a href="#working">Working in it</a></li>
      <li><a href="#signing-in">Signing in and roles</a></li>
${options.stack === "browser" ? "" : '      <li><a href="#pending">Sending a record, and Pending</a></li>\n'}      <li><a href="#concurrent-edits">Two people, one record</a></li>
${model.rules.length ? '      <li><a href="#rules">Business rules</a></li>\n' : ""}${model.sagas.length ? '      <li><a href="#processes">Processes</a></li>\n' : ""}${model.reports.length ? '      <li><a href="#reports">Reports and dashboards</a></li>\n' : ""}    </ul>
${[...grouped]
  .map(
    ([area, list]) => `    <p class="area">${escapeHtml(area)}</p>
    <ul>
${list.map((entity) => `      <li><a href="#entity-${slug(entity.name)}">${escapeHtml(headingOf(entity))}</a></li>`).join("\n")}
    </ul>`
  )
  .join("\n")}
  </nav>`;

  const entitySections = entities
    .map((entity) => {
      const category = categoryOf.get(entity.name);
      const layout = dictionary.get(entity.name);
      return `    <section id="entity-${slug(entity.name)}" class="entity">
      <h3>${escapeHtml(headingOf(entity))}</h3>
      ${category ? `<p class="meta">${escapeHtml(category)}</p>` : ""}
      ${
        entity.description
          ? prose(entity.description)
          : `<p class="missing">The model gives this window no help.</p>`
      }
      ${entity.tabHelp ? `<h4>Working on the ${escapeHtml(layout?.tab ?? title(entity.name))} tab</h4>\n      ${prose(entity.tabHelp)}` : ""}
${[
  atAGlance(model, entity, layout),
  fieldReference(model, entity, layout, declared),
  workflowFor(model, entity),
  rulesFor(model, entity),
  accessFor(model, entity, access.entityVisibility),
  relationshipsFor(model, entity),
  screensFor(dictionary, entity),
]
  .filter(Boolean)
  .join("\n")}
    </section>`;
    })
    .join("\n\n");

  const rulesSection = model.rules.length
    ? `  <section id="rules">
    <h2>The decisions it makes</h2>
    <p>Each of these is a decision table the application evaluates when a record is written. A rule that refuses a write refuses it for everyone, including an administrator &mdash; it is a statement about the business, not about permissions.</p>
    <table>
      <thead><tr><th>Rule</th><th>Applies to</th><th>Runs on</th></tr></thead>
      <tbody>
${model.rules
  .map(
    (rule) =>
      `        <tr><td><code>${escapeHtml(rule.name)}</code></td><td><a href="#entity-${slug(rule.entity)}">${escapeHtml(title(rule.entity))}</a></td><td>${escapeHtml(rule.event)}</td></tr>`
  )
  .join("\n")}
      </tbody>
    </table>
      </section>`
    : "";

  const processSection = model.sagas.length
    ? `  <section id="processes">
    <h2>The processes it runs</h2>
    <p>A process spans more than one record. Its steps run in order and stop at the first failure.</p>
${model.sagas
  .map(
    (saga) => `    <div id="process-${slug(saga.name)}" class="process">
      <h3>${escapeHtml(saga.name)}</h3>
      <p class="meta">On <a href="#entity-${slug(saga.entity)}">${escapeHtml(title(saga.entity))}</a>, ${escapeHtml(sagaStart(saga))}.</p>
      <ol>
${saga.steps.map((step) => `        <li>${escapeHtml(step.label)} <span class="tag">${escapeHtml(step.type)}</span></li>`).join("\n")}
      </ol>
    </div>`
  )
  .join("\n")}
      </section>`
    : "";

  const accountRows = access.users
    .map(
      (user) =>
        `        <tr><td>${escapeHtml(user.roleName)}</td><td><code>${escapeHtml(user.email)}</code></td><td>${
          user.isAdmin
            ? `all ${model.entities.length}`
            : `${access.entityCounts[user.roleName] ?? 0} of ${model.entities.length}`
        }</td></tr>`
    )
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(options.name)} &mdash; Manual</title>
<style>
/* Inline, and deliberately: this file is opened from a Service Worker, from a
   static directory, and by double-clicking it out of a zip. A stylesheet
   reference survives only the first two. */
:root {
  --bg: #fafafa; --surface: #ffffff; --muted: #f5f5f5; --border: #e5e5e5;
  --text: #1a1a1a; --soft: #5c5c5c; --accent: #0d6e6e;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #141416; --surface: #1c1c1f; --muted: #232327; --border: #33333a;
    --text: #ececee; --soft: #a9aab0; --accent: #5cc2c2;
  }
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body {
  margin: 0; background: var(--bg); color: var(--text);
  font: 16px/1.6 Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
.page { display: grid; grid-template-columns: 17rem minmax(0, 1fr); max-width: 80rem; margin: 0 auto; }
.toc { position: sticky; top: 0; align-self: start; height: 100vh; overflow-y: auto;
       padding: 24px 16px; border-right: 1px solid var(--border); font-size: 14px; }
.toc ul { list-style: none; margin: 0 0 16px; padding: 0; }
.toc a { display: block; padding: 4px 8px; border-radius: 6px; color: var(--text); text-decoration: none; }
.toc a:hover { background: var(--muted); color: var(--accent); }
.toc .product { font-weight: 700; margin: 0 8px 12px; }
.toc .area { margin: 0 8px 4px; font-weight: 600; color: var(--soft); }
a { color: var(--accent); }
a:focus-visible, summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
main { padding: 40px 40px 96px; min-width: 0; }
main p, main dd { max-width: 46rem; text-wrap: pretty; }
h1, h2, h3 { font-family: Newsreader, Georgia, "Times New Roman", serif; font-weight: 600;
             line-height: 1.2; text-wrap: balance; }
h1 { font-size: 36px; margin: 0 0 12px; }
h2 { font-size: 28px; margin: 56px 0 12px; }
h3 { font-size: 26px; margin: 0 0 4px; }
h4 { font-size: 16px; margin: 32px 0 8px; }
p { margin: 0 0 12px; }
.stamp, .meta { font-size: 13px; color: var(--soft); }
section { scroll-margin-top: 16px; }
.entity { border-top: 1px solid var(--border); padding-top: 32px; margin-top: 40px; }
.facts { margin: 20px 0; padding: 12px 16px; background: var(--muted); border-radius: 8px; }
.facts div { display: grid; grid-template-columns: 12rem 1fr; gap: 12px; padding: 4px 0; }
.facts dt { color: var(--soft); }
.facts dd, .fields dd { margin: 0; }
.fields { margin: 0; border-top: 1px solid var(--border); }
.field { display: grid; grid-template-columns: 14rem 1fr; gap: 24px; padding: 12px 0;
         border-bottom: 1px solid var(--border); }
.field dt { font-weight: 600; }
.marks { display: block; font-weight: 400; font-size: 13px; color: var(--soft); }
.field dd p { margin: 0 0 6px; }
.detail, .section-help { font-size: 14px; color: var(--soft); }
code { font-family: "JetBrains Mono", ui-monospace, Menlo, monospace; font-size: 0.86em;
       background: var(--muted); border-radius: 4px; padding: 1px 4px; }
table { width: 100%; border-collapse: collapse; font-size: 14px; display: block; overflow-x: auto; }
thead th { text-align: left; color: var(--soft); font-weight: 600; padding: 8px 12px 8px 0;
           border-bottom: 1px solid var(--border); white-space: nowrap; }
td { padding: 8px 12px 8px 0; border-bottom: 1px solid var(--border); vertical-align: top; }
.layout { margin-top: 32px; }
.layout summary { cursor: pointer; color: var(--accent); min-height: 44px; display: flex; align-items: center; }
.missing { color: var(--soft); font-style: italic; }
ul.plain { margin: 4px 0 12px; padding-left: 20px; }
.process { margin: 24px 0; }
footer { margin-top: 56px; padding-top: 16px; border-top: 1px solid var(--border);
         color: var(--soft); font-size: 13px; }
@media (max-width: 52rem) {
  .page { display: block; }
  .toc { position: static; height: auto; max-height: 45vh; border-right: 0; border-bottom: 1px solid var(--border); }
  main { padding: 24px 16px 64px; }
  .field, .facts div { grid-template-columns: 1fr; gap: 4px; }
}
@media print {
  .toc { display: none; }
  .page { display: block; }
  .entity { break-before: page; }
  a { color: inherit; text-decoration: none; }
}
</style>
</head>
<body>
<div class="page" id="top">
${contents}
<main>

  <header class="title">
    <h1>${escapeHtml(options.name)}</h1>
    <p>${escapeHtml(options.description)}</p>
    <!-- The full ISO instant rather than a friendly date, and deliberately so:
         CI generates this application twice and diffs the two trees to police
         the WASM overlay's footprint, blanking ISO timestamps first. A
         "2026-08-22" would survive that blanking and make the two copies differ
         whenever the pair of runs straddles midnight. -->
    <div class="stamp">Manual for version ${escapeHtml(options.version)} &middot; generated <time datetime="${escapeHtml(generatedAt)}">${escapeHtml(generatedAt)}</time></div>
  </header>

  <section id="overview">
    <h2>About the application</h2>
    ${model.applicationHelp ? prose(model.applicationHelp) : `<p>${escapeHtml(options.description)}</p>`}
    <p>${escapeHtml(options.name)} keeps ${model.entities.length} kinds of record${model.entities.length === 1 ? "" : "s"}${
      model.categories.length ? ` in ${model.categories.length} areas of the business` : ""
    }.</p>
${
  model.categories.length
    ? `    <dl class="fields">
${model.categories
  .map(
    (category) =>
      `      <div class="field"><dt>${escapeHtml(category.name)}</dt><dd>${category.description ? `<p>${escapeHtml(category.description)}</p>` : ""}<p class="detail">${category.entities
        .map((name) => `<a href="#entity-${slug(name)}">${escapeHtml(title(name))}</a>`)
        .join(", ")}</p></dd></div>`
  )
  .join("\n")}
    </dl>`
    : ""
}
  </section>

  <section id="working">
    <h2>Working in it</h2>
    <dl class="fields">
      <div class="field"><dt>Finding a record</dt><dd><p>Open its window from the dashboard. The list searches, sorts and filters; selecting a row opens the record.</p></dd></div>
      <div class="field"><dt>Adding and changing</dt><dd><p>Press New for an empty form. A field marked with an asterisk has to be filled in before the record saves.</p></dd></div>
      <div class="field"><dt>Saving</dt><dd><p>A save puts the record in Draft and runs its rules and workflows together. If they accept it the record moves on. If one refuses, the record shows the reason and stays open to correct.</p></dd></div>
      <div class="field"><dt>Status buttons</dt><dd><p>A record with a lifecycle moves only by the buttons on it, and only the moves your role may make are offered. A record in a finished state is locked.</p></dd></div>
      <div class="field"><dt>Help on screen</dt><dd><p>The ? button on a window opens its help, its tab help and the help of every field.</p></dd></div>
    </dl>
  </section>

  <section id="signing-in">
    <h2>Signing in, and what each role sees</h2>
    <p>The application is seeded with one account per role the model names, so each can be looked at as itself. The Administrator bypasses every restriction, which is what makes it the account to compare the others against.</p>
    <table>
      <thead><tr><th>Role</th><th>Account</th><th>Records it can see</th></tr></thead>
      <tbody>
${accountRows}
      </tbody>
    </table>
${
  options.adminPassword
    ? `    <p>Every seeded account uses the password <code>${escapeHtml(options.adminPassword)}</code>. It is demonstration data &mdash; change it before this application holds anything real.</p>`
    : ""
}
      </section>

  <section id="entities">
    <h2>The windows</h2>
    <p>One section for each window: what its records are, how they are worked, every field on the form, the moves a record may make, and who may use it.</p>

${entitySections}
  </section>

${
  options.stack === "browser"
    ? ""
    : `  <section id="pending">
    <h2>Sending a record to somebody, and your Pending list</h2>
    <p><b>Send</b>, beside a record's name, lists the roles that can open that kind of record and the people who hold one. Choose a person or a role, write a note, and the record is in that person's Pending list, or in that of everybody who holds the role. Sending gives nobody access they did not have.</p>
    <p>The <b>Pending</b> tab beside each list holds the records sent to you or your role, with the note, and the records whose status you or your role can move. A record you were sent leaves it when you press <b>Mark as done</b> or move the record on; one sent to a role leaves everybody's list when the first of them does. A record in its last status is closed: it is on nobody's Pending list and cannot be sent.</p>
  </section>

`
}  <section id="concurrent-edits">
    <h2>When two people change the same record</h2>
    <p>Every record carries a version number, and every save raises it by one. When you open a record to edit it, the form remembers the version you opened. Saving sends that version back, and the save goes through only if nobody has saved the record since.</p>
    <p>If somebody has, your save is not applied &mdash; neither of you loses a change without seeing it. The ${
      options.stack === "browser" ? "form shows a panel" : "form opens a dialog"
    } listing the fields the other person changed, with their value and yours side by side, and marks the fields you both changed. It offers three choices:</p>
    <table>
      <thead><tr><th>Choice</th><th>What happens</th></tr></thead>
      <tbody>
        <tr><td>Reload their version</td><td>Your unsaved edits are discarded and the form shows the record as it now stands.</td></tr>
        <tr><td>Overwrite with mine</td><td>Your values are saved over theirs. It is checked again against the version you have just been shown, so a third person saving in the meantime is caught the same way.</td></tr>
        <tr><td>Keep editing</td><td>Nothing is saved yet; the form stays open with your edits so you can change them first.</td></tr>
      </tbody>
    </table>
    <p>Two saves of the same version arriving at the same moment cannot both win: exactly one is applied and the other is offered the same three choices.</p>
      </section>

${rulesSection}

${processSection}

${reportsSection(model)}

  <section id="how-it-was-built">
    <h2>How this application was built</h2>
    <p>It was generated from a single model file &mdash; a Mermaid document describing the records, the rules and the processes above. The generator read that file and wrote the database schema, the API, the screens and this manual from it.</p>
    <p>The same model produces two applications, and this is the <b>${
      options.stack === "browser"
        ? "browser build</b>: a runtime that boots in a tab with no install and no build step, with PostgreSQL compiled to WebAssembly underneath it"
        : "deployable build</b>: NestJS and TanStack Start source you can read, edit and deploy, with a <code>docker-compose.yml</code> that brings up PostgreSQL, the API and the web front end together"
    }.</p>
    <p>Regenerating from an amended model rewrites all of it, this manual included. Nothing here is maintained by hand, which is why it cannot fall out of step with the application it describes.</p>
      </section>

  <footer>
    ${escapeHtml(options.name)} ${escapeHtml(options.version)} &middot; ${model.entities.length} record types &middot; ${model.rules.length} rules &middot; ${model.workflows.length + model.sagas.length} processes
  </footer>
</main>
</div>
</body>
</html>
`;
}
