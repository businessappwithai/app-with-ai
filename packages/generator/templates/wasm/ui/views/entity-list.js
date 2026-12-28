/**
 * One entity's window: the record panel, then the grid.
 *
 * The two are one screen rather than two routes because that is how the React
 * application arranges them — you open a record and the list stays underneath,
 * so the row you came from is still in view. It also means the grid does not
 * have to be re-fetched when a save succeeds; the panel hands back the saved
 * record and the row is replaced in place.
 *
 * Which columns appear, in what order and under what label is a dictionary
 * query, so hiding a column is a row change rather than a regeneration. The
 * metadata is cached for the session — it is the same answer for every page of
 * every grid, and re-asking on each navigation showed as a flash of empty table.
 */

import { el, mount, spinner, empty, displayValue, toast } from "../dom.js";
import { CSV_EXPORT_LIMIT, csvFileName, downloadCsv, toCsv } from "../csv.js";
import { api, queryString } from "../api.js";
import { setActions, setHelp } from "../main.js";
import { labelled, labelOf, valueLabel } from "../labels.js";
import { t } from "../translate.js";
import { recordPanel } from "./entity-form.js";
import { receivedNote } from "./record-send.js";
import { computeValues, isComputed } from "../../server/lib/field-compute.js";

const gridCache = new Map();

async function gridFields(route) {
  if (!gridCache.has(route)) gridCache.set(route, labelled(await api.get(`/bus/${route}/fields/grid`)));
  return gridCache.get(route);
}

/*
 * Two searches, and they are not the same search.
 *
 * The action bar's **Search** names the entity's own columns and asks the
 * server: it is how you find a record that is not on this page, and it is the
 * only one of the two that can. The bar above the grid filters the rows already
 * in the browser — instant, no request, and honest about its reach.
 *
 * They were briefly one thing, with the grid's bar posting `?search=` and the
 * action-bar button doing nothing but focus it. That reads as a simpler design
 * and is a worse one: every keystroke became a round trip, the field list
 * disappeared, and a filter that said "no matches" could not tell you whether
 * it meant on this page or in the table. The NestJS stack never lost the split,
 * which is the other reason to keep it — one model, one behaviour, either
 * stack.
 */

const filterOperators = (category) =>
  ({
    text: [
      { value: "contains", label: t("filter.contains") },
      { value: "equals", label: t("filter.equals") },
      { value: "startsWith", label: t("filter.startsWith") },
      { value: "endsWith", label: t("filter.endsWith") },
    ],
    number: [
      { value: "equals", label: "=" },
      { value: "gt", label: ">" },
      { value: "gte", label: "≥" },
      { value: "lt", label: "<" },
      { value: "lte", label: "≤" },
    ],
    date: [
      { value: "equals", label: t("filter.on") },
      { value: "gt", label: t("filter.after") },
      { value: "gte", label: t("filter.onOrAfter") },
      { value: "lt", label: t("filter.before") },
      { value: "lte", label: t("filter.onOrBefore") },
    ],
    boolean: [{ value: "equals", label: t("filter.is") }],
    list: [{ value: "equals", label: t("filter.is") }],
  })[category];

/** The same `sys_reference_id` split the React stack's filter builder uses. */
function filterCategory(field) {
  // A list's values are stored as codes and shown as labels, so they are chosen, not typed.
  if (field?.value_keys) return "list";
  const referenceId = field?.sys_reference_id;
  if (referenceId === 11 || referenceId === 12) return "number";
  if (referenceId === 15 || referenceId === 16) return "date";
  if (referenceId === 20) return "boolean";
  return "text";
}

/** Does a loaded row match the grid bar's text? Every displayed cell, as text. */
function matchesRow(row, columns, needle, labels) {
  const term = needle.toLowerCase();
  return columns.some((column) => {
    const label = labels?.[column.column_name]?.[row[column.column_name]];
    const value = row[column.column_name];
    const cell = label === undefined ? (valueLabel(column, value) ?? value) : label;
    return cell !== null && cell !== undefined && String(cell).toLowerCase().includes(term);
  });
}

export async function entityListView(root, { entity, recordId, navigate }) {
  const params = new URLSearchParams((window.location.hash.split("?")[1] ?? ""));
  /* The Pending tab: what was sent to this person or their role, and what is in a
     status they can move. In the address, so that opening a record keeps it. */
  const pending = params.get("tab") === "pending";
  const here = (path) => (pending ? `${path}?tab=pending` : path);
  const state = {
    page: 1,
    limit: 25,
    /** The grid bar: filters rows already loaded. Never sent anywhere. */
    filter: "",
    /** The action bar: `{column, operator, value}` rows, applied on the server. */
    searchRows: [],
    searchOpen: false,
    /** `?q=` still works as a free-text server search, for links into a list. */
    search: params.get("q") ?? "",
    sort: null,
    order: "desc",
  };

  setHelp(
    t("list.help", { entities: entity.pluralName, table: entity.tableName })
  );

  const panelSlot = el("div");
  const listSlot = el("div");

  /* The grid bar. Filters what is on screen, so it re-renders from the page
     already in hand rather than asking for another one. */
  const filterInput = el("input", {
    type: "search",
    placeholder: t("list.filter"),
    value: state.filter,
    "aria-label": t("list.filterLabel", { entities: entity.pluralName }),
    oninput: debounce(() => {
      state.filter = filterInput.value.trim();
      paint();
    }, 120),
  });

  mount(root, panelSlot, listSlot);

  const openRecord = async (id) => {
    if (!id) {
      mount(panelSlot);
      setActions({ onNew: () => openRecord("new"), newLabel: entity.displayName, onSearch: toggleSearch });
      return;
    }
    await recordPanel(panelSlot, {
      entity,
      id,
      onClose: () => {
        navigate(here(`/entity/${entity.routeName}`));
      },
      onSaved: async () => {
        await renderList();
      },
      navigate,
    });
  };

  const toggleSearch = () => {
    state.searchOpen = !state.searchOpen;
    if (state.searchOpen && !state.searchRows.length) addSearchRow();
    paint();
  };

  /** The last answer from the server; the grid bar filters this, in place. */
  let loaded = null;

  function addSearchRow() {
    const first = (loaded?.fields ?? []).find((field) => field.column_name);
    if (!first) return;
    const category = filterCategory(first);
    state.searchRows.push({
      column: first.column_name,
      operator: filterOperators(category)[0].value,
      value: "",
    });
  }

  /** `filter.<column>=<operator>:<value>`, the contract both stacks parse. */
  function searchParams() {
    const params = {};
    for (const row of state.searchRows) {
      if (row.column && row.operator && row.value !== "") {
        params[`filter.${row.column}`] = `${row.operator}:${row.value}`;
      }
    }
    return params;
  }

  async function renderList() {
    mount(listSlot, spinner(t("list.loading", { entities: entity.pluralName })));
    try {
      const [fields, page] = await Promise.all([
        gridFields(entity.routeName),
        api.get(
          `/bus/${entity.routeName}${queryString({
            page: state.page,
            limit: state.limit,
            search: state.search,
            sort: state.sort,
            order: state.order,
            awaiting: pending ? "me" : null,
            ...searchParams(),
          })}`
        ),
      ]);
      /* A calculated column is a formula over the row's own fields, computed
         here for each row of the page — never stored, never fetched. */
      const calculated = fields.filter((field) => field.computed_kind === "calculated");
      if (calculated.length) {
        page.data = page.data.map((row) => ({ ...row, ...computeValues(calculated, row) }));
      }
      loaded = { fields, page };
      paint();
    } catch (error) {
      mount(listSlot, empty(t("list.couldNotLoad"), error.message));
      if (error.status !== 403) toast(error.message, "error");
    }
  }

  /**
   * Download the list as CSV.
   *
   * The rows are fetched rather than read off the screen: `page.data` holds one
   * page and the reader asked for the list, so this asks for the first
   * CSV_EXPORT_LIMIT rows under the same search and filters the grid is
   * showing. Cells go through `displayValue` and the server's own `labels` map,
   * the two things the table itself renders with, so a date, a boolean and a
   * referenced record read in the file exactly as they read on screen.
   */
  async function exportCsv() {
    if (!loaded) return;
    const columns = loaded.fields.length
      ? loaded.fields
      : entity.attributes
          .slice(0, 6)
          .map((attribute) => ({ column_name: attribute.columnName, name: attribute.displayName }));
    try {
      const full = await api.get(
        `/bus/${entity.routeName}${queryString({
          page: 1,
          limit: CSV_EXPORT_LIMIT,
          search: state.search,
          sort: state.sort,
          order: state.order,
          awaiting: pending ? "me" : null,
          ...searchParams(),
        })}`
      );

      const body = (full.data ?? []).map((row) =>
        columns.map((column) => {
          const value = row[column.column_name];
          const label = full.labels?.[column.column_name]?.[value];
          if (label !== undefined) return String(label);
          // An em dash is how the table draws an empty cell; a CSV says the
          // same thing with an empty field, and a literal "—" would import as
          // data.
          const shown = displayValue(value, column);
          return shown === "—" ? "" : shown;
        })
      );

      downloadCsv(
        csvFileName(entity.routeName),
        toCsv(
          columns.map((column) => column.name ?? column.column_name),
          body
        )
      );

      if ((full.total ?? 0) > body.length) {
        toast(
          t("list.exportCapped", { rows: body.length, total: full.total, limit: CSV_EXPORT_LIMIT }),
          "info"
        );
      }
    } catch (error) {
      toast(error.message, "error");
    }
  }

  function paint() {
    if (!loaded) return;
    const { fields, page } = loaded;
    const top = () => [tabs(), searchPanel()];

    try {
      const columns = fields.length
        ? fields
        : entity.attributes
            .slice(0, 6)
            .map((attribute) => ({ column_name: attribute.columnName, name: attribute.displayName }));

      /* The grid bar's reach, stated plainly: it filters the rows on this page
         and nothing else. Saying "3 of 25 on this page" rather than "3 entries"
         is the difference between a filter you can trust and one that looks
         like it searched the table. */
      const rows = state.filter
        ? page.data.filter((row) => matchesRow(row, columns, state.filter, page.labels))
        : page.data;

      const bar = el(
        "div.listbar",
        el("div.listbar__search", filterInput),
        el(
          "button.btn.btn--ghost",
          {
            type: "button",
            onclick: exportCsv,
            disabled: page.total === 0,
            title: t("list.csvHint", { limit: CSV_EXPORT_LIMIT }),
            "data-testid": "export-csv",
          },
          t("list.csv")
        ),
        el(
          "span.listbar__count",
          state.filter
            ? t("list.onThisPage", { rows: rows.length, total: page.data.length })
            : page.total === 0
              ? t("list.noEntries")
              : t("list.showing", {
                  from: (page.page - 1) * page.limit + 1,
                  to: Math.min(page.page * page.limit, page.total),
                  total: page.total,
                })
        )
      );

      const searching = Object.keys(searchParams()).length > 0 || !!state.search;

      if (!page.data.length) {
        mount(
          listSlot,
          top(),
          bar,
          empty(
            searching
              ? t("list.nothingFound")
              : pending
                ? t("list.nothingIsWaiting")
                : t("list.none", { entities: entity.pluralName }),
            searching
              ? t("list.clearToSeeAll")
              : pending
                ? t("list.whatPendingHolds")
                : t("list.addFirst")
          )
        );
        return;
      }

      if (!rows.length) {
        mount(
          listSlot,
          top(),
          bar,
          empty(
            t("list.nothingOnPage"),
            t("list.nothingOnPageHint")
          )
        );
        return;
      }

      mount(
        listSlot,
        top(),
        bar,
        el(
          "div.table-wrap",
          el(
            "table.table",
            el(
              "thead",
              el(
                "tr",
                pending ? el("th.is-plain", t("list.whyItIsHere")) : null,
                columns.map((column) =>
                  /* The server sorts this list and has no column for a computed
                     field, so its heading offers no sort. */
                  isComputed(column)
                    ? el("th", { title: t("list.computedNotSorted", { field: column.name }) }, column.name)
                    : el(
                    "th",
                    {
                      class: state.sort === column.column_name ? "is-sorted" : "",
                      title: t("list.sortBy", { field: column.name }),
                      onclick: () => {
                        state.order =
                          state.sort === column.column_name && state.order === "asc" ? "desc" : "asc";
                        state.sort = column.column_name;
                        renderList();
                      },
                    },
                    column.name,
                    el("span.sort", state.sort === column.column_name ? (state.order === "asc" ? "↑" : "↓") : "⇅")
                  )
                )
              )
            ),
            el(
              "tbody",
              rows.map((row) =>
                el(
                  "tr.table__row",
                  { onclick: () => navigate(here(`/entity/${entity.routeName}/${row.id}`)) },
                  pending ? el("td.cell--why", why(row)) : null,
                  columns.map((column) => {
                    /* A reference cell shows the parent record's name, resolved
                       by the server for the ids on this page. The uuid stays in
                       `row` — the click above navigates by it — but nobody has
                       to read it. */
                    const label = page.labels?.[column.column_name]?.[row[column.column_name]];
                    return el(
                      "td",
                      label === undefined
                        ? displayValue(row[column.column_name], column)
                        : el("span.cell--ref", { title: row[column.column_name] }, label)
                    );
                  })
                )
              )
            )
          )
        ),
        page.totalPages > 1 ? pager(page, state, renderList) : null
      );
    } catch (error) {
      mount(listSlot, empty(t("list.couldNotLoad"), error.message));
      if (error.status !== 403) toast(error.message, "error");
    }
  }

  function tabs() {
    const tab = (label, path, current) =>
      el("a.listtabs__tab", { href: `#${path}`, "aria-current": current ? "page" : null }, label);
    const list = `/entity/${entity.routeName}`;
    return el(
      "nav.listtabs",
      { "aria-label": entity.pluralName },
      tab(t("list.all"), list, !pending),
      tab(t("list.pending"), `${list}?tab=pending`, pending)
    );
  }

  /** Who sent it and what they wrote; else its status is what it waits for. */
  const why = (row) =>
    row._received?.length
      ? row._received.map(receivedNote)
      : el("span.sent__who", t("list.itsStatusIsWaiting"));

  /**
   * The action bar's Search: the entity's own columns, an operator each, and a
   * value — applied on the server, so it reaches records this page never had.
   *
   * Which columns are offered is the dictionary's answer, not this file's: a
   * column hidden from the grid is hidden from the search with it, the same way
   * the React stack filters on `is_displayed_grid`.
   */
  function searchPanel() {
    if (!state.searchOpen) return null;
    const fields = (loaded?.fields ?? []).filter((field) => field.column_name);
    if (!fields.length) {
      return el("div.searchpanel", el("p.searchpanel__hint", t("list.notSearchable")));
    }

    const rowEl = (row, index) => {
      const field = fields.find((candidate) => candidate.column_name === row.column) ?? fields[0];
      const category = filterCategory(field);

      const columnSelect = el(
        "select.searchpanel__col",
        {
          "aria-label": t("list.searchColumn"),
          onchange: () => {
            row.column = columnSelect.value;
            const next = fields.find((candidate) => candidate.column_name === row.column);
            row.operator = filterOperators(filterCategory(next))[0].value;
            row.value = "";
            paint();
          },
        },
        fields.map((candidate) =>
          el("option", { value: candidate.column_name, selected: candidate.column_name === row.column }, candidate.name)
        )
      );

      const operatorSelect = el(
        "select.searchpanel__op",
        { "aria-label": t("list.searchHow"), onchange: () => { row.operator = operatorSelect.value; } },
        filterOperators(category).map((operator) =>
          el("option", { value: operator.value, selected: operator.value === row.operator }, operator.label)
        )
      );

      const valueInput = field.value_keys ? el(
        "select.searchpanel__val",
        {
          "aria-label": t("list.valueFor", { field: field.name }),
          onchange: () => { row.value = valueInput.value; },
        },
        el("option", { value: "" }, "—"),
        Object.entries(field.value_keys).map(([value, key]) =>
          el("option", { value, selected: value === row.value }, labelOf(key))
        )
      ) : el("input.searchpanel__val", {
        type: category === "date" ? "date" : category === "number" ? "number" : "text",
        value: row.value,
        placeholder: t("list.value"),
        "aria-label": t("list.valueFor", { field: field.name }),
        oninput: () => { row.value = valueInput.value; },
        onkeydown: (event) => { if (event.key === "Enter") applySearch(); },
      });

      return el(
        "div.searchpanel__row",
        columnSelect,
        operatorSelect,
        valueInput,
        el(
          "button.btn.searchpanel__drop",
          { title: t("list.removeCondition"), onclick: () => { state.searchRows.splice(index, 1); paint(); } },
          "✕"
        )
      );
    };

    return el(
      "div.searchpanel",
      el(
        "div.searchpanel__rows",
        state.searchRows.length
          ? state.searchRows.map(rowEl)
          : el("p.searchpanel__hint", t("list.noConditions"))
      ),
      el(
        "div.searchpanel__actions",
        el("button.btn", { onclick: () => { addSearchRow(); paint(); } }, `+ ${t("list.addCondition")}`),
        el("button.btn", { onclick: clearSearch }, t("list.clear")),
        el("button.btn.btn--primary", { onclick: applySearch }, t("common.search"))
      )
    );
  }

  function applySearch() {
    state.page = 1;
    renderList();
  }

  function clearSearch() {
    state.searchRows = [];
    state.search = "";
    state.page = 1;
    renderList();
  }

  setActions({
    onNew: () => navigate(`/entity/${entity.routeName}/new`),
    newLabel: entity.displayName,
    onSearch: toggleSearch,
  });

  await Promise.all([openRecord(recordId), renderList()]);
}

function pager(page, state, render) {
  return el(
    "div.pager",
    el("span.pager__page", t("common.page", { page: page.page, pages: page.totalPages })),
    el(
      "div.pager__controls",
      el(
        "button.btn",
        { disabled: page.page <= 1, onclick: () => { state.page -= 1; render(); } },
        `← ${t("common.previous")}`
      ),
      el(
        "button.btn",
        { disabled: page.page >= page.totalPages, onclick: () => { state.page += 1; render(); } },
        `${t("common.next")} →`
      )
    )
  );
}

function debounce(fn, delay) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}
