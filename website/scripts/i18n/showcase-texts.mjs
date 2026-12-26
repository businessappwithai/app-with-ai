// The words of the showcase pages: the four stories, their chapters, each page's
// `const page = {…}` and the frame's own t("…") sentences.

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const SKIP = new Set(["page", "img", "base", "images", "w", "h"]);

function strings(value, key, out) {
  if (SKIP.has(key)) return out;
  if (typeof value === "string") {
    if (/\p{L}{2}/u.test(value)) out.push(value);
  } else if (Array.isArray(value)) {
    // A chapter's pages are [slug, title] pairs: only the title is words.
    if (key === "pages") for (const [, title] of value) out.push(title);
    else for (const item of value) strings(item, key, out);
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) strings(v, k, out);
  }
  return out;
}

export async function showcaseTexts(root) {
  const dir = path.join(root, "src/showcase");
  const frame = [...readFileSync(path.join(dir, "Showcase.jsx"), "utf8").matchAll(/\bt\(\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => JSON.parse(`"${m[1]}"`));
  const groups = [["showcase/frame", frame]];
  for (const story of ["hospital", "crm", "manufacturing", "construction"]) {
    const book = (await import(path.join(dir, `${story}.jsx`))).default;
    groups.push([`showcase/${story}`, strings(book, "", [])]);
  }
  const pages = path.join(root, "src/pages/showcase");
  const files = readdirSync(pages, { recursive: true }).filter((f) => f.endsWith(".jsx")).sort();
  for (const f of files) {
    const literal = readFileSync(path.join(pages, f), "utf8").match(/const page = (\{[\s\S]*?\n\});/)?.[1];
    if (literal) groups.push([`showcase/${f}`, strings(new Function(`return ${literal}`)(), "", [])]);
  }
  return groups;
}
