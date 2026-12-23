/**
 * The browser application's labels and translations.
 *
 * Its Application Dictionary is the source of the English labels, in one
 * direction; its screens and its API read them in the reader's language. The
 * first half drives the real server on a real PGlite, in a child process because
 * PGlite will not load under jsdom. The second reads the sources: a key nobody
 * wrote shows as a key on a screen, and one nobody asks for is work for a
 * translator and nothing else.
 */

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { placeholders as said } from "../../../../templates/wasm/server/lib/say.js";
import { neededKeys as neededInBrowser } from "../../../../templates/wasm/server/lib/catalogue.js";
import messages from "../../../../templates/wasm/server/words.en.js";
import ui from "../../../../templates/wasm/ui/words.en.js";
import { neededKeys, placeholders } from "../../../i18n/catalogue";

function exercise() {
  try {
    const stdout = execFileSync("bun", [join(import.meta.dirname, "fixtures/exercise-i18n.ts")], {
      encoding: "utf-8",
      timeout: 120_000,
      env: { ...process.env, BUN_OPTIONS: "" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    return JSON.parse(stdout.trim().split("\n").pop() ?? "");
  } catch (error) {
    const { stderr } = error as { stderr?: string };
    throw new Error(`The labels fixture failed.\n${stderr ?? ""}`, { cause: error });
  }
}

const report = exercise();

describe("the labels of a browser application", () => {
  it("are written from its dictionary: windows, tabs, fields, sections, lists and statuses", () => {
    expect(report.english).toMatchObject({
      "window.order": { name: "Order", plural: "Orders" },
      "tab.order.order": { name: "Order", plural: "Orders" },
      "field.order.order.due_on": { name: "Due On" },
      "group.order.order.the_order": { name: "The order" },
      "category.selling": { name: "Selling" },
      "enum.order_status.closed_won": { name: "Closed Won" },
      "state.order.closed_won": { name: "Closed won" },
      "action.order.reopen": { name: "Reopen" },
    });
  });

  it("are found by the keys the fields carry", () => {
    expect(report.fields.reference).toEqual([
      "field.order.order.reference",
      "group.order.order.the_order",
    ]);
    expect(report.statusValues).toMatchObject({ closed_won: "state.order.closed_won" });
  });

  it("follow a field when it is renamed, and leave its translation alone but marked", () => {
    expect(report.renamed).toEqual({
      status: 200,
      english: { name: "Order number" },
      french: { name: "Référence" },
      blank: 400,
    });
    expect(report.changed).toEqual([
      expect.objectContaining({ key: "field.order.order.reference", source: "Order number" }),
    ]);
  });

  it("are shown only for what the reader may read", () => {
    expect(report.noSession).toBe(401);
    expect(report.clerkKeys).toContain("window.order");
    expect(report.clerkKeys.filter((key: string) => /memo/.test(key))).toEqual([]);
  });
});

describe("its translations", () => {
  it("are an administrator's to write", () => {
    expect(report.clerkMayNot).toEqual([403, 403, 403, 403]);
    // Added, there already, not a language, and the default one cannot be removed.
    expect(report.added).toEqual([201, 409, 400, 400]);
    expect(report.removeUsed).toBe(409);
    expect(report.writes.unknownPlaceholder).toBe(400);
    expect(report.writes.unknownKey).toBe(404);
  });

  it("are shown where there is one, and English where there is none", () => {
    expect(report.french.labels["window.order"]).toEqual({ name: "Commande", plural: "Commandes" });
    expect(report.french.labels["window.memo"]).toEqual({ name: "Memo", plural: "Memos" });
    expect([report.french.region, report.french.unknown]).toEqual(["fr", "en"]);
    // Read before French was added, and with no session: the sign-in screen's words.
    expect(report.signInWords).toEqual({ status: 200, locale: "en", signIn: "Sign in" });
  });

  it("have a text for each way a language counts", () => {
    expect(report.writes.counted).toEqual([
      "record.rows_many",
      "record.rows_one",
      "record.rows_other",
    ]);
  });

  it("are what the API refuses in, with the field called by its label", () => {
    const { english, french, logic, record, unwritten } = report.refusals;
    expect(english.body).toMatchObject({
      message: "Validation failed",
      detail: ["Reference is required"],
    });
    expect(french.body).toMatchObject({
      message: "La validation a échoué",
      detail: ["Référence est obligatoire"],
    });
    expect(logic.body.detail).toEqual(["Due On est obligatoire quand @rush@=Y"]);
    expect(record.body.message).toMatch(/^Aucun enregistrement Commande : 0{8}/);
    expect(unwritten.body.message).toBe("No route for GET /nowhere");
  });
});

// ── The sources ──────────────────────────────────────────────────────────────

const ROOT = join(import.meta.dirname, "../../../../templates/wasm");
const sources = (directory: string, skip: RegExp): Array<[string, string]> =>
  readdirSync(join(ROOT, directory), { recursive: true, encoding: "utf-8" })
    .filter((file) => file.endsWith(".js") && !skip.test(file))
    .map((file) => [
      file,
      readFileSync(join(ROOT, directory, file), "utf-8").replace(/\/\*[\s\S]*?\*\//g, ""),
    ]);

const whole = (key: string) => key.replace(/_(one|other)$/, "");
// The reporting application is a preview of another product and keeps its own words.
const screens = sources("ui", /words\.en|report-|er-kit/);
const server = sources("server", /words\.en|report-|reporting/);

describe.each([
  ["the screens", screens, /\b(?:t|rich)\(\s*"([^"]+)"/g, ui as Record<string, string>],
  ["the API", server, /\bsay\(\s*"([^"]+)"/g, messages as Record<string, string>],
])("the words of %s", (_name, files, call, words) => {
  const all = new Set(Object.keys(words).map(whole));

  it("has every key asked for, and asks for every key there", () => {
    const text = files.map(([, source]) => source).join("\n");
    expect([...text.matchAll(call)].map(([, key]) => key).filter((key) => !all.has(key!))).toEqual(
      []
    );
    const unused = [...all].filter(
      // `${key}In` is how database errors name their columns.
      (key) => !text.includes(`"${key}"`) && !text.includes(`"${key.replace(/In$/, "")}"`)
    );
    expect(unused).toEqual([]);
  });

  it("gives every placeholder a value", () => {
    const wrong = files.flatMap(([file, source]) =>
      [...source.matchAll(call)].flatMap((match) => {
        const rest = source.slice(match.index, match.index + 700);
        const text = words[match[1]!] ?? words[`${match[1]}_other`] ?? "";
        return placeholders(text)
          .filter((name) => !new RegExp(`\\b${name}\\b`).test(rest))
          .map((name) => `${file}: ${match[1]} has no ${name}`);
      })
    );
    expect(wrong).toEqual([]);
  });

  it("has both forms of a text that counts", () => {
    for (const key of Object.keys(words)) {
      if (key.endsWith("_one")) expect(words).toHaveProperty([key.replace(/one$/, "other")]);
    }
  });
});

describe("a sheet of translations", () => {
  it("is saved in one go, and says in the reader's language what could not be", () => {
    const { answered, memo, save, ...refused } = report.sheet;
    expect(answered.status).toBe(200);
    expect(answered.body.saved).toBe(2);
    expect(answered.body.refused.map(({ key }: { key: string }) => key)).toEqual([
      "common.cancel",
      "no.suchKey",
    ]);
    expect(answered.body.refused[1].message).toBe("Aucun texte ne s'appelle no.suchKey.");
    expect(memo).toEqual({ name: "Mémo", plural: "Mémos" });
    // It was translated from a default text that is no longer the one there is.
    expect(save).toMatchObject({ text: "Enregistrer", changed: true });
    expect(refused).toEqual({ clerk: 403, notAList: 400, tooMany: 400, notATranslation: 400 });
  });
});

describe("clearing a language", () => {
  it("removes every translation, so that the language can then be removed", () => {
    expect(report.cleared).toEqual({ clerk: 403, some: true, left: 0, removed: 204 });
  });
});

describe("the sources of a browser application", () => {
  it("draw no text of their own", () => {
    const own = screens.flatMap(([file, source]) =>
      [
        // A child of `el`, or an attribute somebody reads or hears.
        ...source.matchAll(/el\("[^"]+",(?: \{[^}]*\},)?\s*"([A-Z][a-z]+[^"]*)"/g),
        ...source.matchAll(
          /(?:title|placeholder|"aria-label"|label|hint): ["`]([A-Za-z]{2}[^"`]*)["`]/g
        ),
        ...source.matchAll(/(?:toast|empty|spinner)\(\s*["`]([A-Za-z][^"`]*)["`]/g),
      ]
        .map(([, text]) => text!)
        // A product, and what the reporting application is told in its own words.
        .filter((text) => !/^PostgreSQL 18$|^Your reporting session/.test(text))
        .map((text) => `${file}: ${text}`)
    );
    expect(own).toEqual([]);
  });

  it("refuse with no message of their own", () => {
    const own = server.flatMap(([file, source]) =>
      [
        ...source.matchAll(
          /(?:badRequest|notFound|forbidden|unauthorized|conflict)\(\s*["`]([^"`]+)/g
        ),
      ].map(([, text]) => `${file}: ${text}`)
    );
    expect(own).toEqual([]);
  });

  it("read what a language needs as the other stack does", () => {
    const forms = new Intl.PluralRules("ar").resolvedOptions().pluralCategories;
    for (const words of [ui, messages] as Array<Record<string, string>>) {
      expect([...neededInBrowser(words, forms)]).toEqual([...neededKeys(words, forms)]);
      for (const text of Object.values(words)) expect(said(text)).toEqual(placeholders(text));
    }
  });
});
