/**
 * The words of a generated application's screens are in `ui.json` and those of
 * its API in `api.json`, so that another language can say them. A key nobody
 * wrote shows as a key; one nobody asks for is work for a translator and nothing
 * on a screen.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { placeholders } from "../../i18n/catalogue";
import { generatedErrorMessages } from "../../logging/generated-spec";

const ROOT = join(import.meta.dirname, "../../../templates/tanstack-start-nestjs");

function sources(directory: string, skip: RegExp): Array<[string, string]> {
  return readdirSync(join(ROOT, directory), { recursive: true, encoding: "utf-8" })
    .filter((file) => /\.tsx?(\.hbs)?$/.test(file) && !skip.test(file))
    .map((file) => [file, readFileSync(join(ROOT, directory, file), "utf-8")]);
}

const words = (path: string): Record<string, string> =>
  JSON.parse(readFileSync(join(ROOT, path), "utf-8"));
const whole = (key: string) => key.replace(/_(one|other)$/, "");

// The editors are packages/editors, shared with the modelling tool, and keep their own words.
// routes/admin/fields.tsx is written into no application.
const screens = sources("frontend/src", /^editors\/|^routes\/admin\/fields\.tsx$/);
const api = sources("backend/src", /^$/).map(([file, text]): [string, string] => [
  file,
  text.replace(/\/\*[\s\S]*?\*\//g, ""),
]);
const ui = words("frontend/src/i18n/ui.en.json");
const messages = words("backend/src/common/api.en.json");

/** Keys as they are asked for. A key is a string literal of its file's own shape, wherever it is written. */
function asked(files: Array<[string, string]>, known: Record<string, string>): Set<string> {
  const found = new Set<string>();
  const all = new Set(Object.keys(known).map(whole));
  for (const [, text] of files) {
    for (const [, key] of text.matchAll(/["'`]([A-Za-z0-9]+\.[A-Za-z0-9_]+)["'`]/g)) {
      if (all.has(key!)) found.add(key!);
    }
  }
  return found;
}

function unknown(files: Array<[string, string]>, call: RegExp, known: Record<string, string>) {
  const all = new Set(Object.keys(known).map(whole));
  return files.flatMap(([file, text]) =>
    [...text.matchAll(call)].filter(([, key]) => !all.has(key!)).map(([, key]) => `${file}: ${key}`)
  );
}

describe("the words of the screens", () => {
  it("every key a screen asks for is in ui.en.json, and every key there is asked for", () => {
    expect(unknown(screens, /\b(?:t|rich)\(\s*["'`]([A-Za-z0-9]+\.[^"'`]+)["'`]/g, ui)).toEqual([]);
    const used = asked(screens, ui);
    expect([...new Set(Object.keys(ui).map(whole))].filter((key) => !used.has(key))).toEqual([]);
  });

  it("no screen has a text of its own", () => {
    const own = screens
      .filter(([file]) => file.endsWith(".tsx") || file.endsWith(".tsx.hbs"))
      .flatMap(([file, source]) => {
        const text = source.replace(/\{?\/\*[\s\S]*?\*\/\}?/g, "").replace(/^\s*\/\/.*$/gm, "");
        const drawn = [
          ...text.matchAll(/<\/?[a-zA-Z][^<>{}=]*>\s*([A-Z][a-z]+(?: [a-z]+)*)\s*<\//g),
        ];
        const named = [
          ...text.matchAll(/\s(?:title|placeholder|aria-label|label|alt)="([A-Z][a-z]+[^"]*)"/g),
          ...text.matchAll(/\s(?:aria-label|title)="([a-z][^"]*)"/g),
          // A breadcrumb or a menu entry handed to a component as an object, a fallback included.
          ...text.matchAll(
            /\blabel:[^,}\n]*?["']([A-Z][A-Za-z]*(?: [A-Za-z&]+)*(?:…|\.\.\.)?)["']/g
          ),
        ].filter(([, found]) => found !== "FlaskConical"); // the name of an icon, not a word
        return [...drawn, ...named].map(([, found]) => `${file}: ${found}`);
      });
    expect(own).toEqual([]);
  });

  it("a text's forms for one and for more go together", () => {
    for (const all of [ui, messages]) {
      for (const key of Object.keys(all)) {
        if (key.endsWith("_one")) expect(all).toHaveProperty([key.replace(/one$/, "other")]);
      }
    }
  });
});

describe("the API's messages", () => {
  it("every message asked for is in api.en.json, and every one there is asked for", () => {
    expect(unknown(api, /\bsay\(\s*["']([^"']+)["']/g, messages)).toEqual([]);
    const used = asked(api, messages);
    // classify.ts makes these from the driver's error, so that it needs no request to be tested.
    const classify = api.find(([file]) => file === "common/errors/classify.ts")![1];
    for (const [, key] of classify.matchAll(/of\([^,]+, '[A-Z_]+', '(\w+)'/g)) {
      used.add(`database.${key}`);
    }
    expect([...new Set(Object.keys(messages).map(whole))].filter((key) => !used.has(key))).toEqual(
      []
    );
  });

  it("gives every placeholder a value", () => {
    const wrong: string[] = [];
    for (const [file, text] of api) {
      for (const [, key, values] of text.matchAll(
        /\bsay\(\s*["']([^"']+)["'](?:,\s*\{([\s\S]*?)\}\s*\))?/g
      )) {
        const source = messages[key!] ?? messages[`${key}_other`] ?? "";
        for (const name of placeholders(source)) {
          // `...ran` in the save pipeline carries the counts.
          if (
            !values?.includes("...") &&
            !new RegExp(`\\b${name}\\b`).test(values ?? "") &&
            !/, (?:ran|subject)\)/.test(text)
          ) {
            wrong.push(`${file}: ${key} has no ${name}`);
          }
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it("carries the error catalogue's own", () => {
    expect(generatedErrorMessages()["error.NOT_FOUND"]).toBe("Not found.");
  });
});
