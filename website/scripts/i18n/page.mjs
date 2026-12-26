// One page in another language: its <head> and <body> with translated words, links
// that stay in that language, and assets that still resolve from /<lang>/….

import { LANGUAGES } from "./languages.mjs";
import { mapAttrs, rewrite, TEXT_ATTRS } from "./html.mjs";

const HOST = "https://www.appwithai.org";
const URL_ATTRS = ["href", "src", "poster", "srcset"];
const META = /^(description|og:title|og:description|twitter:title|twitter:description)$/;

const clean = (rel) => (rel === "index.html" ? "" : rel.replace(/\/index\.html$/, "/"));

// The language picker: the last item of the header menu where a page has one, else
// floating in the corner. The comments mark what was added, for check-build.mjs.
export function withSwitcher(body, rel, lang, base) {
  const items = LANGUAGES.map((l) => {
    const href = `${base}${l.code === "en" ? "" : `${l.code}/`}${clean(rel)}`;
    return `<li><a href="${href}" lang="${l.tag}"${l.code === lang ? ' aria-current="true"' : ""}>${l.name}</a></li>`;
  }).join("");
  const current = LANGUAGES.find((l) => l.code === lang).name;
  const menu = `<details class="lang-switch" data-i18n-skip><summary aria-label="Language: ${current}">🌐 <span class="lang-name">${current}</span><span class="lang-code">${lang.toUpperCase()}</span></summary><ul>${items}</ul></details>`;
  const list = body.indexOf('class="nav-list"');
  if (list < 0) return `${body}<!--lang-->${menu}<!--/lang-->`;
  const end = body.indexOf("</ul>", list);
  return `${body.slice(0, end)}<!--lang--><li class="lang-item">${menu}</li><!--/lang-->${body.slice(end)}`;
}

export function headExtras(rel, base) {
  return [
    { tag: "link", attrs: { rel: "stylesheet", href: `${base}assets/css/i18n.css` } },
    ...LANGUAGES.map((l) => ({
      tag: "link",
      attrs: { rel: "alternate", hreflang: l.tag, href: `${HOST}/${l.code === "en" ? "" : `${l.code}/`}${clean(rel)}` },
    })),
  ];
}

/**
 * A URL as it must read on the translated copy of `rel`: a link to a page goes to
 * that page in the same language, anything else to the one file there is.
 */
export function relocate(value, rel, lang, base, pages) {
  if (/^([a-z][a-z0-9+.-]*:|\/)/i.test(value)) return value;
  if (value === "" || value.startsWith("#") || value.startsWith("?")) return `${base}${lang}/${clean(rel)}${value}`;
  const url = new URL(value, `https://x/${rel}`);
  const target = url.pathname.slice(1);
  const page = [target, `${target}index.html`, `${target}/index.html`, `${target}.html`].find((p) => pages.has(p));
  return `${base}${page ? `${lang}/` : ""}${target}${url.search}${url.hash}`;
}

export function translatePage({ head, body }, { rel, language, base, pages, t }) {
  const { code: lang, tag, dir } = language;
  const url = (v) => relocate(v, rel, lang, base, pages);
  const openTag = (text) =>
    mapAttrs(text, (name, attr, value) => {
      if (TEXT_ATTRS.includes(attr)) return t(value) ?? value;
      if (name === "input" && attr === "value" && /type=["'](button|submit)/.test(text)) return t(value) ?? value;
      if (attr === "srcset") return value.split(",").map((part) => part.trim().replace(/^\S+/, url)).join(", ");
      return URL_ATTRS.includes(attr) ? url(value) : value;
    });

  const tags = head.map((h) => {
    if (h.tag === "title") return { ...h, text: t(h.text) ?? h.text };
    const attrs = { ...h.attrs };
    if (h.tag === "meta" && META.test(attrs.name ?? attrs.property)) attrs.content = t(attrs.content) ?? attrs.content;
    if (h.tag === "link" && attrs.href) attrs.href = relocate(attrs.href, rel, lang, base, new Set());
    if (h.tag === "script" && attrs.src) attrs.src = relocate(attrs.src, rel, lang, base, new Set());
    return { ...h, attrs };
  });
  const dirOfPage = rel.slice(0, rel.lastIndexOf("/") + 1);
  return {
    head: [
      { tag: "html", attrs: { lang: tag, dir } },
      ...tags,
      ...headExtras(rel, base),
      { tag: "script", attrs: { src: `${base}assets/js/i18n-runtime.js`, defer: "", "data-strings": `${base}${lang}/strings.json` } },
    ],
    // For scripts: what they fetch, import or register by a relative path is the
    // English page's, so it resolves from where that page is (the HTML's own links
    // were made absolute above). In the body, since Docusaurus drops a <base> from
    // the head; a browser honours the first one wherever it is.
    body: `<base href="${base}${dirOfPage}">\n${withSwitcher(rewrite(body, t, openTag), rel, lang, base)}`,
  };
}
