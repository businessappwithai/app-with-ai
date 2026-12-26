/**
 * Every language shipped with the templates says everything English says: each
 * screen and API message, in each plural form the language has, with no
 * placeholder the English does not supply; and a label for every window, tab,
 * field, category, status and list value of the published models.
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { generatedErrorMessages } from "../../logging/generated-spec";
import { parseModel } from "../../pipeline/parse-model";
import {
  type LabelCatalogue,
  type MessageCatalogue,
  neededKeys,
  parseMessages,
  placeholders,
} from "../catalogue";
import { modelCatalogue } from "../model-catalogue";
import { type LabelMemory, translateLabels, translationSources } from "../shipped";

const TEMPLATES = path.resolve(import.meta.dirname, "../../../templates/tanstack-start-nestjs");
const SHIPPED = path.join(TEMPLATES, "i18n");
const EXAMPLES = path.resolve(import.meta.dirname, "../../../../../common/language/examples");

/** The models the ready-to-run applications are generated from. */
const PUBLISHED = [
  "airport-management-system",
  "car-wash-management-system",
  "construction-enterprise-management",
  "crm",
  "dance-studio",
  "drug-discovery",
  "education-management-system",
  "enterprise-sales-crm",
  "enterprise-service-management-system",
  "hospital-management-system",
  "investment-planning-wealth-management-system",
  "manufacturing-cloud-management",
  "shipping-management-system",
  "unified-education-management-system",
];

const read = (file: string): string => readFileSync(file, "utf-8");
const locales = readdirSync(SHIPPED).sort();

const EDITORS = path.resolve(import.meta.dirname, "../../../../editors/src/i18n/en.json");

const english = {
  ui: {
    ...parseMessages(read(path.join(TEMPLATES, "frontend/src/i18n/ui.en.json"))),
    // Served with the screens' words, as generate-application.ts writes them.
    ...Object.fromEntries(
      Object.entries(parseMessages(read(EDITORS))).map(([key, text]) => [`editors.${key}`, text])
    ),
  } as MessageCatalogue,
  api: {
    ...parseMessages(read(path.join(TEMPLATES, "backend/src/common/api.en.json"))),
    ...generatedErrorMessages(),
  } as MessageCatalogue,
};

/** Forms a sentence may word without saying the number: "no rows", "two rows". */
const WITHOUT_A_NUMBER = /_(zero|one|two)$/;

describe("the shipped languages", () => {
  it("are Arabic, Chinese, Hindi and Spanish", () => {
    expect(locales).toEqual(["ar", "es", "fr", "hi", "zh"]);
  });

  for (const locale of locales) {
    const forms = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;

    for (const file of ["ui", "api"] as const) {
      it(`${locale}: ${file}.json has every text in every plural form`, () => {
        const translated = parseMessages(read(path.join(SHIPPED, locale, `${file}.json`)));
        const needed = neededKeys(english[file], forms);
        expect([...needed.keys()].filter((key) => !(key in translated))).toEqual([]);

        const wrong: string[] = [];
        for (const [key, text] of needed) {
          const own = translated[key];
          if (!own) continue;
          const given = placeholders(text);
          const said = placeholders(own);
          if (said.some((name) => !given.includes(name))) wrong.push(`${key}: unknown ${said}`);
          // The number may be worded away only where the form itself says it.
          const lost = given.filter((name) => !said.includes(name));
          if (
            lost.length &&
            !(WITHOUT_A_NUMBER.test(key) && lost.every((n) => n === "count" || n === "fields"))
          ) {
            wrong.push(`${key}: lost ${lost}`);
          }
        }
        expect(wrong).toEqual([]);
      });
    }

    it(`${locale}: every label of the published models is translated`, () => {
      const memory = JSON.parse(read(path.join(SHIPPED, locale, "labels.json"))) as LabelMemory;
      const missing = new Set<string>();
      for (const name of PUBLISHED) {
        const source = modelCatalogue(parseModel(read(path.join(EXAMPLES, `${name}.eml.mmd`))));
        const translated = translateLabels(source, memory);
        for (const [key, entry] of Object.entries(source)) {
          const own = translated[key];
          if (!own?.name.trim() || (entry.plural !== undefined && !own.plural?.trim())) {
            missing.add(entry.name);
          }
        }
      }
      expect([...missing]).toEqual([]);
    }, 60_000);
  }
});

describe("translateLabels", () => {
  const source: LabelCatalogue = {
    "window.a": { name: "Order", plural: "Orders" },
    "field.a.note": { name: "Note" },
    "field.a.other": { name: "Sprocket" },
  };

  it("leaves out a label it does not know, so the application shows its English", () => {
    const translated = translateLabels(source, { Order: ["Pedido", "Pedidos"], Note: "Nota" });
    expect(translated).toEqual({
      "window.a": { name: "Pedido", plural: "Pedidos" },
      "field.a.note": { name: "Nota" },
    });
  });

  it("uses the one form as the plural where the language has no other", () => {
    expect(translateLabels(source, { Order: "订单" })["window.a"]).toEqual({
      name: "订单",
      plural: "订单",
    });
  });
});

describe("translationSources", () => {
  it("records the English each translation was made from", () => {
    const sources = translationSources(
      {
        dictionary: { "window.a": { name: "Order", plural: "Orders" } },
        ui: { "x.n_one": "1 row", "x.n_other": "{count} rows" },
        api: {},
      },
      {
        dictionary: { "window.a": { name: "طلب", plural: "طلبات" } },
        ui: { "x.n_one": "صف", "x.n_few": "{count} صفوف" },
        api: {},
      }
    );
    expect(sources).toEqual({
      "dictionary:window.a": "Order\nOrders",
      "ui:x.n_one": "1 row",
      "ui:x.n_few": "{count} rows",
    });
  });
});
