#!/usr/bin/env bun
// Opens every translated page of the built site in Chromium and reports what a reader
// would see wrong: script errors, missing files, sideways scrolling, the wrong
// direction, and English left on the page.
//   bun run build && bun scripts/i18n/visual.mjs [--shots <dir>] [lang …]

import { existsSync, mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { isPage, listPublished } from "../../plugins/site-pages.mjs";
import { LANGUAGES } from "./languages.mjs";

const { chromium } = await import("playwright");

const ROOT = path.resolve(import.meta.dirname, "../..");
const BUILD = path.join(ROOT, "build");
const args = process.argv.slice(2);
const at = args.indexOf("--shots");
const shots = at < 0 ? null : args.splice(at, 2)[1];
const langs = LANGUAGES.map((l) => l.code).filter((c) => !args.length || args.includes(c));

const server = Bun.serve({
  port: 0,
  fetch(request) {
    let file = path.join(BUILD, decodeURIComponent(new URL(request.url).pathname));
    if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, "index.html");
    if (!existsSync(file) && existsSync(`${file}.html`)) file = `${file}.html`;
    return existsSync(file) ? new Response(Bun.file(file)) : new Response("not found", { status: 404 });
  },
});
const origin = `http://localhost:${server.port}`;

const pages = [
  ...listPublished(ROOT).filter((f) => isPage(f.rel)).map((f) => f.rel),
  ...["", "crm/", "manufacturing/", "construction/"].flatMap((d) => [`showcase/${d}overview.html`, `showcase/${d}home.html`]),
  "showcase/beds.html",
];
const SHOT = new Set(["index.html", "features.html", "guide/run-in-browser.html", "try-it-yourself.html", "showcase/beds.html", "privacy.html"]);

// CHROMIUM_PATH points at an installed Chromium when Playwright's own is not there.
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
let problems = 0;
for (const lang of langs) {
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    const context = await browser.newContext({ viewport: { width, height } });
    // Only this build is under test: nothing is fetched from anywhere else.
    await context.route((url) => url.origin !== origin, (route) => route.abort());
    for (const rel of pages) {
      const page = await context.newPage();
      const found = [];
      page.on("pageerror", (e) => found.push(`script error: ${e.message}`));
      page.on("response", (r) => r.status() >= 400 && found.push(`${r.status()} ${new URL(r.url()).pathname}`));
      const url = `${origin}/${lang === "en" ? "" : `${lang}/`}${rel}`;
      await page.goto(url, { waitUntil: "load" });
      await page.waitForTimeout(700);
      const state = await page.evaluate((lang) => {
        const wide = document.documentElement.scrollWidth - innerWidth;
        const left = [];
        if (lang !== "en") {
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
          for (let n = walker.nextNode(); n; n = walker.nextNode()) {
            const el = n.parentElement;
            if (el.closest("pre, code, script, style, svg, textarea, [data-i18n-skip], [translate=no]") || !el.getClientRects().length) continue;
            const text = n.nodeValue.replace(/\s+/g, " ").trim();
            // A run of six English words is a sentence nobody translated (a quoted label
            // of the application in the screenshots is shorter).
            if (/(?<!\p{L})(the|and|with|your|this|that|from|for|are|you)(?!\p{L})/iu.test(text) && /(?<!\p{L})[A-Za-z][A-Za-z'’]*([ ,]+[A-Za-z][A-Za-z'’]*){5}(?!\p{L})/u.test(text)) left.push(text.slice(0, 90));
          }
        }
        return { wide, left, dir: document.documentElement.dir, lang: document.documentElement.lang, picker: !!document.querySelector(".lang-switch") };
      }, lang);
      const want = LANGUAGES.find((l) => l.code === lang);
      if (state.wide > 2) found.push(`scrolls sideways by ${state.wide}px`);
      if (state.lang !== want.tag && lang !== "en") found.push(`lang is "${state.lang}"`);
      if (lang === "ar" && state.dir !== "rtl") found.push("not right-to-left");
      if (!state.picker) found.push("no language picker");
      if (state.left.length) found.push(`${state.left.length} English left: ${state.left.slice(0, 3).join(" | ")}`);
      if (shots && SHOT.has(rel)) {
        mkdirSync(shots, { recursive: true });
        await page.screenshot({ path: path.join(shots, `${lang}-${width}-${rel.replace(/[/.]/g, "_")}.png`) });
      }
      for (const f of [...new Set(found)]) {
        problems++;
        console.log(`${lang} ${width} ${rel}: ${f}`);
      }
      await page.close();
    }
    await context.close();
  }
}
await browser.close();
server.stop();
console.log(`${pages.length} pages × ${langs.length} languages × 2 widths: ${problems} finding(s)`);
