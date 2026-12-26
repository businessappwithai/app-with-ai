import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { parseEml } from "../../../../../common/language/cli/src/parser";
import {
  modelLabels,
  SHIPPED_LANGUAGES,
  SYSTEM_LABELS,
} from "../../../../../common/language/translations";
import { parseModel } from "../../pipeline/parse-model";
import { modelCatalogue } from "../model-catalogue";

const root = path.resolve(__dirname, "../../../../..");
const examples = path.join(root, "common/language/examples");
const shipped = path.join(root, "packages/generator/templates/tanstack-start-nestjs/i18n");

describe("the labels the checker asks a model to translate", () => {
  it("covers every label the application is generated with", () => {
    const missing: string[] = [];
    for (const file of fs.readdirSync(examples).filter((name) => name.endsWith(".eml.mmd"))) {
      const source = fs.readFileSync(path.join(examples, file), "utf-8");
      const required = modelLabels(source, parseEml(source));
      for (const entry of Object.values(modelCatalogue(parseModel(source)))) {
        if (!required.has(entry.name) && !SYSTEM_LABELS.includes(entry.name)) {
          missing.push(`${file}: ${entry.name}`);
        }
      }
    }
    expect([...new Set(missing)]).toEqual([]);
  });

  it("names the languages that are shipped", () => {
    expect([...SHIPPED_LANGUAGES]).toEqual(
      fs
        .readdirSync(shipped)
        .filter((name) => fs.statSync(path.join(shipped, name)).isDirectory())
        .sort()
    );
  });
});
