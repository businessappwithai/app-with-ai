/**
 * Translations: every text of the application beside its translation.
 *
 * The default language is not edited here. Its labels are the Application
 * Dictionary's, and the words of the screens and the messages came with the
 * application. Administrator only, as an offer: the routes refuse anybody else.
 */

import { el, empty, mount, spinner, toast } from "../dom.js";
import { api } from "../api.js";
import { languagesChanged, setHelp } from "../main.js";
import { language, languageName, languages, t } from "../translate.js";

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

  const about = t(locale ? "translations.intro" : "translations.none", {
    language: nameOf(DEFAULT_LANGUAGE),
  });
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
          toast(t("translations.languageAdded", { language: nameOf(added.locale) }), "success");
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

async function textsOf(root, locale, again) {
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
      missing === entries.length
        ? el(
            "button.btn",
            {
              type: "button",
              title: t("translations.removeHint", { language: nameOf(locale) }),
              onclick: async () => {
                try {
                  await api.delete(`/i18n/${encodeURIComponent(locale)}`);
                  if (languages().includes(locale)) languages().splice(languages().indexOf(locale), 1);
                  languagesChanged();
                  toast(t("translations.languageRemoved", { language: nameOf(locale) }), "success");
                  await again(null);
                } catch (error) {
                  toast(error.message, "error");
                }
              },
            },
            t("translations.removeLanguage", { language: nameOf(locale) })
          )
        : null
    );
  };

  const save = async (entry, text, plural) => {
    const after = await api.put(path, { file: entry.file, key: entry.key, text, plural });
    entries[entries.findIndex((each) => each.file === after.file && each.key === after.key)] = after;
    heading();
    toast(t("translations.saved"), "success");
    return after;
  };

  const list = () => {
    const found = entries.filter(
      (entry) =>
        (state.file === "all" || entry.file === state.file) &&
        (state.shown === "all" || (state.shown === "missing" ? !entry.text : entry.changed)) &&
        (!state.search ||
          [entry.source, entry.text, entry.key].some((text) => text?.toLowerCase().includes(state.search)))
    );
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
  mount(root, el("div.translations__search", search), filters, rows);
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
