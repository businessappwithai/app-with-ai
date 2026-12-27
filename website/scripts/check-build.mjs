#!/usr/bin/env bun
// Holds the Docusaurus build to the site it replaced. Run after `bun run build`.
//
//   1. Every page is served at its own path with its <body> exactly as
//      written — so the scripts that drive a page by id, and every claim the
//      other checks read off the source, describe what is deployed.
//   2. Every published file that is not a page — assets/, the validators, the
//      models, llms.txt and its chunks, guide/source/ — is in the build, byte for
//      byte. These are URLs language models and old links were given.
//   3. No page is served at a second path that breaks its relative links:
//      /guide/ must not also be written as guide.html.
//   4. The Google tag is the first thing in every built page's <head>, as it
//      is in every page's source.
//
// Node only, no dependencies: it reads the plugin's own list of what is
// published, so the two cannot disagree about it.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GOOGLE_TAG, isPage, listPublished } from "../plugins/site-pages.mjs";
import { TRANSLATED } from "./i18n/languages.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUILD = path.join(ROOT, "build");

let failed = 0;
const held = (cond, label) => {
  if (!cond) failed++;
  console.log(`${cond ? "ok  " : "FAIL"} ${label}`);
};

if (!existsSync(BUILD)) {
  console.error("No build/ — run `bun run build` first.");
  process.exit(2);
}

const published = listPublished(ROOT);
const pages = published.filter((f) => isPage(f.rel));

console.log("1. Pages");
for (const { rel, src } of pages) {
  const built = path.join(BUILD, rel);
  const body = readFileSync(path.join(ROOT, src), "utf8").match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1];
  // The one thing the build adds to a body is the language picker.
  const served = existsSync(built) ? readFileSync(built, "utf8").replace(/<!--lang-->[\s\S]*?<!--\/lang-->/g, "") : "";
  held(body !== undefined && served.includes(body),
    `${rel} is served at /${rel === "index.html" ? "" : rel} with its body unchanged`);
}

console.log("\n2. Every other published file");
const files = published.filter((f) => !isPage(f.rel));
for (const { rel, src } of files) {
  const built = path.join(BUILD, rel);
  if (!existsSync(built) || !readFileSync(built).equals(readFileSync(path.join(ROOT, src)))) {
    held(false, `${rel} is in the build byte for byte`);
  }
}
held(files.length > 0, `${files.length} files copied byte for byte`);

console.log("\n3. No page at a second path");
for (const rel of pages.map((f) => f.rel).filter((f) => f.endsWith("/index.html"))) {
  const stray = `${rel.slice(0, -"/index.html".length)}.html`;
  held(!existsSync(path.join(BUILD, stray)), `${stray} is not written beside ${rel}`);
}

console.log("\n4. The Google tag opens every <head>");
// Docusaurus's template engine drops each line's indentation and blank lines,
// so the tag is compared line by line with that whitespace set aside.
const lines = (text) => text.split("\n").map((line) => line.trim()).filter(Boolean);
const tagLines = lines(GOOGLE_TAG);
for (const { rel } of pages) {
  const built = path.join(BUILD, rel);
  const head = existsSync(built) ? readFileSync(built, "utf8").match(/<head[^>]*>([\s\S]*?)<\/head>/i)?.[1] : undefined;
  const opening = head === undefined ? [] : lines(head).slice(0, tagLines.length);
  held(opening.join("\n") === tagLines.join("\n"), `${rel}: the Google tag is the first thing in <head>`);
}

console.log("\n5. The showcases, written as Docusaurus pages");
for (const [base, chapters] of [
  ["showcase", "chapters.json"],
  ["showcase/crm", "crm-chapters.json"],
  ["showcase/manufacturing", "manufacturing-chapters.json"],
  ["showcase/construction", "construction-chapters.json"],
]) {
  const slugs = JSON.parse(
    readFileSync(new URL(`../src/showcase/${chapters}`, import.meta.url), "utf8")
  ).flatMap((c) => c.pages.map(([slug]) => slug));
  for (const slug of ["overview", ...slugs]) {
    const rel = `${base}/${slug}.html`;
    const built = path.join(BUILD, rel);
    const html = existsSync(built) ? readFileSync(built, "utf8") : "";
    const head = html.match(/<head[^>]*>([\s\S]*?)<\/head>/i)?.[1] ?? "";
    const pictures = [...html.matchAll(/showcase-img\/(?:(?:crm|manufacturing|construction)\/)?(?:(?:zh|hi|es|fr|ar)\/)?[\w-]+\.webp/g)].map((m) => m[0]);
    held(
      lines(head).slice(0, tagLines.length).join("\n") === tagLines.join("\n") &&
        pictures.length > 0 &&
        pictures.every((p) => existsSync(path.join(BUILD, p))),
      `${rel} is built, carries the Google tag and has every picture it names`
    );
  }
}

console.log("\n6. The other languages");
for (const { code } of TRANSLATED) {
  const unpictured = pages
    .filter(({ rel }) => rel.startsWith("showcase/") && existsSync(path.join(BUILD, code, rel)))
    .flatMap(({ rel }) => [...readFileSync(path.join(BUILD, code, rel), "utf8").matchAll(/showcase-img\/[\w/-]+\.webp/g)].map((m) => m[0]))
    .filter((picture) => !existsSync(path.join(BUILD, picture)));
  held(unpictured.length === 0, `/${code}/ showcases have every picture they name${unpictured.length ? `: missing ${unpictured[0]}` : ""}`);
  const missing = pages.filter(({ rel }) => !existsSync(path.join(BUILD, code, rel)));
  held(missing.length === 0, `/${code}/ has every page${missing.length ? `: missing ${missing[0].rel}` : ""}`);
}

console.log(`\n${failed === 0 ? "OK — the build serves the site unchanged." : `${failed} check(s) failed.`}`);
process.exit(failed === 0 ? 0 : 1);
