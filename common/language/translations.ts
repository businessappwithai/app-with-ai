/**
 * The languages a model's application is translated into, and what the model
 * calls its labels in each. One reading, for the checker and the generator.
 *
 *     %%meta languages: es, ar
 *     %%translate es: Purchase Order = Pedido de compra | Pedidos de compra
 *     %%translate es: Due On = Fecha de vencimiento
 *
 * A translation is filed under the English label, so one line covers every
 * window, field, list value, category, section and status that carries the word.
 * The part after `|` is the plural, for a label that heads a list.
 */

import { parseSectionDirectives } from "./sections";

/** English label → its name, or its name and plural. */
export type LabelTranslations = Record<string, string | [name: string, plural: string]>;

export interface TranslationProblem {
  /** 1-based line of the source. */
  line: number;
  code: "EML690" | "EML691";
  message: string;
}

export interface ModelTranslations {
  /** Declared by `%%meta languages:`, `en` left out, in the order written. */
  languages: string[];
  labels: Record<string, LabelTranslations>;
  problems: TranslationProblem[];
}

/** A language tag: `es`, `zh`, `pt-BR`, `zh-Hant`. */
const LANGUAGE = /^[a-z]{2,3}(-[A-Za-z]{2}|-[A-Z][a-z]{3})?$/;

const DIRECTIVE = /^\s*%%translate\b(.*)$/;
const DECLARED = /^\s*%%meta\s+languages\s*:\s*(.*)$/;

/**
 * Words every application shows that no model writes: the administrative
 * windows, the managed columns, the generated sections and Reopen. Shipped
 * languages already have them.
 */
export const SYSTEM_LABELS: readonly string[] = [
  "Automations",
  "Audit Log",
  "Table and Column",
  "Window, Tab and Field",
  "User",
  "Role",
  "System Configuration",
  "Access Controls",
  "Active",
  "Created By",
  "Created Date",
  "Updated By",
  "Updated Date",
  "Highlights",
  "General",
  "Details",
  "System",
  "Other",
  "Reopen",
];

/** The columns a form names itself, whatever the model declares. */
const MANAGED_COLUMNS = new Set([
  "is_active",
  "created_by",
  "created_at",
  "updated_by",
  "updated_at",
]);

/** The languages the generator ships `labels.json` for. */
export const SHIPPED_LANGUAGES: readonly string[] = ["ar", "es", "fr", "hi", "zh"];

/** The parts of a parsed model that become labels. */
export interface LabelledModel {
  entities: Array<{
    name: string;
    label?: string;
    attributes: Array<{ name: string; isForeignKey: boolean }>;
  }>;
  enums: Array<{ values: string[]; labels?: Record<string, string> }>;
  workflows: Array<{
    entity?: string;
    kind: string;
    transitions: Array<{ from: string; to: string }>;
  }>;
}

/** `KYCRecord`, `kyc_record` → "KYC Record", as a generated window spells a name. */
function displayName(name: string): string {
  return name
    .replace(/[_\s-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => (/^[A-Z0-9]+$/.test(word) ? word : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(" ");
}

/** The English labels this model gives its application, `SYSTEM_LABELS` left out. */
export function modelLabels(source: string, model: LabelledModel): Set<string> {
  const labels = new Set<string>();
  const squash = (name: string) => name.toLowerCase().replace(/_/g, "");
  const declared = new Map(model.entities.map((entity) => [squash(entity.name), entity.name]));
  for (const entity of model.entities) {
    labels.add(entity.label ?? displayName(entity.name));
    for (const column of entity.attributes) {
      // A managed column is shown under the system's word for it (`SYSTEM_LABELS`).
      if (MANAGED_COLUMNS.has(column.name)) continue;
      const reference =
        column.isForeignKey && column.name.endsWith("_id") && !column.name.endsWith("_by_id");
      const stem = reference ? column.name.slice(0, -"_id".length) : column.name;
      labels.add(displayName((reference && declared.get(squash(stem))) || stem));
    }
  }
  for (const list of model.enums) {
    for (const value of list.values) {
      labels.add(
        list.labels?.[value] ??
          value
            .split("_")
            .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
            .join(" ")
      );
    }
  }
  for (const flow of model.workflows) {
    if (flow.kind !== "state" || !flow.entity) continue;
    const states = flow.transitions.flatMap((edge) => [edge.from, edge.to]);
    for (const state of [...states, "draft", "error"]) {
      if (state === "[*]") continue;
      const words = state.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
      const text = words === words.toUpperCase() ? words.toLowerCase() : words;
      labels.add(text.charAt(0).toUpperCase() + text.slice(1));
    }
  }
  for (const match of source.matchAll(/^\s*%%category\s.*?\bname:\s*([^;\n]+)/gm)) {
    labels.add(match[1]!.trim());
  }
  for (const { name } of parseSectionDirectives(source)) {
    if (name) labels.add(name);
  }
  for (const system of SYSTEM_LABELS) {
    // An entity of the model may share a word with the system: it stays the model's.
    if (!model.entities.some((entity) => displayName(entity.name) === system)) {
      labels.delete(system);
    } else {
      labels.add(`${system} Management`);
    }
  }
  return labels;
}

/** The model's labels with no translation into `language`, in the order the model gives them. */
export function untranslatedLabels(
  language: string,
  required: Set<string>,
  translations: ModelTranslations
): string[] {
  const known = translations.labels[language] ?? {};
  const all = SHIPPED_LANGUAGES.includes(language) ? required : [...required, ...SYSTEM_LABELS];
  return [...new Set(all)].filter((label) => !(label in known));
}

export function readTranslations(source: string): ModelTranslations {
  const languages: string[] = [];
  const labels: Record<string, LabelTranslations> = {};
  const problems: TranslationProblem[] = [];
  const written: Array<{ line: number; language: string }> = [];
  const bad = (line: number, message: string) => problems.push({ line, code: "EML690", message });

  for (const [index, text] of source.split("\n").entries()) {
    const line = index + 1;
    const declared = DECLARED.exec(text);
    if (declared) {
      for (const tag of declared[1]!.split(",").map((part) => part.trim())) {
        if (!LANGUAGE.test(tag)) bad(line, `"${tag}" is not a language tag.`);
        else if (tag !== "en" && !languages.includes(tag)) languages.push(tag);
      }
      continue;
    }
    const directive = DIRECTIVE.exec(text);
    if (!directive) continue;
    const parts = /^\s+([A-Za-z-]+)\s*:\s*([^=]+?)\s*=\s*(.+?)\s*$/.exec(directive[1]!);
    if (!parts) {
      bad(line, "Syntax: %%translate <language>: <English label> = <translation> | <plural>");
      continue;
    }
    const [, language = "", label = "", value = ""] = parts;
    const [name = "", plural, ...more] = value.split("|").map((part) => part.trim());
    if (!LANGUAGE.test(language) || !name || plural === "" || more.length > 0) {
      bad(line, `"${value}" is not a translation, or "${language}" is not a language tag.`);
      continue;
    }
    labels[language] ??= {};
    const known = labels[language]!;
    if (label in known) bad(line, `"${label}" is translated into ${language} twice.`);
    known[label] = plural ? [name, plural] : name;
    written.push({ line, language });
  }

  for (const { line, language } of written) {
    if (!languages.includes(language)) {
      problems.push({
        line,
        code: "EML691",
        message: `"${language}" is not in %%meta languages, so this translation is not generated.`,
      });
    }
  }
  return { languages, labels, problems };
}
