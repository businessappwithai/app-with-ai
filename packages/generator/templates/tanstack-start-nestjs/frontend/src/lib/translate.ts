/**
 * The words of the screens themselves: buttons, headings, messages. They come
 * from `i18n/<language>/ui.json`; what a window, tab or field is called comes
 * from `dictionary.json`, through lib/labels.tsx.
 *
 * `ui.en.json` is the copy of the English file this front end was built with. The
 * server renders with it and so does the first render in the browser, so the two
 * agree; TranslationProvider then loads the language asked for and draws again.
 *
 * `t` is a plain function so a toast, a hook or a validator can call it. Call it
 * while drawing, never while a module loads: a word read then stays English. A
 * constant that holds words holds getters.
 */

import { createElement, Fragment, type ReactNode } from "react";
import english from "@/i18n/ui.en.json";

type Whole<K> = K extends `${infer Base}_one` | `${infer Base}_other` ? Base : K;

/** A key of ui.json. One with `_one` and `_other` forms is asked for without them, with a `count`. */
export type UiKey = Whole<keyof typeof english>;
export type UiMessages = Record<string, string>;
export type UiValues = Record<string, string | number | null | undefined>;

export const DEFAULT_LANGUAGE = "en";

/** The language somebody chose. The API reads it too, for its own messages. */
const LANGUAGE_COOKIE = "app_language";

/** The language to ask for: the one chosen, else the browser's. The API answers with the nearest it has. */
export function wantedLanguage(): string {
  if (typeof document === "undefined") return DEFAULT_LANGUAGE;
  const chosen = document.cookie.match(new RegExp(`(?:^|; )${LANGUAGE_COOKIE}=([^;]+)`))?.[1];
  return (chosen && decodeURIComponent(chosen)) || navigator.language || DEFAULT_LANGUAGE;
}

/** Use a language from now on, in this browser. Loads the page again: every word on it changes. */
export function chooseLanguage(code: string): void {
  const year = 60 * 60 * 24 * 365;
  document.cookie = `${LANGUAGE_COOKIE}=${encodeURIComponent(code)}; path=/; max-age=${year}; samesite=lax`;
  window.location.reload();
}

const RIGHT_TO_LEFT = new Set(["ar", "dv", "fa", "he", "ps", "sd", "ug", "ur", "yi"]);

/** Which way a language is written. */
export function directionOf(code: string): "ltr" | "rtl" {
  return RIGHT_TO_LEFT.has((code.split("-")[0] ?? "").toLowerCase()) ? "rtl" : "ltr";
}

/** Say on the page which language it is in and which way it reads. */
export function markDocumentLanguage(code: string): void {
  document.documentElement.lang = code;
  document.documentElement.dir = directionOf(code);
}

/** A language as its own speakers write it: `fr` → "français". */
export function languageName(code: string, inLanguage = code): string {
  try {
    return new Intl.DisplayNames([inLanguage], { type: "language" }).of(code) ?? code;
  } catch {
    return code;
  }
}

let messages: UiMessages = english;
let language = DEFAULT_LANGUAGE;

/**
 * The locale to write dates and numbers in: the chosen language's. In the
 * default language it is left to the browser, which knows the reader's region.
 */
export function formatLocale(): string | undefined {
  return language === DEFAULT_LANGUAGE ? undefined : language;
}

/**
 * A language's name to put inside the sentence of `key`, in the words that
 * sentence is shown in: English for one nobody has translated, so that a German
 * reader is not shown "in Englisch".
 */
export function languageNameIn(key: UiKey, code: string): string {
  // A text that counts has no entry of its own; its `_other` form stands for it.
  const at = key in english ? key : `${key}_other`;
  const untranslated = messages[at] === (english as UiMessages)[at];
  return languageName(code, untranslated ? DEFAULT_LANGUAGE : language);
}

/** Use another language's words from now on. In the browser only: the server's copy is every request's. */
export function setMessages(next: string, words: UiMessages): void {
  language = next;
  messages = words;
}

/** Are these the words already on screen? */
export function sameMessages(words: UiMessages): boolean {
  const keys = Object.keys(words);
  return (
    keys.length === Object.keys(messages).length && keys.every((key) => words[key] === messages[key])
  );
}

function find(key: string, count: unknown): string {
  if (typeof count === "number") {
    const form = new Intl.PluralRules(language).select(count);
    const text = messages[`${key}_${form}`] ?? messages[`${key}_other`];
    if (text !== undefined) return text;
  }
  return messages[key] ?? key;
}

function show(value: string | number | null | undefined, name: string): string {
  if (name === "count" && typeof value === "number") return value.toLocaleString(language);
  return value === null || value === undefined ? "" : String(value);
}

/** The words for a key, with `{name}` replaced by `values.name`. */
export function t(key: UiKey, values: UiValues = {}): string {
  return find(key, values.count).replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in values ? show(values[name], name) : whole
  );
}

/** `t` for a sentence with something drawn inside it, such as a name in bold. */
export function rich(key: UiKey, parts: Record<string, ReactNode>): ReactNode {
  const pieces = find(key, parts.count).split(/\{(\w+)\}/);
  // Every second piece is a placeholder's name.
  return createElement(
    Fragment,
    null,
    ...pieces.map((piece, index) => (index % 2 === 0 ? piece : (parts[piece] ?? `{${piece}}`)))
  );
}
