/**
 * What a window, tab, field, section, list value and status is called.
 *
 * A label is found by its key, in the language on screen. The Application
 * Dictionary's rows are what the English labels are written from, and no screen
 * reads a name from there: a key with no label shows as the key, and says so once
 * in the console, rather than as a name nobody can translate.
 */

import { api } from "./api.js";
import { language } from "./translate.js";

let entries = {};
const missed = new Set();

/** Every label this person's screens show. Loaded with the model, after signing in. */
export async function loadLabels() {
  entries = (await api.get(`/i18n/${encodeURIComponent(language())}/dictionary`)).entries;
}

function find(key) {
  const entry = entries[key];
  if (!entry && !missed.has(key)) {
    missed.add(key);
    console.warn(`No label for "${key}".`);
  }
  return entry;
}

/** The label for a key. `code` is shown for something that has no key at all. */
export const labelOf = (key, code = "") => (key ? (find(key)?.name ?? key) : code);

/** The label for more than one: "Accounts". */
export function pluralOf(key, code = "") {
  if (!key) return code;
  const entry = find(key);
  return entry?.plural ?? entry?.name ?? key;
}

/** Fields as the API gives them, called what their labels say. */
export const labelled = (fields) =>
  fields.map((field) => ({
    ...field,
    name: labelOf(field.i18n_key, field.column_name),
    group_name: field.group_name && labelOf(field.group_i18n_key, field.group_name),
  }));

/** One of a list's values, or a status. Any other value is null. */
export function valueLabel(field, value) {
  const key = field?.value_keys?.[value];
  return key ? labelOf(key) : null;
}

/**
 * The model's names for things, as the administrator's screens hold them, put
 * into labels. A name nothing was found for is shown as it is stored: a rule can
 * outlive its entity, and a reader may not be allowed to read it.
 */
export function namesOf(model) {
  const byName = new Map((model.entities || []).map((entity) => [entity.name, entity]));
  const entity = (name) => entries[byName.get(name)?.i18nKey]?.name ?? name;
  return {
    entity,
    status: (name, status) => {
      const stem = String(byName.get(name)?.tableName ?? "").replace(/^bus_/, "");
      return entries[`state.${stem}.${status}`]?.name ?? status;
    },
    /** For a list to choose from: the model's name is the value, the label is read. */
    options: [...byName.keys()]
      .map((name) => ({ value: name, label: entity(name) }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  };
}
