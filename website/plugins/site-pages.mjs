// The site's pages, served by Docusaurus at the URLs they have always had.
//
// Every page is a complete HTML document where it has always been —
// index.html, guide/run-in-browser.html, viewers/index.html — written and
// edited as HTML. This plugin reads each one, gives it a route at its own path,
// and hands its <head> and <body> to src/components/SitePage.jsx, which renders
// them. The body is kept verbatim rather than rewritten as JSX: the interactive
// chapters, the viewers and the Model Assistant drive their own markup by id,
// and the site's checks read the same text.
//
// Everything that is not a page — assets/, the published validators, the
// models, llms.txt and its chunks, guide/source/, the viewers' scripts, CNAME —
// is copied into the build unchanged after Docusaurus has written its own
// files, so every URL a language model or an old link was given still answers.

import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { idOf, readDir, TRANSLATED, translator } from "../scripts/i18n/catalog.mjs";
import { headExtras, translatePage, withSwitcher } from "../scripts/i18n/page.mjs";

// What is build tooling rather than part of the published site. Everything
// else at the repository root is published.
export const NOT_PUBLISHED = new Set([
  "examples",
  ".git",
  ".github",
  ".docusaurus",
  ".gitignore",
  ".bun-version",
  "build",
  "node_modules",
  "plugins",
  "src",
  // The translations: read by the build, which writes the /<lang>/ pages from them.
  "translations",
  // Docusaurus copies this folder to the root of the build itself.
  "static",
  "bun.lock",
  "docusaurus.config.mjs",
  "package.json",
  // Symlink for local Live Server preview: guide → html. The html/ → guide/
  // mapping in PUBLISHED_AS already handles the Docusaurus build; this entry
  // prevents the symlink from being double-published.
  "guide",
]);

// Where a source folder is published. The guide is `html/` in the repository and
// has always been served at /guide/; the llmtext chunks are `llmtext/` here and
// are served at the site's root (/llms.txt and its chunks). Anything else is
// published at the path it has.
export const PUBLISHED_AS = { html: "guide", llmtext: "" };

// Every file under dir, as paths relative to it.
export function listFiles(dir, prefix = "") {
  const files = [];
  for (const name of readdirSync(dir).sort()) {
    const full = path.join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (statSync(full).isDirectory()) files.push(...listFiles(full, rel));
    else files.push(rel);
  }
  return files;
}

// Every published file: its path on the site (`rel`) and where it is in the
// repository (`src`), both relative to the repository root.
export function listPublished(root) {
  return readdirSync(root)
    .sort()
    .filter((name) => !NOT_PUBLISHED.has(name))
    .flatMap((name) => {
      const prefix = name in PUBLISHED_AS ? PUBLISHED_AS[name] : name;
      if (!statSync(path.join(root, name)).isDirectory()) return [{ rel: name, src: name }];
      return listFiles(path.join(root, name), name).map((src) => {
        const inside = src.slice(name.length + 1);
        return { rel: prefix ? `${prefix}/${inside}` : inside, src };
      });
    });
}

// A page is any published .html file except guide/source/, which is a
// generated artifact carrying the validators byte for byte and is served as is.
export const isPage = (rel) => rel.endsWith(".html") && !rel.startsWith("guide/source/");

// Every spelling of a page's URL that GitHub Pages answers with that page.
// Docusaurus's client router has to know each one: a path it does not match
// is drawn as "Page Not Found" over the page Pages just served. So
// guide/index.html is a route at /guide/ and /guide/index.html, and
// features.html at /features.html and /features (Pages serves both). Each
// alias renders the same page, so it writes the same file.
function routesFor(rel) {
  if (rel === "index.html") return ["/", "/index.html"];
  if (rel.endsWith("/index.html")) {
    const dir = rel.slice(0, -"index.html".length);
    return [`/${dir}`, `/${rel}`];
  }
  return [`/${rel}`, `/${rel.slice(0, -".html".length)}`];
}

// The Google tag, exactly as every page carries it as the first thing in its
// <head>. Docusaurus's head manager regroups head tags by type (title, meta,
// link, script), which would put it after every stylesheet; so readPage takes
// it out of each page's head, and docusaurus.config.mjs writes it back as the
// first thing in every built <head> through the ssrTemplate. A page whose head
// does not open with this text exactly fails the build rather than losing it.
export const GOOGLE_TAG = `<!-- Google tag (gtag.js) -->
<script async src="https://www.googletagmanager.com/gtag/js?id=G-Y5Z3WM5G1F"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());

  gtag('config', 'G-Y5Z3WM5G1F');
</script>
`;

const ATTR = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

function parseAttrs(text) {
  const attrs = {};
  for (const m of text.matchAll(ATTR)) attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
  return attrs;
}

// The heads are a flat list of <meta>, <link>, <title> and <script> elements,
// which is all this has to read. Comments are dropped; the charset and the
// viewport are Docusaurus's own and are not repeated.
function parseHead(head) {
  const tags = [];
  const TAG = /<!--[\s\S]*?-->|<(meta|link|title|script)\b([^>]*)>(?:([\s\S]*?)<\/\1>)?/gi;
  for (const m of head.matchAll(TAG)) {
    if (!m[1]) continue;
    const tag = m[1].toLowerCase();
    const attrs = parseAttrs(m[2]);
    if (tag === "meta" && ("charset" in attrs || attrs.name === "viewport")) continue;
    tags.push({ tag, attrs, text: tag === "title" || tag === "script" ? (m[3] ?? "") : undefined });
  }
  return tags;
}

export function readPage(file) {
  const html = readFileSync(file, "utf8");
  const head = html.match(/<head[^>]*>([\s\S]*?)<\/head>/i);
  const body = html.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  if (!head || !body) throw new Error(`${file}: expected a <head> and a <body>`);
  const headText = head[1].replace(/^\n/, "");
  if (!headText.startsWith(GOOGLE_TAG)) {
    throw new Error(`${file}: the <head> must open with the Google tag, exactly as every page carries it`);
  }
  return { head: parseHead(headText.slice(GOOGLE_TAG.length)), body: body[1] };
}

// The showcase pages, as src/pages/showcase/ names them.
const showcaseFiles = (root) =>
  listFiles(path.join(root, "src/pages/showcase")).filter((f) => f.endsWith(".jsx"));

export default function sitePages(context) {
  const root = context.siteDir;
  const base = context.baseUrl;

  return {
    name: "site-pages",

    getPathsToWatch() {
      return listPublished(root)
        .filter((f) => isPage(f.rel))
        .map((f) => path.join(root, f.src));
    },

    async loadContent() {
      const english = listPublished(root)
        .filter((f) => isPage(f.rel))
        .map((f) => ({ rel: f.rel, ...readPage(path.join(root, f.src)) }));
      const pages = new Set([
        ...english.map((p) => p.rel),
        ...showcaseFiles(root).map((f) => `showcase/${f.replace(/\.jsx$/, ".html")}`),
      ]);
      const translated = TRANSLATED.flatMap((language) => {
        const t = translator(root, language.code);
        return english.map((page) => ({
          rel: `${language.code}/${page.rel}`,
          ...translatePage(page, { rel: page.rel, language, base, pages, t }),
        }));
      });
      return [
        ...english.map((p) => ({
          rel: p.rel,
          head: [...p.head, ...headExtras(p.rel, base)],
          body: withSwitcher(p.body, p.rel, "en", base),
        })),
        ...translated,
      ];
    },

    async contentLoaded({ content, actions }) {
      for (const page of content) {
        const data = await actions.createData(
          `${page.rel.replace(/[/.]/g, "-")}.json`,
          JSON.stringify({ head: page.head, body: page.body })
        );
        for (const routePath of routesFor(page.rel)) {
          actions.addRoute({
            path: routePath,
            component: "@site/src/components/SitePage.jsx",
            modules: { page: data },
            exact: true,
          });
        }
      }

      const source = readDir(path.join(root, "translations/source"));
      for (const { code: lang, tag, dir } of TRANSLATED) {
        const t = translator(root, lang);
        const strings = Object.fromEntries(
          Object.values(source).flatMap((english) => (t(english) ? [[english, t(english)]] : []))
        );
        const words = await actions.createData(`words-${lang}.json`, JSON.stringify({ lang, tag, dir, strings }));
        for (const file of showcaseFiles(root)) {
          const name = await actions.createData(`showcase-${lang}-${idOf(file)}.json`, JSON.stringify(file));
          for (const routePath of routesFor(`${lang}/showcase/${file.replace(/\.jsx$/, ".html")}`)) {
            actions.addRoute({
              path: routePath,
              component: "@site/src/components/LocalizedShowcase.jsx",
              modules: { words, file: name },
              exact: true,
            });
          }
        }
      }
    },

    async postBuild({ outDir, content }) {
      // The /guide/ alias is written to guide.html. Pages would serve that file
      // at /guide, where every relative link in the chapter resolves one
      // directory too high; without it /guide redirects to /guide/ as before.
      for (const page of content) {
        if (!page.rel.endsWith("/index.html")) continue;
        const stray = path.join(outDir, `${page.rel.slice(0, -"/index.html".length)}.html`);
        if (existsSync(stray)) rmSync(stray);
      }

      for (const { rel, src } of listPublished(root)) {
        if (isPage(rel)) continue;
        const dest = path.join(outDir, rel);
        // Docusaurus writes its bundles under assets/js and assets/css with
        // hashed names; the site's own files there must not replace one.
        if (existsSync(dest)) throw new Error(`${rel} would overwrite a file Docusaurus wrote`);
        mkdirSync(path.dirname(dest), { recursive: true });
        copyFileSync(path.join(root, src), dest);
      }

      // What the page scripts write, per language, for assets/js/i18n-runtime.js.
      const runtime = path.join(root, "translations/source/runtime.json");
      const inserted = existsSync(runtime) ? JSON.parse(readFileSync(runtime, "utf8")) : [];
      for (const { code: lang } of TRANSLATED) {
        const t = translator(root, lang);
        const dir = path.join(outDir, lang);
        mkdirSync(path.join(dir, "guide"), { recursive: true });
        writeFileSync(
          path.join(dir, "strings.json"),
          JSON.stringify(Object.fromEntries(inserted.flatMap((s) => (t(s) ? [[s, t(s)]] : []))))
        );
        // A service worker controls only what is beside or below it, so the
        // isolation worker of chapter 10 is needed beside each translation too.
        copyFileSync(path.join(root, "html/coi-sw.js"), path.join(dir, "guide/coi-sw.js"));
      }
    },
  };
}
