/**
 * The published EML validators, wired to a page.
 *
 * `guide/checker.js` and `guide/fixer.js` are the two files §1.3 and §8 of the
 * specification tells a language model to import before handing a model to
 * anyone. They are bundled from `language/checker.ts` and `language/fixer.ts` —
 * the same engines the command line runs, not a lighter web edition — and this
 * file is only a front end for them: it reads a document, calls `check` or
 * `checkAndFix`, and renders what comes back.
 *
 * That distinction matters more than it looks. If this page implemented its own
 * validation, a model could pass here and fail in the generator, and a reader
 * would have no way to tell which one was lying. Everything below goes through
 * the published modules, at the published URLs, so what this page says is what
 * `appwithai` will say.
 */

import {
  check,
  formatPreservation,
  formatReport,
  AUTO_FIXABLE,
  LANGUAGE_VERSION,
} from "../../guide/checker.js";
import { checkAndFix } from "../../guide/fixer.js";

const EXAMPLES = {
  crm: { path: "models/crm.eml.mmd", label: "crm.eml.mmd" },
  drug: { path: "models/drug-discovery.eml.mmd", label: "drug-discovery.eml.mmd" },
  hospital: {
    path: "models/hospital-management-system.eml.mmd",
    label: "hospital-management-system.eml.mmd",
  },
  dance: { path: "models/dance-studio.eml.mmd", label: "dance-studio.eml.mmd" },
  investment: {
    path: "models/investment-planning-wealth-management-system.eml.mmd",
    label: "investment-planning-wealth-management-system.eml.mmd",
  },
};

/**
 * A small document with four faults in it, so the failure path can be seen
 * without having to break an 1,100-line model by hand.
 *
 * One error the fixer cannot touch — an `%%index` on an entity nobody declared,
 * which needs a person to say whether the index or the entity was the mistake —
 * and three warnings it can: no document name, a foreign key that does not end
 * in `_id`, and an entity with no primary key. Pressing Check and then Check and
 * repair shows both halves of the contract: what gets repaired, and what is
 * handed back untouched because guessing would be worse.
 */
const BROKEN = `erDiagram
    %%enum OrderStatus: draft, placed, shipped

    CUSTOMER {
        uuid id PK
        string email
        string name
    }

    ORDER {
        uuid id PK
        uuid customer FK
        string status
        decimal total
    }

    ORDER_LINE {
        uuid order_id FK
        string sku
        int quantity
    }

    CUSTOMER ||--o{ ORDER : places
    ORDER ||--o{ ORDER_LINE : contains

    %%field ORDER.status enum: OrderStatus
    %%index SHIPMENT(order_id)
`;

const $ = (id) => document.getElementById(id);
/* `base` is the file a model was made from, when the reader gives one: null is no
   comparison, which is different from an empty file. */
const state = { label: "crm.eml.mmd", base: null, baseName: "" };
const against = (options = {}) => (state.base === null ? options : { ...options, baseline: state.base });

const verdictOf = (result, extra) => {
  // `check` reports its findings as `issues`; `checkAndFix` reports the ones
  // that survived the repair as `remaining`. Both call through here, and reading
  // only `issues` threw on the repair path — which took the whole handler down
  // with it, so "Check and repair" rendered nothing at all.
  const issues = result.issues ?? result.remaining ?? [];
  return {
    model_name: state.label,
    checker_error_count: result.counts.errors,
    checker_warning_count: result.counts.warnings,
    checker_info_count: result.counts.infos,
    codes: [...new Set(issues.filter((i) => i.severity === "error").map((i) => i.code))],
    ...extra,
  };
};

/* --------------------------------------------------------------- the model */

async function load(key) {
  for (const id of ["choice-crm", "choice-drug", "choice-hospital", "choice-dance", "choice-investment", "choice-broken", "choice-paste"]) {
    $(id).setAttribute("aria-pressed", String(id === `choice-${key}`));
  }

  if (key === "paste") {
    state.label = "your model";
    $("model").value = "";
    $("model").focus();
    reset();
    return;
  }

  if (key === "broken") {
    state.label = "tiny-shop.mmd";
    $("model").value = BROKEN;
    reset();
    return;
  }

  const example = EXAMPLES[key];
  state.label = example.label;
  $("model").value = "Loading…";
  reset();
  try {
    const response = await fetch(example.path, { cache: "no-store" });
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
    $("model").value = await response.text();
  } catch (error) {
    $("model").value = "";
    report(`<div class="failure">Could not load ${example.label}: ${escapeHtml(error.message)}</div>`);
  }
}

function reset() {
  $("check-result").classList.remove("is-shown");
  $("check-result").innerHTML = "";
  $("download-fixed").hidden = true;
}

/* ------------------------------------------------------------------ render */

function report(html) {
  $("check-result").innerHTML = html;
  $("check-result").classList.add("is-shown");
}

const cell = (value, label) =>
  `<div class="tally__cell"><span class="tally__value">${value}</span><span class="tally__label">${label}</span></div>`;

function tally(counts, extra = "") {
  return `<div class="tally">
    ${cell(counts.errors, "Errors")}
    ${cell(counts.warnings, "Warnings")}
    ${cell(counts.infos, "Infos")}
    ${extra}
  </div>`;
}

/**
 * One diagnostic per row, worst first — the order `check` already returns them
 * in, because the first line of a report should be the thing that stops the
 * generator rather than the thing that happened to be on an earlier line.
 */
function diagnostics(issues) {
  if (!issues.length) return "";
  return `<h4>Diagnostics</h4><ul class="diags">${issues
    .map(
      (issue) => `<li class="diag diag--${issue.severity}">
        <span class="diag__sev">${issue.severity}</span>
        <span class="diag__code">${escapeHtml(issue.code)}</span>
        ${issue.line ? `<span class="diag__line">line ${issue.line}</span>` : ""}
        <span class="diag__msg">${escapeHtml(issue.message)}</span>
        ${issue.hint ? `<span class="diag__hint">${escapeHtml(issue.hint)}</span>` : ""}
        ${issue.autoFixable ? `<span class="diag__hint"><b>Repairable</b> — “Check and repair” fixes this one.</span>` : ""}
      </li>`
    )
    .join("")}</ul>`;
}

/**
 * `EML004` is the one diagnostic that is usually not about the model at all.
 *
 * It is what an *enhanced specification* scores — the document a language model
 * writes about the application it would build, instead of the `.mmd` §1.2 asks
 * for. The checker is right and its message is accurate, but "empty document"
 * reads as a puzzle when the thing in the box is four hundred lines long, so
 * this says what it means in the reader's terms. Nothing here decides anything:
 * it renders only when the published checker has already returned the code.
 */
function notAModel(issues) {
  if (!issues.some((issue) => issue.code === "EML004")) return "";
  return `<p class="result__note"><b>This looks like a document about a model, not a model.</b>
    There is no <code>erDiagram</code>, <code>flowchart</code> or <code>stateDiagram-v2</code> in it,
    so there is nothing for the generator to read — headings and bullet lists describing entities are
    prose to the parser, however thorough they are. If a language model answered you with a
    specification, ask it again for the file itself: one <code>.mmd</code>, every line Mermaid or an
    EML <code>%%</code> directive, as
    <a href="../llms.txt">section 1 of llms.txt</a> requires. If it answered with a
    report that contains the model in a fenced block, paste the contents of that block here
    instead.</p>`;
}

function verdict(ok, counts) {
  if (ok && !counts.warnings) return `<div class="verdict verdict--ok">Clean. <code>appwithai generate</code> will accept this model.</div>`;
  if (ok) return `<div class="verdict verdict--warn">No errors, but ${counts.warnings} warning(s). Warnings describe something the generator accepts and quietly gets wrong — clear every one before you hand the model over.</div>`;
  return `<div class="verdict verdict--bad">${counts.errors} error(s). The generator would refuse this model; do not hand it over in this state.</div>`;
}

/**
 * What an enhancement did to the model it was made from. The comparison is the
 * published checker's; "Put back what was lost" is the published fixer's.
 */
function comparison(preservation) {
  if (!preservation) return "";
  const { missing, changed, restricted } = preservation.counts;
  const heading = preservation.preserved
    ? `<div class="verdict verdict--ok">Everything in ${escapeHtml(state.baseName)} is still there, unchanged.</div>`
    : `<div class="verdict verdict--warn">Compared with ${escapeHtml(state.baseName)}: ${missing} missing,
        ${changed} changed, ${restricted} newly restricted. Each one is right only if it was asked for.</div>`;
  const button =
    missing + changed > 0
      ? `<p><button type="button" class="btn" id="restore">Put back what was lost</button></p>`
      : "";
  return `${heading}<h4>Compared with the original</h4>
    <pre class="report"><code>${escapeHtml(formatPreservation(preservation).trimEnd())}</code></pre>${button}`;
}

/* The button is drawn with each report, so the click is caught where the report goes. */
$("check-result").addEventListener("click", (event) => {
  if (event.target.id !== "restore") return;
  $("model").value = checkAndFix($("model").value, against({ restore: true })).source;
  $("check").click();
});

/* ---------------------------------------------------------------- the runs */

$("check").addEventListener("click", () => {
  const source = $("model").value;
  if (!source.trim()) return report(`<div class="failure">There is no model to check.</div>`);

  const startedAt = performance.now();
  const result = check(source, against());
  $("download-fixed").hidden = !result.ok;
  report(
    verdict(result.ok, result.counts) +
      tally(result.counts) +
      comparison(result.preservation) +
      notAModel(result.issues) +
      diagnostics(result.issues) +
      `<h4>As text</h4><pre class="report"><code>${escapeHtml(formatReport(result))}</code></pre>`
  );
});

$("fix").addEventListener("click", () => {
  const source = $("model").value;
  if (!source.trim()) return report(`<div class="failure">There is no model to repair.</div>`);

  const startedAt = performance.now();
  const result = checkAndFix(source, against());
  $("model").value = result.source;

  const applied = result.fixes.filter((fix) => fix.applied);
  const extra = cell(applied.length, "Repairs");

  report(
    verdict(result.ok, result.counts) +
      tally(result.counts, extra) +
      (result.repaired
        ? `<h4>What was repaired</h4><ul class="diags">${applied
            .map(
              (fix) =>
                `<li class="diag diag--fixed"><span class="diag__sev">fixed</span>` +
                `<span class="diag__code">${escapeHtml(fix.code ?? "")}</span>` +
                `<span class="diag__msg">${escapeHtml(fix.message ?? fix.description ?? "repaired")}</span></li>`
            )
            .join("")}</ul>`
        : `<p class="result__note">Nothing was auto-repairable. The ${AUTO_FIXABLE.length} codes this can repair are
           <code>${AUTO_FIXABLE.join("</code>, <code>")}</code>; everything else needs a person or a
           model to decide what was meant.</p>`) +
      comparison(result.preservation) +
      notAModel(result.remaining) +
      diagnostics(result.remaining)
  );

  $("download-fixed").hidden = !result.ok;
});

/* The audit is the published function, not a copy: `audit-model.mjs` exports
   `audit(src, { check, checkAndFix, file })` with no file system and no network
   precisely so this page can run what the command line runs. It is loaded on the
   click, because a reader who only wants the checker should not fetch it. */
$("audit").addEventListener("click", async () => {
  const source = $("model").value;
  if (!source.trim()) return report(`<div class="failure">There is no model to audit.</div>`);

  try {
    const { audit } = await import("../../guide/audit-model.mjs");
    const result = audit(source, against({ check, checkAndFix, file: fileName(source) }));
    const items = (list, cls) =>
      list.map((label) => `<li class="diag ${cls}"><span class="diag__msg">${escapeHtml(label)}</span></li>`).join("");
    report(
      `<div class="verdict ${result.ok ? "verdict--ok" : "verdict--bad"}">${escapeHtml(result.score)}</div>` +
        comparison(result.preservation) +
        (result.failed.length ? `<h4>Failed</h4><ul class="diags">${items(result.failed, "diag--error")}</ul>` : "") +
        (result.notes.length ? `<h4>Notes</h4><ul class="diags">${items(result.notes, "diag--info")}</ul>` : "") +
        `<h4>Passed</h4><ul class="diags">${items(result.passed, "diag--fixed")}</ul>`
    );
  } catch (error) {
    report(`<div class="failure">Could not run the audit: ${escapeHtml(error.message)}</div>`);
  }
});

/**
 * Hand the document back as a file — but only a document the generator would
 * accept. The button appears when a run comes back with no errors, whether it
 * needed repairs or not, and stays hidden when errors remain: handing someone a
 * file that `appwithai generate` will refuse is the failure this page exists to
 * catch, not a convenience.
 *
 *
 * §1.4 asks for a file rather than a fenced block someone has to copy out of a
 * chat log, and the same courtesy applies here — including to the reader whose
 * model arrived as a fenced block in a report and was pasted into this box. The
 * name follows §1.2: the business name from `%%meta name:`, lower-cased and
 * hyphenated, so what lands in the downloads folder is what the specification
 * asked the model to deliver in the first place.
 */
function fileName(source) {
  const declared = source.match(/^\s*%%meta\s+name:\s*(.+)$/m)?.[1]?.trim();
  const slug = declared
    ?.toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (slug) return `${slug}.mmd`;
  return state.label.endsWith(".mmd") ? state.label : "model.mmd";
}

$("download-fixed").addEventListener("click", () => {
  const blob = new Blob([$("model").value], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName($("model").value);
  link.click();
  URL.revokeObjectURL(url);
});

/* ------------------------------------------------------------------- input */

$("choice-crm").addEventListener("click", () => load("crm"));
$("choice-drug").addEventListener("click", () => load("drug"));
$("choice-hospital").addEventListener("click", () => load("hospital"));
$("choice-dance").addEventListener("click", () => load("dance"));
$("choice-investment").addEventListener("click", () => load("investment"));
$("choice-broken").addEventListener("click", () => load("broken"));
$("choice-paste").addEventListener("click", () => {
  load("paste");
});

$("file").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  state.label = file.name;
  $("model").value = await file.text();
  for (const id of ["choice-crm", "choice-drug", "choice-hospital", "choice-dance", "choice-investment", "choice-broken", "choice-paste"]) {
    $(id).setAttribute("aria-pressed", "false");
  }
  reset();
});

$("base-file").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  state.base = await file.text();
  state.baseName = file.name;
  $("base-name").textContent = `Comparing with ${file.name}`;
  $("base-clear").hidden = false;
  reset();
});

$("base-clear").addEventListener("click", () => {
  state.base = null;
  state.baseName = "";
  $("base-file").value = "";
  $("base-name").textContent = "";
  $("base-clear").hidden = true;
  reset();
});

$("model").addEventListener("input", reset);

function escapeHtml(value) {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]
  );
}

/* Stamp the language version the published modules were built against, so the
   page cannot claim a version it is not actually running. */
for (const node of document.querySelectorAll("[data-eml-version]")) {
  node.textContent = LANGUAGE_VERSION;
}

/*
 * Stamp the real URLs of the published modules.
 *
 * The specification quotes them under appwithai.org, and the page is written
 * that way because that is what §8 says. But a reader looking at a staging
 * host, a fork's github.io address or a local server would be copying a URL that
 * does not serve them the file in front of them. So each one is resolved against
 * this document's own origin and written in — the text always names the host
 * that is actually answering.
 */
for (const node of document.querySelectorAll("[data-url]")) {
  node.textContent = new URL(node.dataset.url, window.location.href).href;
}

await load("crm");
