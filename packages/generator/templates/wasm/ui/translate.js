/**
 * The words of the screens: buttons, headings, messages.
 *
 * `words.en.js` is English and ships with the application. Another language's
 * words are rows an administrator writes under Translations; `loadWords` reads
 * them once, before the first screen is drawn. What a window, tab or field is
 * called is not here — see labels.js.
 *
 * Call `t` while drawing, never while a module loads: a word read then stays
 * English. A constant that holds words is a function.
 */

import english from "./words.en.js";

const DEFAULT_LANGUAGE = "en";

/** Per browser, like the theme: the sign-in screen has a language too. */
const LANGUAGE_STORAGE_KEY = "appwithai.language";

let messages = english;
let current = DEFAULT_LANGUAGE;
let offered = [DEFAULT_LANGUAGE];

/** The language on screen, and the ones there are. */
export const language = () => current;
export const languages = () => offered;

/** The language chosen in this browser, else the browser's own. */
function wantedLanguage() {
  try {
    const chosen = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (chosen) return chosen;
  } catch {
    // Site data blocked. The browser's language stands.
  }
  return navigator.language || DEFAULT_LANGUAGE;
}

/** Use a language from now on, in this browser. Loads the page again: every word on it changes. */
export function chooseLanguage(code) {
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, code);
  } catch {
    // It cannot be remembered, so it cannot survive the reload either.
  }
  window.location.reload();
}

/** Load the nearest language there is. English stays if it cannot be read. */
export async function loadWords(get) {
  try {
    const answer = await get(`/i18n/${encodeURIComponent(wantedLanguage())}/ui`);
    messages = { ...english, ...answer.messages };
    current = answer.locale;
    offered = answer.locales;
  } catch (error) {
    console.warn("The words of the screens could not be read; using English.", error);
  }
  document.documentElement.lang = current;
}

/**
 * The locale for dates and numbers: the browser's when it speaks the language on
 * screen, so a British reader of English keeps their own dates.
 */
export function formatLocale() {
  const own = navigator.language || current;
  return own.split("-")[0].toLowerCase() === current.split("-")[0].toLowerCase() ? own : current;
}

/** A language as its own speakers write it: `fr` → "français". */
export function languageName(code, inLanguage = code) {
  try {
    return new Intl.DisplayNames([inLanguage], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

function find(key, count) {
  if (typeof count === "number") {
    const form = new Intl.PluralRules(current).select(count);
    const text = messages[`${key}_${form}`] ?? messages[`${key}_other`];
    if (text !== undefined) return text;
  }
  return messages[key] ?? key;
}

/**
 * A language's name to put inside the sentence of `key`, in the words that
 * sentence is shown in: English for one nobody has translated, so that a German
 * reader is not shown "in Englisch".
 */
export function languageNameIn(key, code) {
  // A text that counts has no entry of its own; its `_other` form stands for it.
  const at = key in english ? key : `${key}_other`;
  return languageName(code, messages[at] === english[at] ? DEFAULT_LANGUAGE : current);
}

/** The words for a key, with `{name}` replaced by `values.name`; `count` picks the form. */
export function t(key, values = {}) {
  return find(key, values.count).replace(/\{(\w+)\}/g, (whole, name) =>
    name in values ? String(values[name] ?? "") : whole
  );
}

/** `t` for a sentence with something drawn inside it. Gives a list of children for `el`. */
export function rich(key, parts) {
  // Every second piece is a placeholder's name.
  return find(key, parts.count)
    .split(/\{(\w+)\}/)
    .map((piece, index) => (index % 2 === 0 ? piece : (parts[piece] ?? `{${piece}}`)));
}
