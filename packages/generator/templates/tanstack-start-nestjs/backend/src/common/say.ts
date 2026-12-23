/**
 * The words the API answers with, in the language of whoever asked.
 *
 * `say("bus.fieldIsRequired", { name })` reads `i18n/<language>/api.json`, and
 * `labelOf` reads what a window or field is called from `dictionary.json`. The
 * language is the `app_language` cookie, else the request's Accept-Language; a
 * line written outside any request is English. I18nCatalogueService hands the
 * files over here, so that asking for a sentence never waits for a disk.
 *
 * For what a person reads. An error the server keeps to itself, a log line and a
 * tool's description for the assistant's model stay as they are written.
 */

import { english } from "./api-en";
import type { LabelCatalogue } from "./i18n-catalogue";
import { askedLanguages } from "./languages";

type Whole<K> = K extends `${infer Base}_one` | `${infer Base}_other` ? Base : K;

export type ApiKey = Whole<keyof typeof english>;
type Values = Record<string, unknown>;

const DEFAULT = "en";
const messages = new Map<string, Record<string, string>>([[DEFAULT, english]]);
const labels = new Map<string, LabelCatalogue>();

/** A language's files, as last read. */
export function haveWords(
  locale: string,
  words: { messages: Record<string, string>; labels: LabelCatalogue }
): void {
  messages.set(locale, locale === DEFAULT ? { ...english, ...words.messages } : words.messages);
  labels.set(locale, words.labels);
}

/** A language whose folder is gone. */
export function forgetWords(locales: string[]): void {
  for (const known of [...messages.keys()]) {
    if (known === DEFAULT || locales.includes(known)) continue;
    messages.delete(known);
    labels.delete(known);
  }
}

function currentLanguage(): string {
  for (const wanted of askedLanguages()) {
    for (const tag of [wanted, wanted.split("-")[0]!]) {
      for (const known of messages.keys()) {
        if (known.toLowerCase() === tag.toLowerCase()) return known;
      }
    }
  }
  return DEFAULT;
}

/** The sentence for a key, with `{name}` replaced by `values.name`. */
export function say(key: ApiKey, values: Values = {}): string {
  return sayKey(key, values) ?? key;
}

/** `say` for a key worked out at run time: undefined when no file has it. */
export function sayKey(key: string, values: Values = {}): string | undefined {
  const language = currentLanguage();
  const find = (words: Record<string, string> | undefined, locale: string) =>
    (typeof values.count === "number"
      ? (words?.[`${key}_${new Intl.PluralRules(locale).select(values.count)}`] ??
        words?.[`${key}_other`])
      : undefined) ?? words?.[key];
  const text = find(messages.get(language), language) ?? find(messages.get(DEFAULT), DEFAULT);
  return text?.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in values ? String(values[name] ?? "") : whole
  );
}

/** What a window, tab or field is called: the i18n files' label, else the name given. */
export function labelOf(
  row: { i18n_key?: string | null; name?: string | null },
  otherwise = ""
): string {
  const key = row.i18n_key ?? "";
  return (
    labels.get(currentLanguage())?.[key]?.name ??
    labels.get(DEFAULT)?.[key]?.name ??
    (row.name || otherwise)
  );
}
