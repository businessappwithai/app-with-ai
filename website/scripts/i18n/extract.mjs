#!/usr/bin/env bun
// Writes translations/source/*.json: every English sentence the site shows, in files
// small enough to translate one at a time. Run after changing a page.

import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";
import { isPage, listPublished, readPage } from "../../plugins/site-pages.mjs";
import { idOf } from "./catalog.mjs";
import { attributeTexts, segments } from "./html.mjs";
import { HOME_NOTE, MEDIA_NOTE, PRIVACY_NOTE, TRANSLATED_STORY_NOTE } from "./notes.mjs";
import { showcaseTexts } from "./showcase-texts.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const OUT = path.join(ROOT, "translations", "source");
const WORDS_PER_FILE = 2500;

const groups = [];
for (const { rel, src } of listPublished(ROOT).filter((f) => isPage(f.rel))) {
  const { head, body } = readPage(path.join(ROOT, src));
  const meta = head.flatMap((t) =>
    t.tag === "title" ? [t.text] : t.tag === "meta" && /^(description|og:title|og:description|twitter:title|twitter:description)$/.test(t.attrs.name ?? t.attrs.property) ? [t.attrs.content] : []
  );
  groups.push([rel, [...meta, ...segments(body).map((s) => s.text), ...attributeTexts(body)]]);
}
for (const group of await showcaseTexts(ROOT)) groups.push(group);

groups.push(["notes", [HOME_NOTE, MEDIA_NOTE, PRIVACY_NOTE, TRANSLATED_STORY_NOTE]]);

// Strings the page scripts insert, kept as a hand-collected list.
const runtime = path.join(OUT, "runtime.json");
if (existsSync(runtime)) groups.push(["scripts", JSON.parse(readFileSync(runtime, "utf8"))]);

mkdirSync(OUT, { recursive: true });
for (const f of readdirSync(OUT)) if (/^\d+\.json$/.test(f)) rmSync(path.join(OUT, f));

const seen = new Set();
let file = {};
let count = 0;
let n = 0;
let total = 0;
const flush = () => {
  if (!count) return;
  writeFileSync(path.join(OUT, `${String(++n).padStart(2, "0")}.json`), `${JSON.stringify(file, null, 1)}\n`);
  file = {};
  count = 0;
};
for (const [, texts] of groups) {
  for (const text of texts) {
    const id = idOf(text);
    if (seen.has(id)) continue;
    seen.add(id);
    const size = text.split(/\s+/).length;
    if (count && count + size > WORDS_PER_FILE) flush();
    file[id] = text;
    count += size;
    total += size;
  }
}
flush();
console.log(`${seen.size} strings, ${total} words, ${n} files`);
