/**
 * The languages every application is generated with.
 *
 * `templates/tanstack-start-nestjs/i18n/<language>/` holds `ui.json` and
 * `api.json`, the screens' and the API's words key by key, and `labels.json`,
 * what a model's English label is called: the labels of a new model that uses a
 * word already translated are translated too. A text with no translation is
 * left out, and the application shows its English.
 */

import type { LabelCatalogue, MessageCatalogue } from "./catalogue";

/** English label → its name, or its name and plural. */
export type LabelMemory = Record<string, string | [name: string, plural: string]>;

export function translateLabels(english: LabelCatalogue, memory: LabelMemory): LabelCatalogue {
  const out: LabelCatalogue = {};
  for (const [key, entry] of Object.entries(english)) {
    const known = memory[entry.name];
    if (!known) continue;
    const [name, plural] = typeof known === "string" ? [known, known] : known;
    out[key] = entry.plural === undefined ? { name } : { name, plural };
  }
  return out;
}

/**
 * The English each translation was made from, as the running application records
 * it (`i18n/<language>/source.json`), so that a later change of the English is
 * marked in Admin → Translations.
 */
export function translationSources(
  english: { dictionary: LabelCatalogue; ui: MessageCatalogue; api: MessageCatalogue },
  translated: { dictionary: LabelCatalogue; ui: MessageCatalogue; api: MessageCatalogue }
): MessageCatalogue {
  const out: MessageCatalogue = {};
  for (const key of Object.keys(translated.dictionary)) {
    const source = english.dictionary[key];
    if (!source) continue;
    out[`dictionary:${key}`] = source.plural ? `${source.name}\n${source.plural}` : source.name;
  }
  for (const file of ["ui", "api"] as const) {
    for (const key of Object.keys(translated[file])) {
      // A form English does not have (`_few`) was translated from its `_other`.
      const text = english[file][key] ?? english[file][key.replace(/_[a-z]+$/, "_other")];
      if (text) out[`${file}:${key}`] = text;
    }
  }
  return out;
}
