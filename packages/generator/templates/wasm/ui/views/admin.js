/**
 * The administrative screens: dictionary, rules, processes, audit, model.
 *
 * They are grouped in one module because they share a shape — read something
 * the generator seeded, show it next to what the running database now says
 * about it — and because separating five read-only tables into five files would
 * be filing, not structure.
 *
 * The rules screen earns its place. A rule compiled from a flowchart has prose
 * decisions, and the engine's reading of them is a guess that can be wrong;
 * showing the expression each decision became, and marking the ones nothing
 * matched, is the difference between a rule you can trust and a rule that
 * returns "passed".
 */

import { el, mount, spinner, empty, displayValue, toast, yesNo } from "../dom.js";
import { api } from "../api.js";
import { setHelp } from "../main.js";
import { deleteButton, editorForm, openEditor } from "../editor.js";
import { namesOf } from "../labels.js";
import { t } from "../translate.js";

/**
 * The Application Dictionary, as the application actually holds it.
 *
 * It used to list the tables and stop there, which showed the smallest part of
 * the dictionary and none of the part that decides what a screen looks like.
 * The reference type on a column is why a field is a dropdown rather than a
 * text box; the reference lists are the dropdown's values; the windows and tabs
 * are how the screens are grouped; the fields are what each tab actually draws.
 * All of it is seeded at first boot and all of it is readable, so all of it is
 * shown.
 *
 * Picking a table opens its columns, and picking a tab opens its fields. That is
 * one request per table rather than one for every table at load, because a
 * seventeen-entity model has several hundred columns and nobody reads them all at
 * once.
 */
export async function dictionaryView(root, { user } = {}) {
  mount(root, spinner(t("dictionary.reading")));
  const [tables, summary, references, refLists, windows, tabs, fields] = await Promise.all([
    api.get("/sys/tables"),
    api.get("/sys/model-summary"),
    api.get("/sys/references"),
    api.get("/sys/ref-list"),
    api.get("/sys/windows"),
    api.get("/sys/tabs"),
    api.get("/sys/fields"),
  ]);

  const columnsByTable = new Map();
  const listsByReference = new Map();
  for (const row of refLists) {
    if (!listsByReference.has(row.sys_reference_id)) listsByReference.set(row.sys_reference_id, []);
    listsByReference.get(row.sys_reference_id).push(row);
  }
  const referenceName = new Map(references.map((row) => [row.sys_reference_id, row.name]));

  /* The lists a model declared, rather than the twenty-two standard types every
     application has: those are the %%enum vocabularies, and they are the ones
     worth reading next to the columns that use them. */
  const modelReferences = references.filter((row) => row.sys_reference_id >= 1000);

  const detail = el("div.dict__detail", el("p.muted", t("dictionary.selectTable")));

  /*
   * A field is not a column, and this screen used to stop one short of saying so.
   *
   * `sys_column` is where a value is stored; `sys_field` is where it is *placed* —
   * whether it appears on the form at all, whether it appears in the grid, in
   * what order, under what label, and whether it can be edited. That is the third
   * leg of the window/tab/field triple the rest of this section already shows, and
   * the application reads it on every screen it draws: `/bus/<entity>/fields/form`
   * and `.../fields/grid` are both queries over these rows. They were seeded (323
   * of them on the hospital model), served by `/sys/fields`, and rendered nowhere,
   * so the one part of the dictionary that decides what a form looks like was the
   * one part a reader could not look at.
   */
  const fieldsByTab = new Map();
  for (const field of fields) {
    if (!fieldsByTab.has(field.sys_tab_id)) fieldsByTab.set(field.sys_tab_id, []);
    fieldsByTab.get(field.sys_tab_id).push(field);
  }

  const fieldDetail = el("div.dict__detail", el("p.muted", t("dictionary.selectTab")));

  /* The stat counts what this caller can actually open, for the same reason the
     Tables list is scoped: a count of 323 above a list offering eight of them
     reads as a broken screen rather than as access control working. */
  const readableTabIds = new Set(
    tabs
      .filter((tab) => tables.some((row) => row.sys_table_id === tab.sys_table_id))
      .map((tab) => tab.sys_tab_id)
  );
  const visibleFieldCount = fields.filter((field) => readableTabIds.has(field.sys_tab_id)).length;

  /* Columns are fetched per table and cached; the fields view needs the same rows
     to name the column each field sits on, so it goes through the same cache
     rather than adding a second request for what is already in hand. */
  async function columnsFor(tableId) {
    if (!columnsByTable.has(tableId)) {
      columnsByTable.set(tableId, await api.get(`/sys/columns?tableId=${tableId}`));
    }
    return columnsByTable.get(tableId);
  }

  /**
   * The one dictionary write this application offers, and it had no caller.
   *
   * `PATCH /sys/fields/:id` has been in `sys.routes.js` since the dictionary
   * was, under a comment calling it "the one dictionary write the application
   * itself offers, because it is the one that pays off immediately: a column
   * hidden here disappears from every grid and form without regenerating". It
   * paid off for nobody: no screen listed the fields, so nothing could reach it.
   * The Fields panel is where it belongs.
   *
   * Administrator-only *as an offer*. `sys.routes.js` refuses any non-GET from a
   * caller who is not one, so this decides what is drawn, never what is allowed
   * — a reader who is not an administrator sees the value and no control rather
   * than a control that answers 403.
   *
   * The row is updated from the server's response rather than from what was
   * clicked: the endpoint returns the updated row, and trusting the optimistic
   * value is how a screen comes to disagree with the database it is describing.
   */
  function visibilityCell(field, key, onChanged) {
    if (!user?.isAdmin) return el("td", yesNo(field[key]));

    const onForm = key === "is_displayed";
    const button = el(
      "button.linklike",
      {
        type: "button",
        title: field[key]
          ? t(onForm ? "dictionary.removeFromForm" : "dictionary.removeFromList")
          : t(onForm ? "dictionary.addToForm" : "dictionary.addToList"),
      },
      yesNo(field[key])
    );
    button.addEventListener("click", async (event) => {
      event.stopPropagation();
      button.disabled = true;
      try {
        const updated = await api.patch(`/sys/fields/${field.sys_field_id}`, {
          [key]: !field[key],
        });
        Object.assign(field, updated);
        toast(
          field[key]
            ? t(onForm ? "dictionary.nowOnForm" : "dictionary.nowInList", { field: field.name })
            : t(onForm ? "dictionary.nowOffForm" : "dictionary.nowOffList", { field: field.name }),
          "success"
        );
        onChanged();
      } catch (error) {
        toast(error.message, "error");
        button.disabled = false;
      }
    });
    return el("td", button);
  }

  async function showFields(tab) {
    const table = tables.find((row) => row.sys_table_id === tab.sys_table_id);
    /* `/sys/tables` is scoped to what this caller's roles may read; `/sys/tabs`
       and `/sys/fields` are not. Showing the fields of a table absent from that
       scoped list would make this screen name columns of an entity the rest of
       the application refuses to show — so the tab is listed and its fields are
       not, which is the same rule the Tables list above already follows. */
    if (!table) {
      mount(
        fieldDetail,
        el(
          "div",
          el("h3.section-title", tab.name),
          el("p.muted", t("dictionary.notYours"))
        )
      );
      return;
    }
    const rows = fieldsByTab.get(tab.sys_tab_id) ?? [];
    const columnName = new Map(
      (await columnsFor(table.sys_table_id)).map((c) => [c.sys_column_id, c.column_name])
    );
    mount(
      fieldDetail,
      el(
        "div",
        el("h3.section-title", t("dictionary.tabFields", { tab: tab.name, count: rows.length })),
        el(
          "p.lede",
          user?.isAdmin
            ? `${t("dictionary.fieldsAbout")} ${t("dictionary.fieldsEditable")}`
            : t("dictionary.fieldsAbout")
        ),
        rows.length === 0
          ? el("p.muted", t("dictionary.noFields"))
          : el(
              "div.table-wrap",
              el(
                "table.table",
                el(
                  "thead",
                  el(
                    "tr",
                    [t("common.field"), t("columns.column"), t("columns.onForm"), t("columns.inGrid"), t("columns.formSeq"), t("columns.gridSeq"), t("common.required"), t("columns.readOnly"), t("columns.logic"), t("columns.type"), t("columns.help")].map(
                      (heading) => el("th", heading)
                    )
                  )
                ),
                el(
                  "tbody",
                  rows.map((field) =>
                    el(
                      "tr",
                      el("td", field.name || "—"),
                      el("td", el("code", columnName.get(field.sys_column_id) || "—")),
                      visibilityCell(field, "is_displayed", () => showFields(tab)),
                      visibilityCell(field, "is_displayed_grid", () => showFields(tab)),
                      el("td", displayValue(field.seq_no ?? "—")),
                      el("td", displayValue(field.seq_no_grid ?? "—")),
                      el("td", yesNo(field.is_mandatory)),
                      el("td", yesNo(field.is_read_only)),
                      el("td", logicCell(field)),
                      el("td", field.field_type || "—"),
                      el("td.dict__help", field.description || "—")
                    )
                  )
                )
              )
            )
      )
    );
  }

  /* Compiere's Display, Read Only and Mandatory Logic, as the dictionary row
     holds them — what makes the field appear, lock or become required. */
  function logicCell(field) {
    const parts = [
      [t("dictionary.displayLogic"), field.display_logic],
      [t("columns.readOnly"), field.read_only_logic],
      [t("dictionary.mandatoryLogic"), field.mandatory_logic],
    ].filter(([, logic]) => logic);
    if (!parts.length) return "—";
    return parts.map(([label, logic]) => el("div", `${label}: `, el("code", logic)));
  }

  async function showColumns(table) {
    const columns = await columnsFor(table.sys_table_id);
    mount(
      detail,
      el(
        "div",
        el("h3.section-title", t("dictionary.tableColumns", { table: table.name, count: columns.length })),
        table.description ? el("p.lede", table.description) : null,
        el(
          "div.table-wrap",
          el(
            "table.table",
            el(
              "thead",
              el(
                "tr",
                [t("columns.column"), t("common.name"), t("columns.reference"), t("columns.lookup"), t("common.required"), t("columns.length"), t("columns.default"), t("columns.help")].map(
                  (heading) => el("th", heading)
                )
              )
            ),
            el(
              "tbody",
              columns.map((column) =>
                el(
                  "tr",
                  el("td", el("code", column.column_name)),
                  el("td", column.name || "—"),
                  el(
                    "td",
                    referenceName.get(column.sys_reference_id) ??
                      (column.sys_reference_id >= 1000 ? t("type.list") : String(column.sys_reference_id ?? "—"))
                  ),
                  el("td", column.ref_table_name ? el("code", column.ref_table_name) : "—"),
                  el("td", yesNo(column.is_mandatory)),
                  el("td", displayValue(column.field_length ?? "—")),
                  el("td", displayValue(column.default_value ?? "—")),
                  el("td.dict__help", column.description || "—")
                )
              )
            )
          )
        )
      )
    );
  }

  mount(
    root,
    panel(
      root,
      t("dictionary.title"),
      t("dictionary.about"),
      el(
        "div",
        statRow([
          [t("columns.tables"), tables.length],
          [t("columns.references"), references.length],
          [t("columns.listValues"), refLists.length],
          [t("columns.windows"), windows.length],
          [t("columns.tabs"), tabs.length],
          [t("columns.fields"), visibleFieldCount],
          [t("columns.rules"), summary.counts.rules],
        ]),

        el("h3.section-title", t("columns.tables")),
        el(
          "div.table-wrap",
          el(
            "table.table",
            el(
              "thead",
              el(
                "tr",
                [t("columns.table"), t("common.name"), t("columns.category"), t("columns.window"), t("columns.records"), t("columns.help")].map((heading) =>
                  el("th", heading)
                )
              )
            ),
            el(
              "tbody",
              tables.map((table) =>
                el(
                  "tr.dict__row",
                  {
                    onclick: () => showColumns(table),
                    title: t("dictionary.showColumns", { table: table.name }),
                  },
                  el("td", el("code", table.table_name)),
                  el("td", table.name),
                  el("td", table.category_name || "—"),
                  el("td", table.window_name || "—"),
                  el("td", displayValue(summary.records[entityFor(table.name, summary)] ?? "—")),
                  el("td.dict__help", table.description || "—")
                )
              )
            )
          )
        ),

        el("h3.section-title", t("columns.columns")),
        detail,

        el("h3.section-title", t("dictionary.lists")),
        modelReferences.length === 0
          ? el("p.muted", t("dictionary.noLists"))
          : el(
              "div.table-wrap",
              el(
                "table.table",
                el(
                  "thead",
                  el("tr", [t("columns.reference"), t("common.name"), t("columns.values")].map((heading) => el("th", heading)))
                ),
                el(
                  "tbody",
                  modelReferences.map((reference) =>
                    el(
                      "tr",
                      el("td", el("code", String(reference.sys_reference_id))),
                      el("td", reference.name),
                      el(
                        "td",
                        (listsByReference.get(reference.sys_reference_id) ?? [])
                          .map((row) => row.name || row.value)
                          .join(" · ") || "—"
                      )
                    )
                  )
                )
              )
            ),

        el("h3.section-title", t("dictionary.windowsAndTabs")),
        el(
          "div.table-wrap",
          el(
            "table.table",
            el(
              "thead",
              el("tr", [t("columns.window"), t("columns.tab"), t("columns.table"), t("columns.sequence"), t("columns.fields")].map((heading) => el("th", heading)))
            ),
            el(
              "tbody",
              tabs.length === 0
                ? [el("tr", el("td", { colspan: 5 }, t("dictionary.noTabs")))]
                : tabs.map((tab) => {
                    const window = windows.find((row) => row.sys_window_id === tab.sys_window_id);
                    const table = tables.find((row) => row.sys_table_id === tab.sys_table_id);
                    return el(
                      "tr.dict__row",
                      {
                        onclick: () => showFields(tab),
                        title: t("dictionary.showFields", { tab: tab.name }),
                      },
                      el("td", window?.name || "—"),
                      el("td", tab.name),
                      el("td", table ? el("code", table.table_name) : "—"),
                      el("td", displayValue(tab.seq_no ?? "—")),
                      el("td", table ? displayValue((fieldsByTab.get(tab.sys_tab_id) ?? []).length) : "—")
                    );
                  })
            )
          )
        ),

        el("h3.section-title", t("columns.fields")),
        fieldDetail
      )
    )
  );
}

const entityFor = (name, summary) =>
  Object.keys(summary.records).find((key) => key.toLowerCase() === String(name).replace(/\s+/g, "").toLowerCase()) ??
  name;

/**
 * The rules screen, and the first of the three that can now be edited.
 *
 * `bus.routes.js` enforces from `sys_rule_definitions`, so a rule changed here
 * governs the next write to its entity — no regeneration, the same bargain the
 * dictionary's field toggles make. Administrator-only as an offer; the routes
 * refuse a non-admin write regardless.
 */
export async function rulesView(root, { user } = {}) {
  mount(root, spinner(t("rules.loading")));
  const [rules, model] = await Promise.all([api.get("/rules"), api.get("/model")]);
  const names = namesOf(model);
  const entities = names.options;
  const editor = el("div.editor-host");
  const reload = () => rulesView(root, { user });

  const newButton = user?.isAdmin
    ? el(
        "button.btn.btn--primary.btn--small",
        {
          onclick: () =>
            openEditor(
              editor,
              editorForm({
                title: t("rules.new"),
                lede:
                  t("rules.newAbout"),
                fields: ruleFields(entities),
                values: { event: "beforeCreate", operation: "ALL", priority: 100, jdm_content: EMPTY_JDM },
                saveLabel: t("rules.create"),
                onSave: async (values) => {
                  await api.post("/rules", values);
                  toast(t("rules.created"), "success");
                  await reload();
                },
                onCancel: () => mount(editor),
              })
            ),
        },
        t("rules.new")
      )
    : null;

  if (!rules.length) {
    mount(
      root,
      panel(
        root,
        t("rules.title"),
        "",
        el(
          "div",
          newButton,
          editor,
          empty(t("rules.none"), t("rules.noneHint"))
        )
      )
    );
    return;
  }

  mount(
    root,
    panel(
      root,
      t("rules.title"),
      t("rules.about"),
      el(
        "div",
        newButton,
        editor,
      el(
        "div.cards",
        rules.map((rule) =>
          el(
            "article.rule",
            el(
              "header.rule__head",
              el("h3.rule__name", rule.name),
              el("span.badge", `${names.entity(rule.entity_name)} · ${rule.event}`)
            ),
            el(
              "p.rule__meta",
              [
                rule.reading.shape === "decision-table" ? t("rules.table") : t("rules.graph"),
                t("rules.atPriority", { priority: rule.priority }),
              ].join(" · ")
            ),
            rule.reading.decisions.length
              ? el(
                  "ul.decisions",
                  rule.reading.decisions.map((decision) =>
                    el(
                      `li.decision${decision.assumed ? ".decision--assumed" : ""}`,
                      el("span.decision__label", decision.label),
                      el(
                        "span.decision__reading",
                        decision.assumed ? t("rules.assumed", { reason: decision.reason }) : decision.expression
                      )
                    )
                  )
                )
              : el("p.rule__meta", t("rules.noDecisions")),
            el(
              "div.rule__actions",
              el("button.btn.btn--small", { onclick: () => tryRule(rule) }, t("rules.try")),
              user?.isAdmin
                ? el(
                    "button.btn.btn--small",
                    {
                      onclick: () =>
                        openEditor(
                          editor,
                          editorForm({
                            title: t("common.editNamed", { name: rule.name }),
                            fields: ruleFields(entities),
                            values: rule,
                            onSave: async (values) => {
                              await api.patch(`/rules/${rule.sys_rule_definition_id}`, values);
                              toast(t("rules.saved"), "success");
                              await reload();
                            },
                            onCancel: () => mount(editor),
                          })
                        ),
                    },
                    t("common.edit")
                  )
                : null,
              user?.isAdmin
                ? deleteButton(t("common.delete"), t("common.deleteNamed", { name: rule.name }), async () => {
                    await api.delete(`/rules/${rule.sys_rule_definition_id}`);
                    toast(t("common.deletedNamed", { name: rule.name }), "success");
                    await reload();
                  })
                : null
            )
          )
        )
      )
      )
    )
  );
}

/**
 * The fields a rule has, as the routes define them.
 *
 * `event` and `operation` are `select`s rather than text because the server
 * accepts exactly these values — offering a free-text box invites a rule that
 * is stored, listed, and never evaluated, which is the failure the route's own
 * validation exists to refuse.
 */
function ruleFields(entities) {
  return [
    { name: "name", label: t("common.name"), required: true },
    { name: "entity_name", label: t("columns.entity"), type: "select", options: entities, required: true },
    {
      name: "event",
      label: t("rules.runsOn"),
      type: "select",
      options: ["beforeCreate", "afterCreate", "beforeUpdate", "afterUpdate", "beforeDelete", "afterDelete"],
      hint: t("rules.runsOnHint"),
    },
    { name: "operation", label: t("rules.operation"), type: "select", options: ["ALL", "CREATE", "UPDATE", "DELETE"] },
    { name: "priority", label: t("rules.priority"), type: "number", hint: t("rules.priorityHint") },
    { name: "description", label: t("common.description") },
    { name: "is_active", label: t("common.active"), type: "checkbox" },
    {
      name: "jdm_content",
      label: t("rules.graphField"),
      type: "textarea",
      rows: 12,
      required: true,
      hint: t("rules.graphHint"),
    },
  ];
}

/** A graph the engine accepts and that decides nothing — a starting point. */
const EMPTY_JDM = JSON.stringify({ nodes: [], edges: [] }, null, 2);

/** Evaluate a rule against a record the reader types, and show the trace. */
async function tryRule(rule) {
  const input = prompt(
    `${t("rules.evaluate", { rule: rule.name })}\n${t("rules.evaluateHint")} {"status":"draft"}`,
    '{"status":"draft"}'
  );
  if (input == null) return;
  let data;
  try {
    data = JSON.parse(input);
  } catch {
    toast(t("rules.notJson"), "error");
    return;
  }
  try {
    const result = await api.post("/rules/evaluate", {
      entity: rule.entity_name,
      operation: rule.operation,
      data,
    });
    const lines = [
      t("rules.evaluated", { count: result.rulesEvaluated }),
      t("rules.refusals", { count: result.violations.length }),
      ...result.violations.map((violation) => `  ✗ ${violation.message}`),
      ...Object.entries(result.mutations).map(([field, value]) => `  → ${t("rules.sets", { field, value })}`),
      ...result.notifications.map((note) => `  ! ${note.message || note.action}`),
    ];
    toast(lines.join("\n"), result.violations.length ? "error" : "success");
  } catch (error) {
    toast(error.message, "error");
  }
}

/**
 * The processes screen, editable for the same reason the rules screen is.
 *
 * Worth knowing what an edit here does and does not do. `lib/workflows.js`
 * reads these rows, so changing a machine's transitions changes which moves the
 * transition UI offers and which status changes the run log records as
 * modelled — on the next request, without regenerating. What it does not do is
 * *move* a record: that is still a PUT to the record, through the guards, hooks
 * and rules, and there is deliberately no side door.
 */
export async function processesView(root, { user } = {}) {
  mount(root, spinner(t("processes.loading")));
  const [definitions, runs, model] = await Promise.all([
    api.get("/workflows/definitions"),
    api.get("/workflows/runs?limit=25"),
    api.get("/model"),
  ]);
  const names = namesOf(model);
  const entities = names.options;
  const editor = el("div.editor-host");
  const reload = () => processesView(root, { user });

  const newButton = user?.isAdmin
    ? el(
        "button.btn.btn--primary.btn--small",
        {
          onclick: () =>
            openEditor(
              editor,
              editorForm({
                title: t("processes.new"),
                lede:
                  t("processes.newAbout"),
                fields: workflowFields(entities),
                values: { kind: "state", definition: EMPTY_WORKFLOW },
                saveLabel: t("processes.create"),
                onSave: async (values) => {
                  await api.post("/workflows/definitions", toWorkflowBody(values));
                  toast(t("processes.created"), "success");
                  await reload();
                },
                onCancel: () => mount(editor),
              })
            ),
        },
        t("processes.new")
      )
    : null;

  mount(
    root,
    panel(
      root,
      t("processes.title"),
      t("processes.about"),
      el(
        "div",
        newButton,
        editor,
        definitions.length
          ? el(
              "div.cards",
              definitions.map((definition) => {
                /* A definition an administrator has edited may not parse — the
                   route validates the shape it understands, not every key a
                   reader might add. One unreadable definition should cost its
                   own card rather than the whole screen. */
                let parsed;
                try {
                  parsed =
                    typeof definition.definition === "string"
                      ? JSON.parse(definition.definition)
                      : definition.definition;
                } catch {
                  parsed = null;
                }
                return el(
                  "article.rule",
                  el(
                    "header.rule__head",
                    el("h3.rule__name", definition.name),
                    el("span.badge", `${names.entity(definition.entity_name)} · ${definition.kind}`)
                  ),
                  parsed === null
                    ? el("p.rule__meta", t("processes.unreadable"))
                    : null,
                  parsed?.states
                    ? el(
                        "div.states",
                        parsed?.states.map((state) =>
                          el(
                            `span.state${state === parsed?.initial ? ".state--initial" : ""}`,
                            names.status(definition.entity_name, typeof state === "string" ? state : state.name)
                          )
                        )
                      )
                    : null,
                  parsed?.transitions
                    ? el(
                        "ul.transitions",
                        parsed?.transitions.map((transition) =>
                          el("li", `${names.status(definition.entity_name, transition.from)} → ${names.status(definition.entity_name, transition.to)}`, transition.trigger ? el("span.badge.badge--soft", transition.trigger) : null)
                        )
                      )
                    : null,
                  parsed?.steps
                    ? el("ol.transitions", parsed?.steps.map((step) => el("li", `${step.name ?? step.nodeId} (${step.type})`)))
                    : null,
                  user?.isAdmin
                    ? el(
                        "div.rule__actions",
                        el(
                          "button.btn.btn--small",
                          {
                            onclick: () =>
                              openEditor(
                                editor,
                                editorForm({
                                  title: t("common.editNamed", { name: definition.name }),
                                  fields: workflowFields(entities),
                                  values: {
                                    ...definition,
                                    definition:
                                      typeof definition.definition === "string"
                                        ? prettyJson(definition.definition)
                                        : JSON.stringify(definition.definition, null, 2),
                                  },
                                  onSave: async (values) => {
                                    await api.patch(
                                      `/workflows/definitions/${definition.sys_workflow_definition_id}`,
                                      toWorkflowBody(values)
                                    );
                                    toast(t("processes.saved"), "success");
                                    await reload();
                                  },
                                  onCancel: () => mount(editor),
                                })
                              ),
                          },
                          t("common.edit")
                        ),
                        deleteButton(t("common.delete"), t("common.deleteNamed", { name: definition.name }), async () => {
                          await api.delete(
                            `/workflows/definitions/${definition.sys_workflow_definition_id}`
                          );
                          toast(t("processes.deleted", { name: definition.name }), "success");
                          await reload();
                        })
                      )
                    : null
                );
              })
            )
          : empty(t("processes.none")),
        el("h2.section-title", t("processes.recent")),
        runs.data.length
          ? el(
              "div.table-wrap",
              el(
                "table.table",
                el("thead", el("tr", [t("columns.when"), t("columns.process"), t("columns.entity"), t("columns.from"), t("columns.to"), t("columns.modelled")].map((h) => el("th", h)))),
                el(
                  "tbody",
                  runs.data.map((run) =>
                    el(
                      "tr",
                      el("td", displayValue(run.created_at)),
                      el("td", run.workflow_name),
                      el("td", names.entity(run.entity_name)),
                      el("td", run.from_state ? names.status(run.entity_name, run.from_state) : "—"),
                      el("td", names.status(run.entity_name, run.to_state)),
                      el("td", yesNo(run.status === "completed"))
                    )
                  )
                )
              )
            )
          : empty(t("processes.nothingMoved"), t("processes.nothingMovedHint"))
      )
    )
  );
}

export async function auditView(root) {
  mount(root, spinner(t("audit.loading")));
  try {
    const page = await api.get("/audit?limit=100");
    mount(
      root,
      panel(
        root,
        t("audit.title"),
        t("audit.about"),
        page.data.length
          ? el(
              "div.table-wrap",
              el(
                "table.table",
                el("thead", el("tr", [t("columns.when"), t("columns.who"), t("columns.action"), t("columns.entity"), t("columns.record"), t("columns.oK")].map((h) => el("th", h)))),
                el(
                  "tbody",
                  page.data.map((entry) =>
                    el(
                      `tr${entry.success ? "" : ".table__row--bad"}`,
                      el("td", displayValue(entry.created_at)),
                      el("td", entry.user_email || "—"),
                      el("td", el("code", entry.action)),
                      el("td", entry.entity_type || "—"),
                      el("td", entry.entity_id ? el("code", String(entry.entity_id).slice(0, 8)) : "—"),
                      el("td", entry.success ? "✓" : "✗")
                    )
                  )
                )
              )
            )
          : empty(t("audit.none"))
      )
    );
  } catch (error) {
    mount(root, panel(root, t("audit.title"), "", empty(t("audit.notAvailable"), error.message)));
  }
}

export async function modelView(root) {
  mount(root, spinner(t("model.loading")));
  // Through the client, not a bare fetch: the session is a bearer token the
  // client holds, so a direct fetch here would be the one unauthenticated
  // request in the application and would answer 401.
  const [model, source] = await Promise.all([
    api.get("/model"),
    api.get("/model/source").catch(() => ""),
  ]);

  mount(
    root,
    panel(
      root,
      t("model.title"),
      t("model.about"),
      el(
        "div",
        statRow([
          [t("columns.entities"), model.entities.length],
          [t("columns.relationships"), model.relationships.length],
          [t("columns.rules"), model.rules.length],
          [t("processes.title"), model.workflows.length + (model.sagas || []).length],
          [t("columns.hooks"), model.hooks.length],
          [t("columns.accessRules"), model.rbac.operations.length + model.rbac.transitions.length],
        ]),
        model.rbac.operations.length || model.rbac.transitions.length
          ? el(
              "div",
              el("h2.section-title", t("model.access")),
              el(
                "ul.plain-list",
                model.rbac.operations.map((rule) =>
                  el("li", el("code", `${rule.entity}.${rule.operation}`), ` ${t("model.restrictedTo", { roles: rule.roles.join(", ") })}`)
                ),
                model.rbac.transitions.map((rule) =>
                  el("li", el("code", `${rule.entity}.${rule.transition}`), ` ${t("model.moveRestrictedTo", { roles: rule.roles.join(", ") })}`)
                )
              )
            )
          : null,
        el("h2.section-title", t("model.source")),
        el("pre.source", el("code", source || `— ${t("model.notShipped")} —`))
      )
    )
  );
}

/**
 * Every administrative screen has the same shape: a title, a body, and its
 * explanation behind the `?`.
 *
 * The explanation used to be both — a `<p class="lede">` under the heading
 * *and* the screen's registered help text, which is the same sentence shown
 * twice. It is the help now, and only the help, so there is one place in this
 * application that shows help and one control that opens it.
 *
 * A screen the reader has already left explains nothing: its root is off the page.
 */
function panel(root, title, subtitle, body) {
  if (subtitle && root.isConnected) setHelp(subtitle);
  return el("section", el("h2.section-title", title), body);
}

function statRow(entries) {
  return el(
    "div.stats",
    entries.map(([label, value]) => el("div.stat", el("span.stat__value", String(value)), el("span.stat__label", label)))
  );
}

/**
 * The fields a workflow definition has.
 *
 * `definition` is raw JSON on purpose. A form with a row-per-transition would
 * be friendlier and would also be a second, partial model of what a workflow
 * is — one that quietly drops the keys it has no widget for. The route
 * validates the shape it understands (`state` needs transitions, each with a
 * `from` and a `to`) and preserves everything else, so the textarea is the
 * honest control: it can express whatever the model could.
 */
function workflowFields(entities) {
  return [
    { name: "name", label: t("common.name"), required: true },
    { name: "entity_name", label: t("columns.entity"), type: "select", options: entities, required: true },
    {
      name: "kind",
      label: t("processes.kind"),
      type: "select",
      options: [
        { value: "state", label: t("processes.stateKind") },
        { value: "saga", label: t("processes.sagaKind") },
      ],
    },
    { name: "is_active", label: t("common.active"), type: "checkbox" },
    {
      name: "definition",
      label: t("processes.definition"),
      type: "textarea",
      rows: 14,
      required: true,
      hint: t("processes.definitionHint"),
    },
  ];
}

/**
 * Send `definition` as an object, not as a string.
 *
 * The route accepts either, but parsing here means a typo is reported as "not
 * readable JSON" against the field the reader is looking at rather than as a
 * shape complaint about a string the server could not read either.
 */
function toWorkflowBody(values) {
  let definition;
  try {
    definition = JSON.parse(values.definition);
  } catch (error) {
    throw new Error(t("processes.badDefinition", { reason: error.message }));
  }
  return { ...values, definition };
}

/** Re-indent stored JSON so a textarea shows it readably. */
function prettyJson(text) {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

/** A state machine with one drawn edge — the smallest thing the route accepts. */
const EMPTY_WORKFLOW = JSON.stringify(
  { initial: "draft", states: ["draft", "active"], transitions: [{ from: "draft", to: "active" }] },
  null,
  2
);
