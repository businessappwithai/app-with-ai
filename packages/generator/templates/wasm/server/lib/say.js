/**
 * What the API says to a person: a key of `server/words.en.js` and its values.
 *
 * A phrase is English wherever it is turned into text — an error's message, a
 * log, a row of the audit trail — and `inLanguage` turns a whole answer into the
 * language its request asked for, once, on the way out (server/index.js). So a
 * route says what happened and never has to know who is reading.
 *
 * A value may be another phrase, or a `label`: what a field or window is called.
 */

import english from "../words.en.js";

const NO_WORDS = { locale: "en", messages: {}, labels: {} };

class Phrase {
  constructor(key, values) {
    this.key = key;
    this.values = values;
  }

  in(speaker) {
    const { count } = this.values;
    const find = (words, locale) =>
      (typeof count === "number"
        ? (words[`${this.key}_${new Intl.PluralRules(locale).select(count)}`] ?? words[`${this.key}_other`])
        : undefined) ?? words[this.key];
    const text = find(speaker.messages, speaker.locale) ?? find(english, "en") ?? this.key;
    return text.replace(/\{(\w+)\}/g, (whole, name) =>
      name in this.values ? String(inLanguage(this.values[name], speaker) ?? "") : whole
    );
  }

  toString() {
    return this.in(NO_WORDS);
  }

  toJSON() {
    return this.toString();
  }
}

class Label {
  constructor(key, name) {
    this.key = key;
    this.name = name;
  }

  in(speaker) {
    return speaker.labels[this.key] ?? this.name;
  }

  toString() {
    return String(this.name);
  }

  toJSON() {
    return this.toString();
  }
}

export const say = (key, values = {}) => new Phrase(key, values);

/** What a row of the dictionary is called, by its key, else by the name given. */
export const label = (key, name) => new Label(key, name);

/** `value` with every phrase and label in it said in the speaker's language. */
export function inLanguage(value, speaker) {
  if (value instanceof Phrase || value instanceof Label) return value.in(speaker);
  if (Array.isArray(value)) return value.map((item) => inLanguage(item, speaker));
  if (value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, inLanguage(item, speaker)]));
  }
  return value;
}

/** The names in braces a text has: `{count} rows` → `count`. */
export function placeholders(text) {
  return [...new Set([...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]))];
}
