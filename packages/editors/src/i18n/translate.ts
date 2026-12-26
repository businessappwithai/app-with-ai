/**
 * The words of the rule and workflow editors: `en.json` beside this file, the
 * default language. A host that has another language hands its words to
 * `setEditorWords` and draws again; one that does not shows English.
 *
 * Call `tr` while drawing, never while a module loads: a word read then stays
 * English. A constant that holds words holds getters.
 */

import { createElement, Fragment, type ReactNode } from "react";
import english from "./en.json";

type Whole<K> = K extends `${infer Base}_one` | `${infer Base}_other` ? Base : K;

/** A key of en.json. One with `_one` and `_other` forms is asked for without them, with a `count`. */
export type EditorKey = Whole<keyof typeof english>;
export type EditorWords = Record<string, string>;
type Values = Record<string, string | number | null | undefined>;

let words: EditorWords = english;
let language = "en";

/**
 * Use another language's words from now on. A text it does not have stays
 * English. Answers whether any word changed, so a host knows to draw again.
 */
export function setEditorWords(next: string, translated: EditorWords): boolean {
  const before = words;
  language = next;
  words = { ...english, ...translated };
  const keys = Object.keys(words);
  return (
    keys.length !== Object.keys(before).length || keys.some((key) => words[key] !== before[key])
  );
}

function find(key: string, count: unknown): string {
  if (typeof count === "number") {
    const form = new Intl.PluralRules(language).select(count);
    const text = words[`${key}_${form}`] ?? words[`${key}_other`];
    if (text !== undefined) return text;
  }
  return words[key] ?? key;
}

/** The words for a key, with `{name}` replaced by `values.name`. */
export function tr(key: EditorKey, values: Values = {}): string {
  return find(key, values.count).replace(/\{(\w+)\}/g, (whole, name: string) => {
    if (!(name in values)) return whole;
    const value = values[name];
    if (name === "count" && typeof value === "number") return value.toLocaleString(language);
    return value === null || value === undefined ? "" : String(value);
  });
}

/** `tr` for a sentence with something drawn inside it, such as a name in bold. */
export function trRich(key: EditorKey, parts: Record<string, ReactNode>): ReactNode {
  const pieces = find(key, parts.count).split(/\{(\w+)\}/);
  return createElement(
    Fragment,
    null,
    ...pieces.map((piece, index) => (index % 2 === 0 ? piece : (parts[piece] ?? `{${piece}}`)))
  );
}
