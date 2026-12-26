// The languages the site is published in, and their translations.
// translations/source/*.json holds {id: English}; translations/<lang>/*.json holds
// {id: translation}. The id is a hash of the English, so an edited sentence is
// untranslated (and shown in English) until it is translated again.

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { LANGUAGES, TRANSLATED } from "./languages.mjs";

export { LANGUAGES, TRANSLATED };

export const idOf = (english) => createHash("sha1").update(english).digest("hex").slice(0, 10);

export function readDir(dir) {
  if (!existsSync(dir)) return {};
  return Object.assign(
    {},
    ...readdirSync(dir)
      .filter((f) => f.endsWith(".json") && f !== "runtime.json")
      .sort()
      .map((f) => JSON.parse(readFileSync(path.join(dir, f), "utf8")))
  );
}

/** (english) => translation | undefined */
export function translator(root, lang) {
  const catalog = readDir(path.join(root, "translations", lang));
  return (english) => catalog[idOf(english)];
}
