/**
 * The manual as one HTML page: its words, its layout and its styles, from plain data.
 *
 * Two things gather that data. Generation reads it from the model (`manual/index.ts`) and
 * writes `manual.html`; the running application reads it from its own dictionary
 * (`manual.service.ts`) and answers `GET /api/bus/manual`. This file is what makes the two
 * the same document. `templates/common/manual-page.ts` is a byte copy of it, which a
 * generated backend carries, and it is bundled into the browser, so it imports nothing.
 *
 * One file with everything inside it: it is served by a Service Worker, served from a
 * folder, and opened with a double click out of a zip. The script at the end only searches
 * the contents, marks the current section and folds the contents away on a phone; with
 * scripts off the page still reads.
 *
 * The same page is the PDF. `@media print` holds the paper layout, and the empty
 * `targetPageNumber` spans in the contents are filled with page numbers by the renderer
 * (`manual-pdf.ts`).
 */

export interface ManualLink {
  /** A place on this page, without the `#`. */
  to: string;
  text: string;
}

export interface ManualField {
  label: string;
  /** What the form offers: `Date`, `Choice`, `Lookup`. */
  control: string;
  /** `Required`, `Unique`, `Up to 40 characters`. */
  marks?: string[];
  help?: string;
  choices?: string[];
  chosenFrom?: ManualLink;
  /** Anything else worth a sentence: how a total is worked out, when it is shown. */
  notes?: string[];
}

export interface ManualEntity {
  /** The anchor, without the `entity-`. */
  id: string;
  name: string;
  help?: string;
  tab?: string;
  tabHelp?: string;
  calledBy?: string[];
  needed?: string[];
  keptInside?: ManualLink;
  lineItems?: ManualLink[];
  sections: Array<{ name: string; help?: string; fields: ManualField[] }>;
  lifecycle?: {
    first?: string;
    last: string[];
    /** `to` is also what the button says. */
    moves: Array<{ from: string; to: string; by: string }>;
  };
  rules?: ManualRule[];
  processes?: ManualLink[];
  /** Role names that may open it; absent when everybody signed in may. */
  readers?: string[];
  writes?: Array<{ action: string; roles: string[] }>;
  related?: Array<{ words: string; link: ManualLink }>;
  /** For whoever looks after the dictionary: where each column is drawn. Not on paper. */
  layout?: {
    window: string;
    tab: string;
    sections: Array<{ name: string; help?: string }>;
    /** Lifecycle handlers of its own, as the source names them. */
    handlers?: string[];
    fields: Array<{
      column: string;
      label: string;
      section?: string;
      place?: string;
      onForm: boolean;
      inGrid: boolean;
      formSeq: number;
      readOnly: boolean;
    }>;
  };
}

export interface ManualRule {
  name: string;
  /** `it is created`, `it is saved`. */
  when: string;
  /** What it says when it refuses. */
  refusals?: string[];
}

export interface ManualPage {
  name: string;
  version: string;
  description: string;
  /** A full ISO instant: CI compares two generations with those blanked. The page shows a date. */
  generatedAt: string;
  stack: "browser" | "nestjs";
  /** Where the PDF is served, when something serves it. */
  pdf?: string;
  /**
   * A module that makes the PDF in the browser (`downloadManual(html)`), for a manual with no
   * server behind it. With neither, or when it cannot be loaded, the button prints the page.
   */
  pdfModule?: string;
  about?: string;
  areas: Array<{ name: string; help?: string; entities: ManualEntity[] }>;
  accounts?: Array<{ role: string; email: string; sees: string }>;
  password?: string;
  processes: Array<{
    id: string;
    name: string;
    on: ManualLink;
    when?: string;
    steps: Array<{ label: string; type?: string }>;
  }>;
  dashboards?: Array<{ title: string; role?: string; help?: string; reports: string[] }>;
  reports: Array<{ title: string; help?: string; entity?: ManualLink }>;
}

/**
 * The application's colours (`design-tokens.json`, and the front end's dark theme), and the
 * steps between a chapter, an area, a record type and a part of one.
 */
const STYLES = `
:root {
  color-scheme: light dark;
  --bg: #fafafa; --surface: #ffffff; --muted: #f5f5f5; --border: #e5e5e5;
  --text: #1a1a1a; --soft: #6b6b6b; --accent: #0d6e6e;
  --band: #0d6e6e; --ink: #0d6e6e; --tint: #e2f1f0; --warn: #9a4316; --warn-tint: #fcebe1;
}
/* One colour for each business area, the same in the contents, its records, processes and reports. */
.h0 { --band: #0d6e6e; --ink: #0d6e6e; --tint: #e2f1f0; }
.h1 { --band: #1f5fa8; --ink: #1f5fa8; --tint: #e4eef9; }
.h2 { --band: #6b47a8; --ink: #6b47a8; --tint: #eee8f8; }
.h3 { --band: #a9501f; --ink: #a9501f; --tint: #fcebe1; }
.h4 { --band: #3b7336; --ink: #3b7336; --tint: #e6f2e4; }
.h5 { --band: #a23a6e; --ink: #a23a6e; --tint: #f9e7f0; }
.h6 { --band: #85640a; --ink: #85640a; --tint: #f8f0d8; }
.h7 { --band: #4a5b73; --ink: #4a5b73; --tint: #e8edf3; }
@media screen and (prefers-color-scheme: dark) {
  :root {
    --bg: #1a1a1a; --surface: #1f1f1f; --muted: #2e2e2e; --border: #333333;
    --text: #fafafa; --soft: #a3a3a3; --accent: #1ad0d5;
    --ink: #1ad0d5; --tint: #133a3b; --warn: #f2ac82; --warn-tint: #472f21;
  }
  .h0 { --ink: #1ad0d5; --tint: #133a3b; }
  .h1 { --ink: #8bbaf0; --tint: #1b3049; }
  .h2 { --ink: #bda6ec; --tint: #332a48; }
  .h3 { --ink: #f2ac82; --tint: #472f21; }
  .h4 { --ink: #98cf91; --tint: #25391f; }
  .h5 { --ink: #ec9ac1; --tint: #44283a; }
  .h6 { --ink: #dfc065; --tint: #3c3319; }
  .h7 { --ink: #b0bed1; --tint: #2b3440; }
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; accent-color: var(--accent); }
::selection { background: var(--accent); color: var(--bg); }
body {
  margin: 0; background: var(--bg); color: var(--text);
  font: 16px/1.6 Inter, ui-sans-serif, system-ui, "Segoe UI", Roboto, sans-serif;
}
a { color: var(--ink); text-underline-offset: 3px; }
a:focus-visible, summary:focus-visible, button:focus-visible, input:focus-visible {
  outline: 2px solid var(--accent); outline-offset: 2px;
}
.page { display: grid; grid-template-columns: 18rem minmax(0, 1fr); grid-template-rows: auto 1fr; max-width: 78rem; margin: 0 auto; }
.cover { grid-column: 2; margin: 32px 48px 0 56px; padding: 48px; border-radius: 16px; color: #ffffff;
         background: linear-gradient(135deg, #083f45 0%, #0d6e6e 60%, #1f7f93 100%); }
.cover p { max-width: 40rem; font-size: 18px; }
.cover .stamp { color: #cfe6e6; }
.counts { display: flex; flex-wrap: wrap; gap: 12px 40px; margin: 28px 0 0; }
.counts div { display: flex; flex-direction: column-reverse; }
.counts dt { font-size: 14px; color: #cfe6e6; }
.counts dd { margin: 0; font: 600 32px/1.2 Newsreader, Georgia, serif; font-variant-numeric: tabular-nums; }
main { grid-column: 2; padding: 0 48px 96px 56px; min-width: 0; }
main p, main dd, main ol, main ul { max-width: 44rem; text-wrap: pretty; }
h1, h2, h3, h4 { font-family: Newsreader, Georgia, "Times New Roman", serif; font-weight: 600;
                 line-height: 1.2; text-wrap: balance; }
h1 { font-size: 44px; margin: 0 0 12px; letter-spacing: -0.01em; }
h2 { font-size: 34px; margin: 0 0 12px; color: var(--ink); }
h3 { font-size: 26px; margin: 0 0 8px; color: var(--ink); }
h4 { font-size: 24px; margin: 0 0 16px; padding: 14px 20px; border-radius: 10px; background: var(--tint); color: var(--ink); }
h5, h6 { font-size: 16px; font-weight: 600; line-height: 1.4; margin: 28px 0 4px; }
h6 { font-size: 15px; color: var(--ink); }
p { margin: 0 0 12px; }
section, [id^="process-"], [id^="reports-"] { scroll-margin-top: 24px; }
main > section { margin-top: 72px; }
.area { margin-top: 64px; }
.area-head { padding: 24px 28px; border-radius: 12px; background: var(--band); color: #ffffff; }
.area-head h3 { margin: 0; font-size: 30px; color: #ffffff; }
.area-head p { margin: 6px 0 0; }
.entity { margin-top: 48px; }
.area > .area-head + .entity { margin-top: 24px; }
.stamp, .meta, .section-help, .detail, .marks { color: var(--soft); }
.stamp, .marks, .meta { font-size: 14px; }
.detail { font-size: 15px; }
.section-help { margin-bottom: 8px; }
.button { display: inline-flex; align-items: center; min-height: 44px; margin-top: 12px; padding: 0 18px;
          border: 1px solid var(--accent); border-radius: 8px; background: var(--accent); color: var(--bg);
          font: inherit; font-weight: 600; text-decoration: none; cursor: pointer; }
.cover .button { margin-top: 28px; border-color: #ffffff; background: #ffffff; color: #0a4f55; }
.cover .button:focus-visible { outline-color: #ffffff; }
.tag { display: inline-block; margin: 2px 4px 2px 0; padding: 1px 9px; border-radius: 6px; background: var(--tint); color: var(--ink);
       font-size: 13px; font-weight: 500; line-height: 1.6; }
.tag.must { background: var(--warn-tint); color: var(--warn); }
.tag.end { background: var(--band); color: #ffffff; }
.path { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 8px 0 12px; }

.bar { display: none; }
.toc { grid-column: 1; grid-row: 1 / 3; position: sticky; top: 0; align-self: start; height: 100vh; overflow-y: auto;
       padding: 32px 16px 32px 8px; border-right: 1px solid var(--border); font-size: 15px; }
.toc ul { list-style: none; margin: 0 0 20px; padding: 0; max-width: none; }
.toc a { display: block; padding: 5px 10px; border-radius: 6px; color: var(--text); text-decoration: none; }
.toc a:hover { background: var(--muted); }
.toc a[aria-current] { background: var(--tint); color: var(--ink); font-weight: 600; }
.toc .product { font-weight: 700; margin: 0 10px 12px; }
.toc .group { margin: 0 10px 4px; font-size: 14px; font-weight: 600; color: var(--ink); }
.find { margin: 0 10px 20px; }
.find label { display: block; margin-bottom: 4px; font-size: 14px; color: var(--soft); }
.find input { width: 100%; min-height: 40px; padding: 0 10px; border: 1px solid var(--border); border-radius: 8px;
              background: var(--surface); color: var(--text); font: inherit; }
.toc .where { display: block; font-size: 13px; font-weight: 400; color: var(--soft); }
.none { margin: 0 10px; color: var(--soft); }
html.js time { white-space: nowrap; }
html:not(.js) .find, html:not(.js) .bar button { display: none; }

.facts { margin: 20px 0; padding: 12px 20px; border: 1px solid var(--border); background: var(--surface); border-radius: 10px; }
.facts div { display: grid; grid-template-columns: 11rem 1fr; gap: 12px; padding: 4px 0; }
.facts dt { color: var(--soft); }
.facts dd, .fields dd { margin: 0; }
.fields { margin: 8px 0 0; border-top: 1px solid var(--border); }
.field { display: grid; grid-template-columns: 13rem 1fr; gap: 24px; padding: 14px 0;
         border-bottom: 1px solid var(--border); }
.field dt { font-weight: 600; }
.field .named { color: var(--ink); }
.marks { display: block; margin-top: 4px; font-weight: 400; }
.field dd p { margin: 0 0 6px; }
.field dd p:last-child { margin-bottom: 0; }
code { font-family: "JetBrains Mono", ui-monospace, Menlo, monospace; font-size: 0.86em;
       background: var(--muted); border-radius: 4px; padding: 1px 4px; }
table { width: 100%; margin: 12px 0; border-collapse: collapse; font-size: 15px; font-variant-numeric: tabular-nums; }
thead th { text-align: left; background: var(--tint); color: var(--ink); font-weight: 600; padding: 9px 14px; }
td ul.plain { margin: 0; }
td { padding: 10px 14px; border-bottom: 1px solid var(--border); vertical-align: top; }
.titles { list-style: none; padding: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 2px 24px; }
.layout { margin-top: 28px; }
.layout summary { cursor: pointer; color: var(--accent); min-height: 44px; display: flex; align-items: center; }
.layout .wide { overflow-x: auto; }
.missing { color: var(--soft); font-style: italic; }
ul.plain { margin: 4px 0 12px; padding-left: 20px; }
.process, .about-one { margin-top: 32px; }
.board { margin-top: 16px; padding: 20px 24px; border: 1px solid var(--border); border-radius: 12px; background: var(--surface); }
.board h3 { font-size: 21px; }
.steps { list-style: none; margin: 12px 0; padding: 0; }
.steps li { display: flex; gap: 12px; padding: 6px 0; }
.steps .n { flex: none; width: 26px; height: 26px; border-radius: 13px; background: var(--band); color: #ffffff;
            font-size: 13px; font-weight: 600; line-height: 26px; text-align: center; }
footer { margin-top: 72px; padding-top: 16px; border-top: 1px solid var(--border);
         color: var(--soft); font-size: 14px; }

@media screen and (max-width: 60rem) {
  .page { display: block; }
  .bar { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; justify-content: space-between;
         gap: 12px; padding: 6px 20px; background: var(--bg); border-bottom: 1px solid var(--border); }
  .bar b { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .bar button { min-height: 44px; padding: 0 14px; border: 1px solid var(--border); border-radius: 8px;
                background: var(--surface); color: var(--text); font: inherit; cursor: pointer; }
  .toc { position: static; height: auto; padding: 20px; border-right: 0; border-bottom: 1px solid var(--border); }
  .js .toc { display: none; position: fixed; inset: 57px 0 0; align-self: stretch; z-index: 1; height: auto; background: var(--bg); }
  .js .toc.open { display: block; }
  .toc .product { display: none; }
  .toc a { padding: 10px; }
  .find input { min-height: 44px; font-size: 16px; }
  .cover { margin: 16px 16px 0; padding: 28px 24px; }
  main { padding: 0 20px 64px; }
  section, [id^="process-"], [id^="reports-"] { scroll-margin-top: 76px; }
  main > section { margin-top: 56px; }
}
@media screen and (max-width: 40rem) {
  h1 { font-size: 34px; }
  h2 { font-size: 29px; }
  h3 { font-size: 24px; }
  h4 { font-size: 21px; padding: 12px 16px; }
  .area-head { padding: 20px; }
  .area-head h3 { font-size: 25px; }
  .counts { gap: 12px 28px; }
  .field, .facts div { grid-template-columns: 1fr; gap: 4px; }
  .titles { grid-template-columns: 1fr; gap: 6px; }
  .stack, .stack tbody, .stack tr, .stack td { display: block; }
  .stack thead { display: none; }
  .stack tr { padding: 10px 0; border-bottom: 1px solid var(--border); }
  .stack td { display: grid; grid-template-columns: 8.75rem 1fr; gap: 12px; padding: 3px 0; border: 0; overflow-wrap: anywhere; }
  .stack td::before { content: attr(data-head); color: var(--soft); }
}

.targetPageNumber { display: none; }
@page { size: A4; margin: 20mm 18mm; }
@page :first { margin: 0; }
@media print {
  body { background: #ffffff; font-size: 13px; line-height: 1.5; }
  .page, .toc { display: block; }
  .bar, .find, .button, .layout { display: none; }
  main { padding: 0; }
  main p, main dd, main ol, main ul { max-width: none; }
  .cover { margin: 0; padding: 78mm 22mm 0; width: 210mm; height: 297mm; border-radius: 0; break-after: page; }
  .cover p { font-size: 17px; }
  h1 { font-size: 52px; }
  h2 { font-size: 27px; }
  h3 { font-size: 22px; }
  h4 { font-size: 21px; padding: 10px 16px; }
  .area-head { padding: 18px 22px; }
  .area-head h3 { font-size: 26px; }
  .tag { font-size: 11px; padding: 0 7px; }
  .steps .n { width: 20px; height: 20px; border-radius: 10px; font-size: 11px; line-height: 20px; }
  .board { break-inside: avoid; }
  h5, h6 { font-size: 13px; margin-top: 20px; }
  h1, h2, h3, h4, h5, h6, thead { break-after: avoid; }
  .field, .facts, tr, li { break-inside: avoid; }
  .field { grid-template-columns: 11rem 1fr; padding: 8px 0; }
  .stamp, .marks, .meta, .detail, table, .toc .group, footer { font-size: 12px; }
  a { color: inherit; text-decoration: none; }
  .toc { position: static; height: auto; padding: 0; border: 0; font-size: 13px; break-after: page; }
  .toc .product { margin: 0 0 12px; color: var(--ink); font: 600 27px/1.2 Newsreader, Georgia, serif; }
  .toc .group { margin: 12px 0 2px; }
  .toc ul { margin: 0 0 8px; }
  .toc a { display: flex; justify-content: space-between; padding: 3px 0; border-bottom: 1px solid var(--border); border-radius: 0; }
  .targetPageNumber { display: inline; color: var(--soft); }
  main > section { margin-top: 0; break-before: page; }
  #overview { break-before: auto; }
  #working, #signing-in, #pending, #concurrent-edits, #entities, #processes, #how-it-was-built { break-before: auto; margin-top: 40px; }
  .area { margin-top: 0; }
  .entity { break-before: page; margin-top: 0; }
  .area > .area-head + .entity { break-before: auto; margin-top: 20px; }
  footer { margin-top: 32px; }
}
`;

/** How many `.h…` colours there are; a model with more areas goes round again. */
const HUES = 8;

/**
 * Search the contents by the name of a record type or of a field on it, mark the section on
 * screen, and open and close the contents on a phone.
 */
const SCRIPT = `
(function () {
  var root = document.documentElement;
  // The page as it was written, before anything below changes it: what a PDF is made of.
  var written = root.outerHTML;
  root.classList.add('js');
  var toc = document.querySelector('.toc'), input = toc.querySelector('input');
  var menu = document.querySelector('.bar button'), none = toc.querySelector('.none');
  var links = [].slice.call(toc.querySelectorAll('li a'));
  var places = links.map(function (a) { return document.getElementById(a.getAttribute('href').slice(1)); });
  var labels = places.map(function (place) {
    if (!place || !place.classList.contains('entity')) return [];
    return [].map.call(place.querySelectorAll('.field dt'), function (dt) { return dt.firstChild.textContent.trim(); });
  });

  function show(open) {
    toc.classList.toggle('open', open);
    menu.setAttribute('aria-expanded', String(open));
    menu.textContent = open ? 'Close' : 'Contents';
  }
  menu.addEventListener('click', function () { show(!toc.classList.contains('open')); });
  toc.addEventListener('click', function (event) { if (event.target.closest('a')) show(false); });
  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && toc.classList.contains('open')) { show(false); menu.focus(); }
  });

  function search() {
    var wanted = input.value.trim().toLowerCase(), found = 0;
    links.forEach(function (link, i) {
      var old = link.querySelector('.where');
      if (old) old.remove();
      var fields = wanted ? labels[i].filter(function (label) { return label.toLowerCase().indexOf(wanted) >= 0; }) : [];
      var hit = !wanted || link.textContent.toLowerCase().indexOf(wanted) >= 0 || fields.length > 0;
      link.parentNode.hidden = !hit;
      if (hit) found++;
      if (fields.length) {
        var where = document.createElement('span');
        where.className = 'where';
        where.textContent = fields.slice(0, 3).join(', ') + (fields.length > 3 ? ' and ' + (fields.length - 3) + ' more' : '');
        link.appendChild(where);
      }
    });
    [].forEach.call(toc.querySelectorAll('ul'), function (list) {
      var empty = !list.querySelector('li:not([hidden])');
      list.hidden = empty;
      if (list.previousElementSibling.classList.contains('group')) list.previousElementSibling.hidden = empty;
    });
    none.hidden = found > 0;
    none.textContent = 'Nothing here is called "' + input.value.trim() + '".';
  }
  input.addEventListener('input', search);
  input.addEventListener('keydown', function (event) {
    var first = toc.querySelector('li:not([hidden]) a');
    if (event.key === 'Enter' && input.value.trim() && first) first.click();
  });

  var waiting = false;
  function mark() {
    waiting = false;
    var at = -1;
    places.forEach(function (place, i) { if (place && place.getBoundingClientRect().top <= 120) at = i; });
    if (innerHeight + scrollY >= document.body.scrollHeight - 2) at = links.length - 1;
    links.forEach(function (link, i) {
      if (i !== at) return link.removeAttribute('aria-current');
      if (link.hasAttribute('aria-current')) return;
      link.setAttribute('aria-current', 'location');
      var box = link.getBoundingClientRect(), pane = toc.getBoundingClientRect();
      if (box.top < pane.top || box.bottom > pane.bottom) toc.scrollTop += box.top - pane.top - pane.height / 2;
    });
  }
  addEventListener('scroll', function () { if (!waiting) { waiting = true; requestAnimationFrame(mark); } }, { passive: true });
  mark();

  var made = document.querySelector('time');
  made.textContent = new Date(made.dateTime).toLocaleDateString(undefined, { dateStyle: 'long' });

  // Read from a disk there is no server to ask for the PDF; the browser can still print it.
  var served = document.querySelector('a.button');
  if (served && location.protocol === 'file:') {
    var instead = document.createElement('button');
    instead.type = 'button';
    instead.className = 'button';
    instead.textContent = 'Print or save as PDF';
    served.replaceWith(instead);
  }
  var print = document.querySelector('button.button');
  if (print) print.addEventListener('click', function () {
    var from = print.getAttribute('data-module'), label = print.textContent;
    if (!from) return window.print();
    print.disabled = true;
    print.textContent = 'Making the PDF…';
    import(from)
      .then(function (maker) { return maker.downloadManual(written); })
      .catch(function () { window.print(); })
      .then(function () { print.disabled = false; print.textContent = label; });
  });
})();
`;

/** Names and help come from a model somebody else may have written. */
function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Help as it was written, a paragraph for each block of it. */
function prose(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${esc(paragraph.trim())}</p>`)
    .join("\n");
}

const plural = (count: number, word: string, many = `${word}s`): string =>
  `${count} ${count === 1 ? word : many}`;
const anchor = (link: ManualLink): string => `<a href="#${esc(link.to)}">${esc(link.text)}</a>`;

/** A table that becomes a list of labelled rows on a phone. Cells are HTML already. */
function table(heads: string[], rows: string[][]): string {
  return `<table class="stack">
<thead><tr>${heads.map((head) => `<th>${head}</th>`).join("")}</tr></thead>
<tbody>
${rows
  .map(
    (row) =>
      `<tr>${row.map((cell, i) => `<td data-head="${heads[i]}"><span>${cell}</span></td>`).join("")}</tr>`
  )
  .join("\n")}
</tbody>
</table>`;
}

const tag = (words: string, kind = ""): string =>
  `<span class="tag${kind ? ` ${kind}` : ""}">${esc(words)}</span>`;

function fieldEntry(field: ManualField): string {
  const detail: string[] = [];
  if (field.chosenFrom) detail.push(`Chosen from ${anchor(field.chosenFrom)} records.`);
  for (const note of field.notes ?? []) detail.push(esc(note));
  return `<div class="field">
<dt>${esc(field.label)} <span class="marks">${[field.control, ...(field.marks ?? [])].map((mark) => tag(mark, mark === "Required" ? "must" : "")).join(" ")}</span></dt>
<dd>${field.help ? prose(field.help) : '<p class="missing">No help was written for this field.</p>'}${
    field.choices?.length
      ? `<p class="choices">${field.choices.map((choice) => tag(choice)).join(" ")}</p>`
      : ""
  }${detail.length ? `<p class="detail">${detail.join(" ")}</p>` : ""}</dd>
</div>`;
}

function factsOf(entity: ManualEntity, reports: number): string {
  const facts: Array<[string, string]> = [];
  if (entity.calledBy?.length)
    facts.push(["A record is called by", entity.calledBy.map(esc).join(", ")]);
  if (entity.needed?.length) facts.push(["Needed to save", entity.needed.map(esc).join(", ")]);
  if (entity.keptInside) facts.push(["Kept inside", anchor(entity.keptInside)]);
  if (entity.lineItems?.length) facts.push(["Line items", entity.lineItems.map(anchor).join(", ")]);
  if (reports > 0) {
    facts.push([
      "Reports about it",
      anchor({ to: `reports-${entity.id}`, text: plural(reports, "report") }),
    ]);
  }
  if (facts.length === 0) return "";
  return `<dl class="facts">
${facts.map(([term, value]) => `<div><dt>${term}</dt><dd>${value}</dd></div>`).join("\n")}
</dl>`;
}

function lifecycleOf(entity: ManualEntity): string {
  const flow = entity.lifecycle;
  if (!flow || flow.moves.length === 0) return "";
  const states = [
    ...new Set([flow.first ?? "", ...flow.moves.flatMap((move) => [move.from, move.to])]),
  ].filter(Boolean);
  const path = [...states.filter((state) => !flow.last.includes(state)), ...flow.last];
  const state = (name: string): string => tag(name, flow.last.includes(name) ? "end" : "");
  const starts = flow.first ? `A record starts at <b>${esc(flow.first)}</b>` : "";
  const ends = flow.last.length
    ? `${starts ? " and finishes" : "A record finishes"} at ${flow.last.map((state) => `<b>${esc(state)}</b>`).join(" or ")}`
    : "";
  return `<h5>The statuses it goes through</h5>
<div class="path">${path.map(state).join(" ")}</div>
<p>${starts}${ends}${starts || ends ? ". " : ""}Each button is named after the status it moves the record to, and there are no other moves:</p>
${table(
  ["When it is", "Button to press", "Who may press it"],
  flow.moves.map((move) => [state(move.from), state(move.to), esc(move.by)])
)}`;
}

/** Rules, with what each refuses in the words it refuses with, when any of them does. */
function rulesTable(rows: Array<{ rule: ManualRule; on?: ManualLink }>): string {
  const refuses = rows.some(({ rule }) => rule.refusals?.length);
  const on = rows.some((row) => row.on);
  return table(
    [
      "Rule",
      ...(on ? ["Applies to"] : []),
      "Checked when",
      ...(refuses ? ["What it refuses"] : []),
    ],
    rows.map(({ rule, on: link }) => [
      esc(rule.name),
      ...(link ? [anchor(link)] : []),
      esc(rule.when),
      ...(refuses
        ? [
            rule.refusals?.length
              ? `<ul class="plain">${rule.refusals.map((words) => `<li>${esc(words)}</li>`).join("")}</ul>`
              : "&mdash;",
          ]
        : []),
    ])
  );
}

function savingOf(entity: ManualEntity): string {
  const parts: string[] = [];
  if (entity.rules?.length) {
    parts.push(rulesTable(entity.rules.map((rule) => ({ rule }))));
  }
  if (entity.processes?.length) {
    parts.push(`<p>It starts ${entity.processes.map(anchor).join(", ")}.</p>`);
  }
  return parts.length ? `<h5>What happens when it is saved</h5>\n${parts.join("\n")}` : "";
}

function accessOf(entity: ManualEntity): string {
  if (!entity.readers && !entity.writes?.length) return "";
  const readers = entity.readers?.length
    ? `<p>Seen by ${entity.readers.map((role) => `<b>${esc(role)}</b>`).join(", ")} and the Administrator. Nobody else has it on their menu.</p>`
    : "<p>Everybody who can sign in may open it.</p>";
  return `<h5>Who may use it</h5>
${readers}${
    entity.writes?.length
      ? `\n${table(
          ["Action", "Permitted to"],
          entity.writes.map((write) => [esc(write.action), write.roles.map(esc).join(", ")])
        )}`
      : ""
  }`;
}

function layoutOf(entity: ManualEntity): string {
  const layout = entity.layout;
  if (!layout) return "";
  const yes = (value: boolean): string => (value ? "Yes" : "No");
  const sectioned = layout.sections.length > 0;
  return `<details class="layout">
<summary>Where it appears</summary>
<p>The application opens this record in the <b>${esc(layout.window)}</b> window, on the <b>${esc(layout.tab)}</b> tab. These are its ${plural(layout.fields.length, "field")} &mdash; what the screen draws, in the order it draws them. An administrator can change any of this in Application Dictionary &rarr; Fields without regenerating the application.</p>
<div class="wide"><table>
<thead><tr><th>Column</th><th>Label</th>${sectioned ? "<th>Section</th><th>Place</th>" : ""}<th>On the form</th><th>In the list</th><th>Order</th><th>Read only</th></tr></thead>
<tbody>
${layout.fields
  .map(
    (field) =>
      `<tr><td><code>${esc(field.column)}</code></td> <td>${esc(field.label)}</td>${
        sectioned
          ? ` <td>${esc(field.section ?? "—")}</td> <td>${esc(field.place ?? "—")}</td>`
          : ""
      } <td>${yes(field.onForm)}</td> <td>${yes(field.inGrid)}</td> <td>${field.formSeq}</td> <td>${yes(field.readOnly)}</td> </tr>`
  )
  .join("\n")}
</tbody>
</table></div>
${layout.handlers?.length ? `<p class="detail">Lifecycle handlers: ${layout.handlers.map((name) => `<code>${esc(name)}</code>`).join(", ")}.</p>\n` : ""}</details>`;
}

function entitySection(entity: ManualEntity, reports: number): string {
  return `<section id="entity-${esc(entity.id)}" class="entity">
<h4>${esc(entity.name)}</h4>
${[
  entity.help ? prose(entity.help) : '<p class="missing">No help was written for this window.</p>',
  entity.tabHelp
    ? `<h5>Working on the ${esc(entity.tab ?? entity.name)} tab</h5>\n${prose(entity.tabHelp)}`
    : "",
  factsOf(entity, reports),
  entity.sections.some((section) => section.fields.length > 0) ? "<h5>What to fill in</h5>" : "",
  ...entity.sections
    .filter((section) => section.fields.length > 0)
    .map(
      (section) => `<h6>${esc(section.name)}</h6>
${section.help ? `<p class="section-help">${esc(section.help)}</p>\n` : ""}<dl class="fields">
${section.fields.map(fieldEntry).join("\n")}
</dl>`
    ),
  lifecycleOf(entity),
  savingOf(entity),
  accessOf(entity),
  entity.related?.length
    ? `<h5>Related records</h5>
<ul class="plain">
${entity.related.map((one) => `<li>${esc(one.words.replace("{name}", entity.name))} ${anchor(one.link)}.</li>`).join("\n")}
</ul>`
    : "",
  layoutOf(entity),
]
  .filter(Boolean)
  .join("\n")}
</section>`;
}

const WORKING: Array<[string, string]> = [
  [
    "Finding a record",
    "Open its window from the dashboard. The list searches, sorts and filters; selecting a row opens the record.",
  ],
  [
    "Adding and changing",
    "Press New for an empty form. A field marked with an asterisk has to be filled in before the record saves.",
  ],
  [
    "Saving",
    "A save puts the record in Draft and runs its rules and workflows together. If they accept it the record moves on. If one refuses, the record shows the reason and stays open to correct.",
  ],
  [
    "Status buttons",
    "A record with a lifecycle moves only by the buttons on it, and only the moves your role may make are offered. A record in a finished state is locked.",
  ],
  [
    "Help on screen",
    "The ? button on a window opens its help, its tab help and the help of every field.",
  ],
];

/** The page. */
export function renderManualPage(page: ManualPage): string {
  const entities = page.areas.flatMap((area) => area.entities);
  const rules = entities.flatMap((entity) =>
    (entity.rules ?? []).map((rule) => ({ entity, rule }))
  );
  const about = (to: string) => page.reports.filter((report) => report.entity?.to === to);
  const linkTo = (entity: ManualEntity): ManualLink => ({
    to: `entity-${entity.id}`,
    text: entity.name,
  });

  /** The colour of the area a record type belongs to; chapters about no area take the first. */
  const hues = new Map(
    page.areas.flatMap((area, i) =>
      area.entities.map((entity) => [`entity-${entity.id}`, `h${i % HUES}`])
    )
  );
  const hueOf = (to?: string): string => hues.get(to ?? "") ?? "h0";

  const tocEntry = (link: ManualLink): string =>
    `<li><a href="#${esc(link.to)}">${esc(link.text)}<span class="targetPageNumber"></span></a></li>`;
  const tocList = (heading: string, links: ManualLink[], hue = "h0"): string =>
    links.length
      ? `<p class="group ${hue}">${esc(heading)}</p>\n<ul class="${hue}">\n${links.map(tocEntry).join("\n")}\n</ul>`
      : "";
  const contents = `<nav class="toc" id="contents" aria-label="Contents">
<p class="product">Contents</p>
<div class="find"><label for="find">Find a record type or a field</label><input id="find" type="search" autocomplete="off"></div>
<p class="none" role="status" hidden></p>
${[
  tocList("Using the application", [
    { to: "overview", text: "What it is for" },
    { to: "working", text: "Working in it" },
    ...(page.accounts?.length ? [{ to: "signing-in", text: "Signing in and roles" }] : []),
    { to: "pending", text: "Sending a record, and Pending" },
    { to: "concurrent-edits", text: "Two people, one record" },
  ]),
  ...page.areas.map((area, i) => tocList(area.name, area.entities.map(linkTo), `h${i % HUES}`)),
  tocList("Reference", [
    ...(rules.length ? [{ to: "rules", text: "Business rules" }] : []),
    ...(page.processes.length ? [{ to: "processes", text: "Processes" }] : []),
    ...(page.reports.length ? [{ to: "reports", text: "Reports and dashboards" }] : []),
    { to: "how-it-was-built", text: "How it was built" },
  ]),
]
  .filter(Boolean)
  .join("\n")}
</nav>`;

  const counts = (
    [
      ["Kinds of record", entities.length],
      ["Business areas", page.areas.length],
      ["Rules", rules.length],
      ["Processes", page.processes.length],
      ["Reports", page.reports.length],
    ] as Array<[string, number]>
  ).filter(([, many]) => many > 0);

  const reportEntry = (report: ManualPage["reports"][number]): string =>
    `<div class="field"><dt>${esc(report.title)}</dt><dd>${report.help ? prose(report.help) : ""}</dd></div>`;
  const others = page.reports.filter(
    (report) => !entities.some((entity) => `entity-${entity.id}` === report.entity?.to)
  );
  const reportGroups = [
    ...entities.map((entity) => ({
      id: entity.id,
      name: entity.name,
      list: about(`entity-${entity.id}`),
    })),
    { id: "other", name: "Other reports", list: others },
  ].filter((group) => group.list.length > 0);

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(page.name)} &mdash; Manual</title>
<style>${STYLES}</style>
</head>
<body>
<div class="bar"><b>${esc(page.name)}</b><button type="button" aria-controls="contents" aria-expanded="false">Contents</button></div>
<div class="page" id="top">
<header class="cover">
<h1>${esc(page.name)}</h1>
<p>${esc(page.description)}</p>
<div class="stamp">Manual for version ${esc(page.version)} &middot; <time datetime="${esc(page.generatedAt)}">${esc(page.generatedAt)}</time></div>
<dl class="counts">
${counts.map(([what, many]) => `<div><dt>${what}</dt><dd>${many}</dd></div>`).join("\n")}
</dl>
${
  page.pdf
    ? `<a class="button" href="${esc(page.pdf)}" download>Download as PDF</a>`
    : `<button type="button" class="button"${page.pdfModule ? ` data-module="${esc(page.pdfModule)}">Download as PDF` : ">Print or save as PDF"}</button>`
}
</header>
${contents}
<main>
<section id="overview">
<h2>What it is for</h2>
${prose(page.about || page.description)}
<p>It keeps ${plural(entities.length, "kind")} of record${page.areas.length > 1 ? ` in ${page.areas.length} areas of the business` : ""}.</p>
<dl class="fields">
${page.areas
  .map(
    (area) =>
      `<div class="field ${hueOf(`entity-${area.entities[0]?.id}`)}"><dt class="named">${esc(area.name)}</dt><dd>${area.help ? prose(area.help) : ""}<p class="detail">${area.entities.map((entity) => anchor(linkTo(entity))).join(", ")}</p></dd></div>`
  )
  .join("\n")}
</dl>
</section>

<section id="working">
<h2>Working in it</h2>
<dl class="fields">
${WORKING.map(([what, how]) => `<div class="field"><dt>${what}</dt><dd><p>${how}</p></dd></div>`).join("\n")}
</dl>
</section>

${
  page.accounts?.length
    ? `<section id="signing-in">
<h2>Signing in, and what each role sees</h2>
<p>There is one account for each role to start with, so each can be looked at as itself. The Administrator sees everything, which makes it the account to compare the others against.</p>
${table(
  ["Role", "Account", "Records it can see"],
  page.accounts.map((account) => [
    esc(account.role),
    `<code>${esc(account.email)}</code>`,
    esc(account.sees),
  ])
)}
${
  page.password
    ? `<p>Every one of them uses the password <code>${esc(page.password)}</code>. Change it before this application holds anything real.</p>`
    : ""
}
</section>`
    : ""
}

<section id="pending">
<h2>Sending a record to somebody, and your Pending list</h2>
<p><b>Send</b>, beside a record's name, lists the roles that can open that kind of record and the people who hold one. Choose a person or a role, write a note, and the record is in that person's Pending list, or in that of everybody who holds the role. Sending gives nobody access they did not have.</p>
<p>The <b>Pending</b> tab beside each list holds the records sent to you or your role, with the note, and the records whose status you or your role can move. A record you were sent leaves it when you press <b>Mark as done</b> or move the record on; one sent to a role leaves everybody's list when the first of them does. A record in its last status is closed: it is on nobody's Pending list and cannot be sent.</p>
</section>

<section id="concurrent-edits">
<h2>When two people change the same record</h2>
<p>If somebody saved the record after you opened it, your save is not applied, so neither of you loses a change without seeing it. The ${
    page.stack === "browser" ? "form shows a panel" : "form opens a dialog"
  } listing the fields the other person changed, with their value and yours side by side, and marks the fields you both changed. It offers three choices:</p>
${table(
  ["Choice", "What happens"],
  [
    [
      "Reload their version",
      "Your unsaved edits are discarded and the form shows the record as it now stands.",
    ],
    [
      "Overwrite with mine",
      "Your values are saved over theirs. If a third person has saved in the meantime, you are asked again.",
    ],
    [
      "Keep editing",
      "Nothing is saved yet; the form stays open with your edits so you can change them first.",
    ],
  ]
)}
</section>

<section id="entities">
<h2>The windows</h2>
<p>One section for each: what its records are, how they are worked, every field on the form, the moves a record may make, and who may use it.</p>
</section>

${page.areas
  .map(
    (area, i) => `<section id="area-${i + 1}" class="area h${i % HUES}">
<div class="area-head"><h3>${esc(area.name)}</h3>${area.help ? `\n<p>${esc(area.help)}</p>` : ""}</div>
${area.entities
  .map((entity) => entitySection(entity, about(`entity-${entity.id}`).length))
  .join("\n\n")}
</section>`
  )
  .join("\n\n")}

${
  rules.length
    ? `<section id="rules">
<h2>Business rules</h2>
<p>Each is checked when a record is saved. A rule that refuses a save refuses it for everybody, the administrator included: it is about the business, not about permissions.</p>
${rulesTable(rules.map(({ entity, rule }) => ({ rule, on: linkTo(entity) })))}
</section>`
    : ""
}

${
  page.processes.length
    ? `<section id="processes">
<h2>Processes</h2>
<p>A process works on more than one record. Its steps run in order and stop at the first that fails.</p>
${page.processes
  .map(
    (process) => `<div id="process-${esc(process.id)}" class="process ${hueOf(process.on.to)}">
<h3>${esc(process.name)}</h3>
<p class="meta">On ${anchor(process.on)}${process.when ? `, ${esc(process.when)}` : ""}.</p>
${
  process.steps.length
    ? `<ol class="steps">\n${process.steps.map((step, i) => `<li><span class="n">${i + 1}</span><span>${esc(step.label)}${step.type ? ` ${tag(step.type)}` : ""}</span></li>`).join("\n")}\n</ol>`
    : ""
}
</div>`
  )
  .join("\n")}
</section>`
    : ""
}

${
  page.reports.length
    ? `<section id="reports">
<h2>Reports and dashboards</h2>
<p>Each report answers one question about the records described above.</p>
${(page.dashboards ?? [])
  .map(
    (board) => `<div class="board">
<h3>${esc(board.title)}</h3>
${board.role ? `<p class="meta">For ${esc(board.role)}</p>\n` : ""}${board.help ? prose(board.help) : ""}
<ul class="titles detail">${board.reports.map((title) => `<li>${esc(title)}</li>`).join("")}</ul>
</div>`
  )
  .join("\n")}
${reportGroups
  .map(
    (group) => `<div id="reports-${esc(group.id)}" class="about-one ${hueOf(`entity-${group.id}`)}">
<h3>${group.id === "other" ? esc(group.name) : `Reports about ${esc(group.name)}`}</h3>
<dl class="fields">
${group.list.map(reportEntry).join("\n")}
</dl>
</div>`
  )
  .join("\n")}
</section>`
    : ""
}

<section id="how-it-was-built">
<h2>How this application was built</h2>
<p>It was generated from a single model file that describes the records, the rules and the processes above. The database, the screens and this manual were all written from it.</p>
<p>This is the <b>${
    page.stack === "browser"
      ? "browser build</b>: it runs in a tab with nothing to install, on PostgreSQL compiled to WebAssembly"
      : "deployable build</b>: NestJS and TanStack Start source you can read, edit and run on your own server"
  }.</p>
</section>

<footer>
${esc(page.name)} ${esc(page.version)} &middot; ${plural(entities.length, "record type")} &middot; ${plural(rules.length, "rule")} &middot; ${plural(page.processes.length, "process", "processes")}
</footer>
</main>
</div>
<script>${SCRIPT}</script>
</body>
</html>
`;
}

/** What a stored rule says when it refuses: the message of each of its rows that prevents a save. */
export function refusalsIn(graph: string | object): string[] {
  type Row = Record<string, unknown>;
  type Table = { outputs?: Array<{ id: string; field: string }>; rules?: Row[] };
  let nodes: Array<{ content?: Table }>;
  try {
    const parsed = typeof graph === "string" ? JSON.parse(graph) : graph;
    nodes = parsed?.nodes ?? [{ content: parsed }];
  } catch {
    return [];
  }
  const said = new Set<string>();
  for (const node of nodes) {
    const outputs = node?.content?.outputs ?? [];
    const message = outputs.find((output) => output.field === "message")?.id;
    const action = outputs.find((output) => output.field === "action")?.id;
    if (!message || !action) continue;
    for (const row of node.content?.rules ?? []) {
      if (!/prevent|validation-error/.test(String(row[action] ?? ""))) continue;
      const words = String(row[message] ?? "")
        .trim()
        .replace(/^(['"])([\s\S]*)\1$/, "$2");
      if (words) said.add(words);
    }
  }
  return [...said];
}

/** Field logic (`@status@=won & @amount@>0`) as a reader would say it. */
export function logicInWords(logic: string, label: (column: string) => string): string {
  const SAYS: Record<string, string> = {
    "=": "is",
    "!": "is not",
    ">": "is more than",
    "<": "is less than",
    ">=": "is at least",
    "<=": "is at most",
  };
  return logic
    .split(/\s*([&|])\s*/)
    .map((part) => {
      if (part === "&") return "and";
      if (part === "|") return "or";
      const match = part.trim().match(/^@(\w+)@\s*(>=|<=|=|!|>|<)\s*(.*)$/);
      if (!match) return part;
      const value = match[3]!.replace(/^(['"])(.*)\1$/, "$2");
      if (value === "")
        return `${label(match[1]!)} ${match[2] === "!" ? "is filled in" : "is empty"}`;
      const shown = value === "Y" ? "Yes" : value === "N" ? "No" : value.replace(/_/g, " ");
      return `${label(match[1]!)} ${SAYS[match[2]!]} ${shown}`;
    })
    .join(" ");
}

/** Reference id -> what the form offers, in the words the dictionary uses for it. */
export const CONTROL_NAMES: Record<number, string> = {
  10: "Text",
  11: "Whole number",
  12: "Amount",
  13: "Identifier",
  14: "Long text",
  15: "Date",
  16: "Date and time",
  17: "List",
  18: "Table reference",
  19: "Lookup",
  20: "Yes / No",
  24: "Web address",
  27: "Colour",
  28: "JSON",
  29: "Password",
  30: "Email address",
  31: "Telephone",
};

const ROLLUP_WORDS: Record<string, string> = {
  sum: "total",
  avg: "average",
  min: "smallest",
  max: "largest",
  count: "number",
};

/** `rollup: sum(QuoteLineItem.line_total)`: where the figure comes from. */
export function rollupInWords(fn: string, child: string, column?: string, where?: string): string {
  return `Worked out on screen, not stored: the ${ROLLUP_WORDS[fn] ?? fn} of ${column ? `${column} over its ` : ""}${child} rows${where ? ` where ${where}` : ""}.`;
}

/** `calculated: round(@quantity@ * @unit_price@, 2)`, with the labels the form shows. */
export function formulaInWords(formula: string, label: (column: string) => string): string {
  const rounded = formula.trim().match(/^round\(([\s\S]*),\s*(\d+)\s*\)$/);
  const words = (rounded?.[1] ?? formula)
    .replace(/coalesce\(\s*(@\w+@)\s*,\s*0\s*\)/g, "$1")
    .replace(/\s*\*\s*/g, " × ")
    .replace(/\s*\/\s*/g, " ÷ ")
    .replace(/@(\w+)@/g, (_, column: string) => label(column))
    .trim();
  return `Worked out on screen, not stored: ${words}${rounded ? `, rounded to ${rounded[2]} decimal places` : ""}.`;
}

/** A name off the storage layer (`sales_manager`, `ClosedWonHandoff`) as words. */
export function inWords(name: string): string {
  return name
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}
