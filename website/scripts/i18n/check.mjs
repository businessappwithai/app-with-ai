#!/usr/bin/env bun
// Holds each language to the English: every string translated, every placeholder kept.
//   bun website/scripts/i18n/check.mjs [lang …]

import path from "node:path";
import { TRANSLATED, idOf, readDir } from "./catalog.mjs";
import { fits } from "./html.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const source = readDir(path.join(ROOT, "translations", "source"));
const wanted = process.argv.slice(2);
let failed = false;
for (const { code } of TRANSLATED.filter((l) => !wanted.length || wanted.includes(l.code))) {
  const catalog = readDir(path.join(ROOT, "translations", code));
  const missing = [];
  const broken = [];
  for (const [id, english] of Object.entries(source)) {
    if (id !== idOf(english)) broken.push(`${id}: source id does not match its text`);
    const t = catalog[id];
    if (typeof t !== "string" || !t.trim()) missing.push(id);
    else if (!fits(english, t) || (english.match(/\{\d\}/g) ?? []).sort().join() !== (t.match(/\{\d\}/g) ?? []).sort().join()) broken.push(`${id}: placeholders differ\n    en ${english}\n    ${code} ${t}`);
  }
  console.log(`${code}: ${Object.keys(source).length - missing.length}/${Object.keys(source).length} translated, ${broken.length} broken`);
  if (missing.length) console.log(`  missing: ${missing.slice(0, 15).join(" ")}${missing.length > 15 ? " …" : ""}`);
  for (const b of broken.slice(0, 20)) console.log(`  ${b}`);
  failed ||= missing.length > 0 || broken.length > 0;
}
process.exit(failed ? 1 : 0);
