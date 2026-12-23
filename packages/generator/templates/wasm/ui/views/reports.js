/**
 * Reports — the questions the model declared with `%%report`.
 *
 * A separate module from `admin.js` because it is not the same shape as the
 * five screens in there. Those read a table the generator seeded and show it.
 * This one runs a query on demand, against the business data the reader has
 * been creating in the tab, and the answer changes as they use the application.
 *
 * The queries themselves never come down to the browser. The list is titles,
 * help text and chart axes; `/reports/:name/run` is what holds the SQL.
 */

import { el, mount, spinner, empty, toast, formatNumeric } from "../dom.js";
import { api } from "../api.js";
import { setHelp } from "../main.js";
import { deleteButton, editorForm, openEditor } from "../editor.js";
import { namesOf } from "../labels.js";
import { formatLocale, t } from "../translate.js";

/**
 * Render one SQL scalar as a cell. `numeric` says the column is a Postgres
 * NUMERIC, which arrives as a string — money read `25955.7000` until this.
 */
function cell(value, numeric = false) {
  if (value === null || value === undefined) return "—";
  if (value instanceof Date) return value.toLocaleDateString(formatLocale());
  if (numeric) return formatNumeric(value);
  if (typeof value === "number") return value.toLocaleString(formatLocale());
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/**
 * A chart, as SVG, from the rows the report already returned.
 *
 * No charting library: this runtime has no build step and no dependencies, and
 * the whole drawing is two column names the model chose plotted against each
 * other. `pie` and `area` render as bars rather than as nothing — the shape is
 * a presentation preference and refusing to draw would lose the answer.
 */
function chart(result) {
  const { chart: kind, x, y } = result.report;
  if (!kind || !x || !y) return null;

  const points = result.rows
    .map((row) => ({ label: cell(row[x]), value: Number(row[y]) }))
    .filter((point) => Number.isFinite(point.value))
    .slice(0, 30);
  if (points.length === 0) return null;

  const max = Math.max(...points.map((point) => point.value), 0) || 1;
  const width = 700;
  const height = 220;
  const step = width / points.length;
  const svgns = "http://www.w3.org/2000/svg";

  const svg = document.createElementNS(svgns, "svg");
  svg.setAttribute("viewBox", `0 0 ${width} ${height + 34}`);
  svg.setAttribute("class", "report-chart");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", t("reports.axes", { y, x }));

  points.forEach((point, index) => {
    const barHeight = (point.value / max) * (height - 16);
    if (kind === "line") {
      if (index === 0) {
        const line = document.createElementNS(svgns, "polyline");
        line.setAttribute("fill", "none");
        line.setAttribute("stroke", "currentColor");
        line.setAttribute("stroke-width", "2");
        line.setAttribute(
          "points",
          points
            .map(
              (p, i) =>
                `${i * step + step / 2},${height - (p.value / max) * (height - 16)}`
            )
            .join(" ")
        );
        svg.appendChild(line);
      }
    } else {
      const rect = document.createElementNS(svgns, "rect");
      rect.setAttribute("x", String(index * step + step * 0.15));
      rect.setAttribute("y", String(height - barHeight));
      rect.setAttribute("width", String(step * 0.7));
      rect.setAttribute("height", String(barHeight));
      rect.setAttribute("fill", "currentColor");
      svg.appendChild(rect);
    }

    const text = document.createElementNS(svgns, "text");
    text.setAttribute("x", String(index * step + step / 2));
    text.setAttribute("y", String(height + 14));
    text.setAttribute("text-anchor", "middle");
    text.setAttribute("font-size", "10");
    text.setAttribute("opacity", "0.7");
    text.textContent =
      point.label.length > 12 ? `${point.label.slice(0, 11)}…` : point.label;
    svg.appendChild(text);
  });

  return el("div.report-chart-wrap", svg, el("p.muted", t("reports.axes", { y, x })));
}

/** The answer to one question, rendered into `panel`. */
async function runReport(panel, name, options = {}) {
  mount(panel, spinner(t("reports.running")));

  let result;
  try {
    result = await api.get(`/reports/${encodeURIComponent(name)}/run`);
  } catch (error) {
    // The query came out of the model, so the message names the report and
    // quotes the database — see reports.routes.js. Show it rather than "failed".
    return void mount(
      panel,
      empty(t("reports.didNotRun"), error.message || String(error))
    );
  }

  const parts = [el("h2", result.report.title)];
  if (options.user?.isAdmin && options.entities) parts.push(reportActions(panel, result.report, options));
  if (result.report.help) parts.push(el("p.muted", result.report.help));

  const drawn = chart(result);
  if (drawn) parts.push(drawn);

  parts.push(
    el(
      "p.muted",
      t("reports.rows", { count: result.rowCount, duration: `${result.durationMs}ms` }),
      result.truncated ? ` — ${t("reports.capped")}` : ""
    )
  );

  if (result.rowCount === 0) {
    parts.push(
      el("p.muted", t("reports.noRows"))
    );
  } else {
    parts.push(
      el(
        "div.table-wrap",
        el(
          "table",
          el("thead", el("tr", ...result.columns.map((column) => el("th", column)))),
          el(
            "tbody",
            ...result.rows.map((row) =>
              el("tr", ...result.columns.map((column) => el("td", cell(row[column], (result.numeric ?? []).includes(column)))))
            )
          )
        )
      )
    );
  }

  parts.push(
    el(
      "button.btn",
      {
        onclick: () => {
          runReport(panel, name, options);
          toast(t("reports.rerunning"), "info");
        },
      },
      t("reports.runAgain")
    )
  );

  mount(panel, ...parts);
}

export async function reportsView(root, { user } = {}) {
  mount(root, spinner(t("reports.loading")));
  setHelp(
    user?.isAdmin ? `${t("reports.help")} ${t("reports.helpAdministrator")}` : t("reports.help")
  );

  const [reports, model] = await Promise.all([api.get("/reports"), api.get("/model")]);
  const names = namesOf(model);
  const entities = names.options;
  const reload = () => reportsView(root, { user });

  if (reports.length === 0) {
    return void mount(
      root,
      el(
        "div",
        user?.isAdmin ? newReportButton(root, entities, reload) : null,
        empty(
          t("reports.none"),
          user?.isAdmin
            ? t("reports.noneAdministrator")
            : t("reports.noneHint")
        )
      )
    );
  }

  // Grouped by the entity each is about. The ones that name no entity are
  // cross-cutting rather than unclassified, so they get their own heading at
  // the end instead of being dropped in with the first group.
  const groups = new Map();
  for (const report of reports) {
    const key = report.entity ? names.entity(report.entity) : t("reports.across");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(report);
  }

  const panel = el("div.report-panel", empty(t("reports.choose"), t("reports.chooseHint")));

  const list = el(
    "nav.report-list",
    ...[...groups.entries()].map(([group, items]) =>
      el(
        "section",
        el("h3", group),
        el(
          "ul",
          ...items.map((report) =>
            el(
              "li",
              el(
                "button.link",
                {
                  onclick: (event) => {
                    for (const active of list.querySelectorAll(".is-active")) {
                      active.classList.remove("is-active");
                    }
                    event.currentTarget.classList.add("is-active");
                    runReport(panel, report.name, { user, entities, reload });
                  },
                },
                report.title
              )
            )
          )
        )
      )
    )
  );

  mount(
    root,
    el(
      "div",
      user?.isAdmin ? newReportButton(root, entities, reload) : null,
      el("div.report-layout", list, panel)
    )
  );
}

/**
 * Write a question the model's author did not.
 *
 * The form opens in the results panel rather than above the list, because on a
 * model with a hundred and eighty reports a form at the top is a form the
 * reader scrolls away from.
 */
function newReportButton(root, entities, reload) {
  return el(
    "button.btn.btn--primary.btn--small",
    {
      onclick: () => {
        const host = root.querySelector(".report-panel") ?? root;
        openEditor(
          host,
          editorForm({
            title: t("reports.new"),
            lede:
              t("reports.newAbout"),
            fields: reportFields(entities),
            values: { sql: "SELECT 1 AS example" },
            saveLabel: t("reports.create"),
            onSave: async (values) => {
              await api.post("/reports", values);
              toast(t("reports.created"), "success");
              await reload();
            },
            onCancel: () => reload(),
          })
        );
      },
    },
    t("reports.new")
  );
}

/**
 * The fields a report has.
 *
 * `chart` offers an empty option because most reports are tables — and because
 * the route refuses a chart without both axes, so "bar" with nothing else
 * filled in is a refusal rather than a default.
 */
function reportFields(entities) {
  return [
    {
      name: "name",
      label: t("common.name"),
      required: true,
      hint: t("reports.nameHint"),
    },
    { name: "title", label: t("reports.fieldTitle"), required: true, hint: t("reports.titleHint") },
    { name: "entity", label: t("reports.about"), type: "select", options: ["", ...entities], hint: t("reports.aboutHint") },
    { name: "help", label: t("reports.why"), hint: t("reports.whyHint") },
    {
      name: "chart",
      label: t("reports.chart"),
      type: "select",
      options: [
        { value: "", label: t("reports.noChart") },
        { value: "bar", label: t("reports.bar") },
        { value: "line", label: t("reports.line") },
        { value: "pie", label: t("reports.pie") },
        { value: "area", label: t("reports.area") },
      ],
    },
    { name: "x", label: t("reports.xAxis"), hint: t("reports.axisHint") },
    { name: "y", label: t("reports.yAxis"), hint: t("reports.axisHint") },
    { name: "sortOrder", label: t("reports.sortOrder"), type: "number" },
    { name: "isActive", label: t("common.active"), type: "checkbox" },
    {
      name: "sql",
      label: t("reports.query"),
      type: "textarea",
      rows: 12,
      required: true,
      hint: t("reports.queryHint"),
    },
  ];
}

/**
 * Edit and delete, beside the answer rather than beside the title in the list.
 *
 * A reader decides a report is wrong by looking at what it returned, so the
 * controls belong where they have just read it. Editing fetches the report
 * again first: the list carries no `sql` — `GET /reports/:name` hands the
 * statement to an administrator and the metadata to everyone else — so the form
 * would otherwise open with an empty query and save it over a working one.
 */
function reportActions(panel, report, { user, entities, reload }) {
  return el(
    "div.report-actions",
    el(
      "button.btn.btn--small",
      {
        onclick: async () => {
          let full;
          try {
            full = await api.get(`/reports/${encodeURIComponent(report.name)}`);
          } catch (error) {
            return void toast(error.message, "error");
          }
          openEditor(
            panel,
            editorForm({
              title: t("common.editNamed", { name: report.name }),
              fields: reportFields(entities),
              values: full,
              onSave: async (values) => {
                await api.patch(`/reports/${encodeURIComponent(report.name)}`, values);
                toast(t("reports.saved"), "success");
                await reload();
              },
              /* Cancel returns to the answer rather than to the list: the
                 reader was reading it a moment ago. */
              onCancel: () => runReport(panel, report.name, { user, entities, reload }),
            })
          );
        },
      },
      t("common.edit")
    ),
    deleteButton(t("common.delete"), t("common.deleteNamed", { name: report.name }), async () => {
      await api.delete(`/reports/${encodeURIComponent(report.name)}`);
      toast(t("common.deletedNamed", { name: report.name }), "success");
      await reload();
    })
  );
}
