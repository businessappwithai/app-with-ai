/**
 * Translations: every text of the application beside its translation.
 *
 * The default language is not edited here. Its labels are the Application
 * Dictionary's, and the words of the screens and the messages came with the
 * application. Administrator only, as an offer: the routes refuse anybody else.
 */

import { el, empty, mount, spinner, toast } from "../dom.js";
import { api } from "../api.js";
import { csvFileName, downloadCsv, downloadFile, toCsv } from "../csv.js";
import { planImport, readSheet, SheetError, sheetRows, writeXlsx } from "../sheet.js";
import { languagesChanged, setHelp } from "../main.js";
import { language, languageName, languageNameIn, languages, t } from "../translate.js";

const DEFAULT_LANGUAGE = "en";
const PAGE = 50;

const nameOf = (code) => languageName(code, language());

const files = () => [
  { value: "dictionary", label: t("translations.file_dictionary") },
  { value: "ui", label: t("translations.file_ui") },
  { value: "api", label: t("translations.file_api") },
];

/** A labelled dropdown that says what was chosen. */
function choice(label, options, chosen, onChange) {
  const select = el(
    "select.field__input",
    { onchange: () => onChange(select.value) },
    options.map((option) =>
      el("option", { value: option.value, selected: option.value === chosen }, option.label)
    )
  );
  return el("label.translations__choice", el("span", label), select);
}

export async function translationsView(root, { user } = {}, chosen = null) {
  if (!user?.isAdmin) {
    return void mount(root, empty(t("translations.title"), t("translations.administratorOnly")));
  }
  mount(root, spinner());
  const { locales } = await api.get(`/i18n/${DEFAULT_LANGUAGE}/ui`);
  const others = locales.filter((code) => code !== DEFAULT_LANGUAGE);
  const locale = [chosen, language(), others[0]].find((code) => others.includes(code)) ?? null;
  const again = (code) => translationsView(root, { user }, code);

  const aboutKey = locale ? "translations.intro" : "translations.none";
  const about = t(aboutKey, { language: languageNameIn(aboutKey, DEFAULT_LANGUAGE) });
  if (root.isConnected) setHelp(about);

  const addSlot = el("div");
  const texts = el("div");
  mount(
    root,
    el(
      "section.translations",
      el("h2.section-title", t("translations.title")),
      el("p.lede", about),
      el(
        "div.translations__bar",
        locale
          ? choice(
              t("language.choose"),
              others.map((code) => ({ value: code, label: nameOf(code) })),
              locale,
              again
            )
          : null,
        el(
          "button.btn",
          {
            type: "button",
            onclick: () => mount(addSlot, addSlot.firstChild ? null : addForm(again, () => mount(addSlot))),
          },
          `+ ${t("translations.addLanguage")}`
        )
      ),
      addSlot,
      texts
    )
  );
  if (locale) await textsOf(texts, locale, again);
}

function addForm(again, close) {
  const code = el("input.field__input", { id: "language-code", name: "code", maxlength: 35, required: true });
  const form = el(
    "form.translations__add",
    {
      onsubmit: async (event) => {
        event.preventDefault();
        try {
          const added = await api.post("/i18n", { locale: code.value.trim() });
          if (!languages().includes(added.locale)) languages().push(added.locale);
          languagesChanged();
          toast(t("translations.languageAdded", {
            language: languageNameIn("translations.languageAdded", added.locale),
          }), "success");
          await again(added.locale);
        } catch (error) {
          toast(error.message, "error");
        }
      },
    },
    el("label.field__label", { for: "language-code" }, t("translations.code")),
    code,
    el("p.field__hint", t("translations.codeHint")),
    el(
      "div.editor__actions",
      el("button.btn.btn--primary", { type: "submit" }, t("common.add")),
      el("button.btn", { type: "button", onclick: close }, t("common.cancel"))
    )
  );
  queueMicrotask(() => code.focus());
  return form;
}

/** `refusals`: what an uploaded sheet held that could not be saved. */
async function textsOf(root, locale, again, refusals = []) {
  mount(root, spinner());
  const path = `/i18n/${encodeURIComponent(locale)}/translations`;
  const { entries } = await api.get(path);
  const state = { search: "", shown: "all", file: "all", page: 0 };
  const count = (test) => entries.filter(test).length;

  const search = el("input", {
    type: "search",
    placeholder: t("translations.search"),
    "aria-label": t("translations.search"),
    oninput: () => {
      state.search = search.value.trim().toLowerCase();
      state.page = 0;
      list();
    },
  });
  const filters = el("div.translations__filters");
  const rows = el("div");

  /** The counts change with every save; the search box is left alone, or it would lose its focus. */
  const heading = () => {
    const missing = count((entry) => !entry.text);
    const pick = (name) => (value) => {
      state[name] = value;
      state.page = 0;
      list();
    };
    mount(
      filters,
      choice(
        t("translations.show"),
        [
          { value: "all", label: `${t("translations.all")} (${entries.length})` },
          { value: "missing", label: `${t("translations.missing")} (${missing})` },
          { value: "changed", label: `${t("translations.changed")} (${count((entry) => entry.changed)})` },
        ],
        state.shown,
        pick("shown")
      ),
      choice(
        t("translations.where"),
        [{ value: "all", label: t("translations.all") }, ...files()],
        state.file,
        pick("file")
      ),
      el(
        "p.muted",
        t("translations.progress", { done: entries.length - missing, total: entries.length })
      ),
      entries.length > missing
        ? el(
            "button.btn",
            { type: "button", onclick: () => confirmClear(entries.length - missing) },
            t("translations.clearAll")
          )
        : el(
            "button.btn",
            {
              type: "button",
              title: t("translations.removeHint", {
                language: languageNameIn("translations.removeHint", locale),
              }),
              onclick: async () => {
                try {
                  await api.delete(`/i18n/${encodeURIComponent(locale)}`);
                  if (languages().includes(locale)) languages().splice(languages().indexOf(locale), 1);
                  languagesChanged();
                  toast(t("translations.languageRemoved", {
                      language: languageNameIn("translations.languageRemoved", locale),
                    }), "success");
                  await again(null);
                } catch (error) {
                  toast(error.message, "error");
                }
              },
            },
            t("translations.removeLanguage", {
              language: languageNameIn("translations.removeLanguage", locale),
            })
          )
    );
  };

  /** Two presses, the second beside what it will do: there is no taking it back. */
  const confirmSlot = el("div");
  const confirmClear = (count) => {
    const cancel = el("button.btn", { type: "button", onclick: () => mount(confirmSlot) }, t("common.cancel"));
    const go = el("button.btn.btn--primary", { type: "button" }, t("translations.clearAll"));
    go.addEventListener("click", async () => {
      go.disabled = cancel.disabled = true;
      try {
        const { cleared } = await api.delete(path);
        toast(t("translations.cleared", { count: cleared }), "success");
        await textsOf(root, locale, again);
      } catch (error) {
        toast(error.message, "error");
        mount(confirmSlot);
      }
    });
    mount(
      confirmSlot,
      el(
        "div.translations__found",
        { role: "alert" },
        el(
          "p",
          t("translations.clearConfirm", {
            language: languageNameIn("translations.clearConfirm", locale),
            count,
          })
        ),
        el("div.editor__actions", go, cancel)
      )
    );
  };

  const save = async (entry, text, plural) => {
    const after = await api.put(path, { file: entry.file, key: entry.key, text, plural });
    entries[entries.findIndex((each) => each.file === after.file && each.key === after.key)] = after;
    heading();
    toast(t("translations.saved"), "success");
    return after;
  };

  /** What the search and the two filters leave: what is listed, and what a download holds. */
  const chosen = () =>
    entries.filter(
      (entry) =>
        (state.file === "all" || entry.file === state.file) &&
        (state.shown === "all" || (state.shown === "missing" ? !entry.text : entry.changed)) &&
        (!state.search ||
          [entry.source, entry.text, entry.key].some((text) => text?.toLowerCase().includes(state.search)))
    );

  const list = () => {
    const found = chosen();
    const pages = Math.max(1, Math.ceil(found.length / PAGE));
    state.page = Math.min(state.page, pages - 1);
    const turn = (by) => () => {
      state.page += by;
      list();
    };
    mount(
      rows,
      found.length
        ? el(
            "div.table-wrap",
            el(
              "table.table.translations__table",
              el(
                "thead",
                el("tr", el("th", t("translations.defaultText")), el("th", t("translations.translation")))
              ),
              el(
                "tbody",
                found
                  .slice(state.page * PAGE, (state.page + 1) * PAGE)
                  .map((entry) => textRow(entry, locale, save))
              )
            )
          )
        : el("p.muted", t("translations.nothing")),
      pages > 1
        ? el(
            "div.pager",
            el("span.pager__page", t("common.page", { page: state.page + 1, pages })),
            el(
              "div.pager__controls",
              el("button.btn", { disabled: state.page === 0, onclick: turn(-1) }, `← ${t("common.previous")}`),
              el("button.btn", { disabled: state.page + 1 >= pages, onclick: turn(1) }, `${t("common.next")} →`)
            )
          )
        : null
    );
  };

  heading();
  list();
  const sheet = sheetPanel({ locale, path, entries, chosen, onSaved: (refused) => textsOf(root, locale, again, refused) });
  mount(root, el("div.translations__search", search), filters, confirmSlot, sheet, rows);
  if (refusals.length) sheet.append(refusedList(refusals));
}

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/** The widths of a sheet's columns, in characters. */
const WIDTHS = [50, 50, 24, 24, 24, 44];
/** How many translations go to the API in one request. */
const AT_ONCE = 500;
/** How many of a long list are named. */
const EXAMPLES = 5;
const ROWS_NAMED = 20;

/** The texts as a spreadsheet: downloaded, filled in elsewhere, and uploaded again. */
function sheetPanel({ locale, path, entries, chosen, onSaved }) {
  const findings = el("div");
  const rows = () =>
    sheetRows(
      [
        t("translations.defaultText"),
        t("translations.translation"),
        t("translations.defaultPlural"),
        t("translations.pluralTranslation"),
        t("translations.where"),
        t("translations.key"),
      ],
      chosen(),
      (file) => files().find(({ value }) => value === file).label
    );
  const csvName = csvFileName(`translations-${locale}`);
  const excel = () => {
    const book = writeXlsx(`${t("translations.title")} ${locale}`, rows(), WIDTHS);
    downloadFile(csvName.replace(/csv$/, "xlsx"), new Blob([book], { type: XLSX }));
  };
  const csv = () => {
    const [headings, ...body] = rows();
    downloadCsv(csvName, toCsv(headings, body));
  };

  const save = async (plan, buttons) => {
    for (const button of buttons) button.disabled = true;
    const writes = plan.writes.map(({ write }) => write);
    const refused = [];
    let saved = 0;
    try {
      for (let at = 0; at < writes.length; at += AT_ONCE) {
        const answer = await api.post(path, { entries: writes.slice(at, at + AT_ONCE) });
        saved += answer.saved;
        refused.push(...answer.refused);
      }
    } catch (error) {
      toast(error.message, "error");
    }
    // Those before one that failed are saved.
    if (saved) toast(t("translations.sheetSaved", { count: saved }), "success");
    await onSaved(refused);
  };

  const open = async (file) => {
    mount(findings);
    try {
      const plan = planImport(await readSheet(new Uint8Array(await file.arrayBuffer())), entries);
      const cancel = el("button.btn", { type: "button", onclick: () => mount(findings) }, t("common.cancel"));
      const keep = el("button.btn.btn--primary", { type: "button" }, t("common.save"));
      keep.addEventListener("click", () => save(plan, [keep, cancel]));
      mount(
        findings,
        found(file.name, plan),
        el("div.editor__actions", plan.writes.length ? keep : null, cancel)
      );
    } catch (error) {
      toast(error instanceof SheetError ? problemText(error.problem) : error.message, "error");
    }
  };

  const input = el("input", {
    type: "file",
    accept: ".xlsx,.xls,.csv,.txt",
    hidden: true,
    "aria-label": t("translations.upload"),
    onchange: () => {
      const [file] = input.files;
      // Emptied, so that the same file can be chosen again once it is corrected.
      input.value = "";
      if (file) open(file);
    },
  });
  return el(
    "section.translations__sheet",
    el(
      "div",
      el("h3.translations__sheet-title", t("translations.sheet")),
      el("p.muted", t("translations.sheetHint"))
    ),
    el(
      "div.editor__actions",
      el("button.btn", { type: "button", onclick: excel }, `↓ ${t("translations.downloadExcel")}`),
      el("button.btn", { type: "button", onclick: csv }, `↓ ${t("translations.downloadCsv")}`),
      el("button.btn.btn--primary", { type: "button", onclick: () => input.click() }, `↑ ${t("translations.upload")}`),
      input
    ),
    findings
  );
}

const problemText = (problem) =>
  ({
    oldExcel: t("translations.sheet_oldExcel"),
    unreadable: t("translations.sheet_unreadable"),
    unrecognised: t("translations.sheet_unrecognised"),
  })[problem];

/** What saving an uploaded sheet would do. Nothing is saved until that is asked for. */
function found(name, plan) {
  const replaced = plan.writes.filter(({ before }) => before).length;
  const more = plan.unknown.length > ROWS_NAMED ? ", …" : "";
  // A text said in many places is one line here.
  const pairs = [...new Set(plan.writes.map(({ write, source }) => `${source} → ${write.text}`))];
  return el(
    "div.translations__found",
    el(
      "p",
      el("strong", name),
      ": ",
      plan.writes.length
        ? t("translations.sheetFound", { count: plan.writes.length })
        : t("translations.sheetNothing")
    ),
    replaced ? el("p", t("translations.sheetReplaces", { count: replaced })) : null,
    plan.same ? el("p.muted", t("translations.sheetSame", { count: plan.same })) : null,
    plan.conflicts.length
      ? el(
          "div.translations__changed",
          { role: "alert" },
          el("p", t("translations.sheetConflicts", { count: plan.conflicts.length })),
          el(
            "ul",
            plan.conflicts
              .slice(0, EXAMPLES)
              .map(({ source, given, used }) => el("li", `${source}: ${given.join(" / ")} → ${used}`)),
            plan.conflicts.length > EXAMPLES ? el("li", "…") : null
          )
        )
      : null,
    plan.unknown.length
      ? el(
          "p.translations__changed",
          t("translations.sheetUnknown", {
            count: plan.unknown.length,
            rows: plan.unknown.slice(0, ROWS_NAMED).join(", ") + more,
          })
        )
      : null,
    el(
      "ul",
      pairs.slice(0, EXAMPLES).map((pair) => el("li", pair)),
      pairs.length > EXAMPLES ? el("li", "…") : null
    )
  );
}

function refusedList(refused) {
  return el(
    "div.translations__found",
    { role: "alert" },
    el("strong", t("translations.sheetRefused", { count: refused.length })),
    el(
      "ul",
      refused.map(({ key, message }) => el("li", el("code.translations__key", key), ` ${message}`))
    )
  );
}

function textRow(entry, locale, save) {
  let now = entry;
  const name = `${t("translations.translation")}: ${entry.source}`;
  const text = el("textarea.field__input", {
    rows: entry.source.length > 90 ? 3 : 1,
    lang: locale,
    dir: "auto",
    "aria-label": name,
  });
  const plural = entry.sourcePlural
    ? el("input.field__input", {
        type: "text",
        lang: locale,
        dir: "auto",
        placeholder: t("translations.plural"),
        "aria-label": `${name} (${t("translations.plural")})`,
      })
    : null;
  const button = el("button.btn.btn--small", { type: "submit" }, t("common.save"));
  const changed = el("p.translations__changed", t("translations.changedHint"));

  const fill = () => {
    text.value = now.text ?? "";
    if (plural) plural.value = now.plural ?? "";
    offer();
  };
  const offer = () => {
    const touched = text.value !== (now.text ?? "") || (plural && plural.value !== (now.plural ?? ""));
    button.disabled = !touched && !now.changed;
    button.classList.toggle("btn--primary", !!touched);
    changed.hidden = !now.changed;
  };
  text.addEventListener("input", offer);
  plural?.addEventListener("input", offer);
  fill();

  return el(
    "tr",
    el(
      "td",
      el("p.translations__source", entry.source),
      entry.sourcePlural ? el("p.muted", entry.sourcePlural) : null,
      el("code.translations__key", entry.key)
    ),
    el(
      "td",
      el(
        "form.translations__entry",
        {
          onsubmit: async (event) => {
            event.preventDefault();
            button.disabled = true;
            try {
              now = await save(now, text.value.trim() || null, plural?.value.trim() || null);
              fill();
            } catch (error) {
              toast(error.message, "error");
              offer();
            }
          },
        },
        el("div.translations__inputs", text, plural, changed),
        button
      )
    )
  );
}
