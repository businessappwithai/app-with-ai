/**
 * Help and description text in other languages: a model's own sentences
 * (`%%translate <language> help:`), and the sentences the application writes
 * around them, shipped as `i18n/<language>/help.json`.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { parseEml } from "../../../../../common/language/cli/src/parser";
import {
  modelHelpSentences,
  readTranslations,
  SHIPPED_LANGUAGES,
  sentences,
  untranslatedHelp,
} from "../../../../../common/language/translations";
import { helpSentences, helpTranslator } from "../../../templates/common/i18n-help";

const root = path.resolve(__dirname, "../../../../..");
const examples = path.join(root, "common/language/examples");
const shipped = path.join(root, "packages/generator/templates/tanstack-start-nestjs/i18n");

const memoryOf = (language: string): Record<string, string> =>
  JSON.parse(fs.readFileSync(path.join(shipped, language, "help.json"), "utf-8"));

const holes = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();

describe("the sentences help is translated by", () => {
  it("are split the same way by the checker and by the running application", () => {
    for (const file of fs.readdirSync(examples).filter((name) => name.endsWith(".eml.mmd"))) {
      const source = fs.readFileSync(path.join(examples, file), "utf-8");
      for (const sentence of modelHelpSentences(source, parseEml(source))) {
        expect(helpSentences(sentence), file).toEqual([sentence]);
      }
    }
    const text = "Kept as history. 4 fields belong to it. “Final” records are locked.";
    expect(sentences(text)).toEqual(helpSentences(text));
    expect(sentences(text)).toHaveLength(3);
  });

  it("do not end at an abbreviation", () => {
    const text = "The label on the door, e.g. STU1. Kept short, i.e. four letters.";
    const expected = ["The label on the door, e.g. STU1.", "Kept short, i.e. four letters."];
    expect(sentences(text)).toEqual(expected);
    expect(helpSentences(text)).toEqual(expected);
  });

  it("leave out what a model writes for a managed column", () => {
    const source = `%%meta languages: es
erDiagram
    Team {
        string id PK
        string name "What the team is called."
        boolean is_active "Clear this to retire a team."
    }
%%entity Team help: A group of users.
`;
    expect([...modelHelpSentences(source, parseEml(source))].sort()).toEqual([
      "A group of users.",
      "What the team is called.",
    ]);
  });
});

describe("help written on several lines", () => {
  it("asks for a translation of every line, not only the last", () => {
    const source = [
      "erDiagram",
      "    Shelf {",
      "        string id PK",
      "        string label",
      "    }",
      "    %%entity Shelf help: Where books stand.",
      "    %%entity Shelf help: One per bay.",
      "    %%field Shelf.label help: What is painted on it.",
      "    %%field Shelf.label help: Read it from the left.",
    ].join("\n");

    expect([...modelHelpSentences(source, parseEml(source))].sort()).toEqual([
      "One per bay.",
      "Read it from the left.",
      "What is painted on it.",
      "Where books stand.",
    ]);
  });
});

describe("%%translate help", () => {
  const source = `%%meta languages: es
%%translate es help: A group of users. => Un grupo de usuarios.
%%translate es help: A group of users. => Un grupo.
%%translate fr help: A group of users. => Un groupe d’utilisateurs.
`;
  const translations = readTranslations(source);

  it("files each sentence under its language", () => {
    expect(translations.help.fr).toEqual({ "A group of users.": "Un groupe d’utilisateurs." });
    expect(
      untranslatedHelp("es", new Set(["A group of users.", "Led by one."]), translations)
    ).toEqual(["Led by one."]);
  });

  it("reports a sentence translated twice and a language that is not declared", () => {
    expect(translations.problems.map((problem) => [problem.line, problem.code])).toEqual([
      [3, "EML690"],
      [4, "EML691"],
    ]);
  });
});

describe("the translator of a dictionary's help", () => {
  const labels: Record<string, string> = {
    Team: "Equipo",
    User: "Usuario",
    Territory: "Territorio",
  };
  const translate = helpTranslator(
    "es",
    {
      "A group of users.": "Un grupo de usuarios.",
      "Every {name} points at {names}.": "Cada {name} apunta a {names}.",
      "It has {n} fields.": "Tiene {n} campos.",
    },
    (english) => labels[english]
  );

  it("joins a model's sentence and the application's own around it", () => {
    expect(translate("A group of users. It has 4 fields.")).toBe(
      "Un grupo de usuarios. Tiene 4 campos."
    );
  });

  it("names the labels inside a pattern in the same language", () => {
    expect(translate("Every Team points at User and Territory.")).toBe(
      "Cada Equipo apunta a Usuario y Territorio."
    );
  });

  it("answers nothing when it can translate none of the text", () => {
    expect(translate("Written by an administrator.")).toBeUndefined();
  });

  it("keeps a sentence it does not know beside the ones it does", () => {
    expect(translate("A group of users. Written by an administrator.")).toBe(
      "Un grupo de usuarios. Written by an administrator."
    );
  });
});

describe("the shipped sentences", () => {
  const keys = Object.keys(memoryOf("es")).sort();

  it.each([...SHIPPED_LANGUAGES])("%s translates the same sentences as the others", (language) => {
    expect(Object.keys(memoryOf(language)).sort()).toEqual(keys);
  });

  it.each([...SHIPPED_LANGUAGES])("%s keeps every placeholder of a pattern", (language) => {
    for (const [english, translated] of Object.entries(memoryOf(language))) {
      expect(translated.trim(), english).not.toBe("");
      expect(holes(translated), english).toEqual(holes(english));
    }
  });
});
