/**
 * The dashboard — entities grouped by the categories the model declared.
 *
 * The arrangement mirrors the React application's: a coloured monospace heading
 * per category with its count, the category's own description underneath, then
 * a grid of cards reading "Manage X records". The Application Dictionary is the
 * last group, listed like any other, because from the reader's point of view it
 * is another set of windows.
 *
 * Record counts come from one endpoint rather than one request per entity — a
 * model with forty entities would otherwise open with forty round trips through
 * the Service Worker before showing anything.
 */

import { el, mount, spinner, toast } from "../dom.js";
import { api } from "../api.js";
import { t } from "../translate.js";
import { setHelp } from "../main.js";

/** The administrative windows every generated application has. */
const dictionaryCards = (user) => [
  [t("audit.title"), "audit", t("dashboard.auditCard"), "▤"],
  [t("rules.title"), "rules", t("dashboard.rulesCard"), "◇"],
  [t("processes.title"), "processes", t("dashboard.processesCard"), "⇄"],
  [t("reports.title"), "reports", t("dashboard.reportsCard"), "▥"],
  [t("dashboard.tableAndColumn"), "dictionary", t("dashboard.dictionaryCard"), "▦"],
  [t("model.title"), "model", t("dashboard.modelCard"), "◈"],
  // Only an administrator may write one, so only an administrator is offered it.
  ...(user?.isAdmin
    ? [[t("translations.title"), "translations", t("dashboard.translationsCard"), "文"]]
    : []),
];

export async function dashboardView(root, { entities, navigate, project, user }) {
  mount(root, spinner());
  setHelp(t("dashboard.help"));
  const cards = dictionaryCards(user);

  const [summary, health] = await Promise.all([
    api.get("/sys/model-summary"),
    api.get("/health").catch(() => null),
  ]);

  const byCategory = new Map();
  for (const entity of entities) {
    const key = entity.category;
    if (!byCategory.has(key)) byCategory.set(key, []);
    byCategory.get(key).push(entity);
  }

  const descriptions = new Map(
    (summary.model?.categories ?? []).map((category) => [category.name, category.description])
  );

  mount(
    root,
    el(
      "div",

      /*
       * The manual, above everything else on the dashboard.
       *
       * Generation writes `manual.html` beside this application — every entity,
       * every field, the processes and the decisions, out of the same model the
       * screens below are drawn from. It opens in a new tab rather than as a
       * screen of its own: the application runs inside an iframe on the guide,
       * where a full-width document has nowhere to go, and a reader wants the
       * manual open *beside* the screen it describes rather than instead of it.
       */
      manualBanner(project),

      /*
       * A role that may read nothing gets told so.
       *
       * `%%rbac … .read` decides what a role sees, and the seeded `User`
       * account holds no functional role at all — deliberately, because an
       * account that can reach nothing is what demonstrates that a restriction
       * restricts. Rendered as bare emptiness that reads as a broken build, so
       * it says which of the two it is.
       */
      entities.length === 0
        ? el(
            "section.category",
            el("div.category__head", el("span.category__name", t("dashboard.nothingToShow"))),
            el(
              "p.category__desc",
              t("dashboard.nothingReadable")
            )
          )
        : null,

      [...byCategory.entries()]
        .sort(([, [a]], [, [b]]) => a.categoryName.localeCompare(b.categoryName))
        .map(([category, group]) =>
          el(
            "section.category",
            el(
              "div.category__head",
              el("span.category__name", group[0].categoryName),
              el("span.category__count", `(${group.length})`)
            ),
            el("p.category__desc", descriptions.get(category) || t("dashboard.inGroup", { count: group.length })),
            el(
              "div.cards",
              group.map((entity) =>
                el(
                  "button.card",
                  { onclick: () => navigate(`/entity/${entity.routeName}`) },
                  el(
                    "div.card__top",
                    el("span.card__icon", "▤"),
                    el("span.card__name", entity.displayName)
                  ),
                  el("span.card__arrow", "→"),
                  el(
                    "p.card__sub",
                    `${t("dashboard.manage", { entity: entity.displayName })} · `,
                    el("span.card__count", `${summary.records[entity.name] ?? 0}`)
                  )
                )
              )
            )
          )
        ),

      /*
       * The other application generated from this model.
       *
       * A section of its own rather than a card in the dictionary grid, because
       * it is not a screen of this application: it has its own accounts, and
       * clicking through lands on a sign-in rather than on a report. Saying so
       * here is the point — a reader who is never told the reporting platform
       * exists has had it built for them and cannot find it.
       */
      el(
        "section.category.category--reporting",
        el(
          "div.category__head",
          el("span.category__name", t("reporting.name")),
          el("span.category__count", t("reporting.separateSignIn"))
        ),
        el(
          "p.category__desc",
          t("reporting.about")
        ),
        el(
          "div.cards",
          el(
            "button.card.card--reporting",
            { onclick: () => navigate("/report") },
            el("div.card__top", el("span.card__icon", "▦"), el("span.card__name", t("reporting.open"))),
            el("span.card__arrow", "→"),
            el(
              "p.card__sub",
              t("reporting.openHint")
            )
          )
        )
      ),

      el(
        "section.category",
        el(
          "div.category__head",
          el("span.category__name", t("dictionary.title")),
          el("span.category__count", `(${cards.length})`)
        ),
        el(
          "p.category__desc",
          t("dashboard.dictionaryAbout")
        ),
        el(
          "div.cards",
          cards.map(([name, route, description, icon]) =>
            el(
              "button.card",
              { onclick: () => navigate(`/${route}`) },
              el("div.card__top", el("span.card__icon", icon), el("span.card__name", name)),
              el("span.card__arrow", "→"),
              el("p.card__sub", description)
            )
          )
        )
      ),

      /*
       * Start over without regenerating.
       *
       * A generated application arrives with sample rows so that it can be
       * looked at, and the reader who has finished looking wants their own data
       * in it. Without this that meant deleting ten rows per entity by hand,
       * once per entity, or regenerating and losing everything else they had
       * done.
       *
       * Administrator-only, because it is the one action here that cannot be
       * undone, and two-step rather than a `confirm()` — this application runs
       * inside an iframe on the guide, where a modal dialog is not guaranteed
       * to appear at all.
       */
      user?.isAdmin ? purgeSection(project, navigate) : null,

      health
        ? el(
            "p.runtime-note",
            [
              t("dashboard.countEntities", { count: summary.counts.entities }),
              t("dashboard.countRules", { count: summary.counts.rules }),
              t("dashboard.countProcesses", { count: summary.counts.workflows + summary.counts.sagas }),
              t("dashboard.countRecords", {
                count: Object.values(summary.records).reduce((total, value) => total + (Number(value) || 0), 0),
              }),
            ].join(" · "),
            el("span.runtime-note__db", `${health.runtime} — ${String(health.database).split(",")[0]}`)
          )
        : null
    )
  );
}

/** The link to the generated manual. */
function manualBanner(project) {
  return el(
    "section.manual",
    el(
      "div.manual__body",
      el("h2.manual__title", t("manual.title")),
      el(
        "p.manual__desc",
        t("manual.about", { application: project?.name || t("shell.thisApplication") })
      )
    ),
    el(
      "div.manual__actions",
      el(
        "a.btn.btn--primary",
        {
          href: new URL("manual.html", location.href).href,
          target: "_blank",
          rel: "noopener",
        },
        t("manual.open")
      )
    )
  );
}

/** The purge control: one button, which becomes two before it does anything. */
function purgeSection(project, navigate) {
  const section = el("section.danger");

  const render = (armed) => {
    section.replaceChildren(
      el(
        "div.danger__body",
        el("h2.danger__title", t("purge.title")),
        el(
          "p.danger__desc",
          armed
            ? t("purge.warning")
            : t("purge.about", { application: project?.name || t("shell.thisApplication") })
        ),
        armed
          ? el(
              "div.danger__actions",
              el(
                "button.btn.btn--danger",
                {
                  onclick: async (event) => {
                    const button = event.currentTarget;
                    button.disabled = true;
                    button.textContent = t("common.deleting");
                    try {
                      const result = await api.post("/sys/purge-business-data", {});
                      toast(
                        t("purge.done", { records: result.deleted, tables: result.tables }),
                        "success"
                      );
                      // Straight back through the router: every count on this
                      // screen is now wrong, and a stale dashboard after a purge
                      // reads as the purge having failed.
                      navigate("/");
                    } catch (error) {
                      toast(error.message, "error");
                      render(false);
                    }
                  },
                },
                t("purge.confirm")
              ),
              el("button.btn", { onclick: () => render(false) }, t("common.cancel"))
            )
          : el(
              "div.danger__actions",
              el("button.btn", { onclick: () => render(true) }, t("purge.start"))
            )
      )
    );
  };

  render(false);
  return section;
}
