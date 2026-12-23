/**
 * Admin → Translations as a spreadsheet: what is written opens, and what comes
 * back is read whatever saved it. The browser application's copy is held to the
 * original, which both screens import.
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { toCsv } from "../../../templates/tanstack-start-nestjs/frontend/src/lib/csv";
import {
  parseCsv,
  planImport,
  readSheet,
  type SheetEntry,
  sheetRows,
  writeXlsx,
} from "../../../templates/tanstack-start-nestjs/frontend/src/lib/translation-sheet";

const TEMPLATES = join(import.meta.dirname, "../../../templates");
const HEADINGS = [
  "Default text",
  "Translation",
  "Default plural",
  "Plural translation",
  "Where",
  "Key",
];

const entries: SheetEntry[] = [
  { file: "dictionary", key: "window.order", source: "Order", sourcePlural: "Orders" },
  { file: "dictionary", key: "field.order.order.name", source: "Name" },
  { file: "dictionary", key: "field.item.item.name", source: "Name", text: "Nom" },
  { file: "ui", key: "common.save", source: "Save", text: "Sauver" },
  { file: "ui", key: "common.cancel", source: "Cancel" },
  { file: "ui", key: "record.rows_other", source: '{count} rows,\nin "all"' },
  { file: "ui", key: "translations.defaultText", source: "Default text" },
];
const written = () => sheetRows(HEADINGS, entries, (file) => file);
const filled = (translations: Record<string, [string, string?]>) =>
  written().map((row) => {
    const [text, plural] = translations[row[5]!] ?? [];
    return text === undefined ? row : [row[0]!, text, row[2]!, plural ?? row[3]!, row[4]!, row[5]!];
  });
const bytes = (text: string) => new TextEncoder().encode(text);
const saved = (plan: ReturnType<typeof planImport>) =>
  Object.fromEntries(plan.writes.map(({ write }) => [`${write.file}:${write.key}`, write.text]));

describe("a sheet of translations", () => {
  it("comes back from Excel's format and from CSV as it was written", async () => {
    const rows = filled({ "ui:record.rows_other": ["{count} lignes & <é>\nœ 日本 🙂"] });
    expect(await readSheet(writeXlsx("Translations: fr", rows, [50, 50]))).toEqual(rows);
    expect(await readSheet(bytes(`\ufeff${toCsv(rows[0]!, rows.slice(1))}`))).toEqual(rows);
  });

  it("tells of a text given two translations, and saves the one furthest down", () => {
    const plan = planImport(
      [
        ["Default text", "Translation"],
        ["Cancel", "Abbrechen"],
        ["Name", "Name"],
        ["Cancel", "Stornieren"],
        ["Name", "Name"],
      ],
      entries
    );
    expect(plan.conflicts).toEqual([
      { source: "Cancel", given: ["Abbrechen", "Stornieren"], used: "Stornieren" },
    ]);
    expect(saved(plan)["ui:common.cancel"]).toBe("Stornieren");
  });

  it("changes nothing until something is filled in", () => {
    expect(planImport(written(), entries)).toEqual({
      writes: [],
      same: 2,
      unknown: [],
      conflicts: [],
    });
  });

  it("saves the text and the plural, and says what a text takes the place of", () => {
    const plan = planImport(
      filled({
        "dictionary:window.order": ["Commande", "Commandes"],
        "ui:common.save": ["Enregistrer"],
      }),
      entries
    );
    expect(plan.writes).toEqual([
      {
        write: { file: "dictionary", key: "window.order", text: "Commande", plural: "Commandes" },
        source: "Order",
      },
      {
        write: { file: "ui", key: "common.save", text: "Enregistrer", plural: null },
        source: "Save",
        before: "Sauver",
      },
    ]);
  });

  it("never takes a translation away for an empty cell", () => {
    expect(planImport(filled({ "ui:common.save": [""] }), entries).writes).toEqual([]);
  });

  it("is read by what its columns hold, not by their order", () => {
    const moved = filled({ "ui:common.cancel": ["Annuler"] }).map((row) => [
      row[5]!,
      "a note",
      row[0]!,
      row[1]!,
    ]);
    expect(saved(planImport(moved, entries))).toEqual({ "ui:common.cancel": "Annuler" });
  });

  it("notes a default text that has changed since the sheet was made", () => {
    const old = filled({ "ui:common.cancel": ["Annuler"] }).map((row) =>
      row[0] === "Cancel" ? ["Abort", ...row.slice(1)] : row
    );
    expect(planImport(old, entries).writes[0]!.write).toMatchObject({
      text: "Annuler",
      source: "Abort",
    });
  });

  it("needs only the default text and its translation, and uses it wherever that is said", () => {
    const plan = planImport(
      [
        ["Default text", "Translation"],
        ["Name", "Libellé"],
        ["Nobody says this", "x"],
        [],
        ["Cancel", ""],
      ],
      entries
    );
    expect(saved(plan)).toEqual({
      "dictionary:field.order.order.name": "Libellé",
      "dictionary:field.item.item.name": "Libellé",
    });
    expect(plan.unknown).toEqual([3]);
  });

  it("refuses a sheet about something else", () => {
    expect(() =>
      planImport(
        [
          ["Town", "People"],
          ["Lyon", "500000"],
        ],
        entries
      )
    ).toThrow("unrecognised");
  });
});

describe("a file as other programs save it", () => {
  it("is read from a workbook: packed, its texts shared, a word in bold, an empty row", async () => {
    const own = readFileSync(join(import.meta.dirname, "fixtures/translations-own.xlsx"));
    const plan = planImport(await readSheet(new Uint8Array(own)), entries);
    expect(saved(plan)).toEqual({
      "dictionary:window.order": "Auftrag",
      "ui:common.save": "Speichern",
      "ui:common.cancel": "Abbrechen",
    });
    expect(plan.unknown).toEqual([5]);
  });

  it("is read with semicolons, as Excel writes CSV in French and German", () => {
    expect(parseCsv('Save, now;"Speichern; ""jetzt"""\r\nCancel;Abbrechen\r\n')).toEqual([
      ["Save, now", 'Speichern; "jetzt"'],
      ["Cancel", "Abbrechen"],
    ]);
    expect(parseCsv("sep=;\r\nSave;Speichern")).toEqual([["Save", "Speichern"]]);
  });

  it("is read in the encodings Excel saves", async () => {
    const want = [["Cancel", "Zurück"]];
    const text = "Cancel\tZurück";
    const wide = new Uint8Array(
      new Uint16Array([0xfeff, ...[...text].map((c) => c.charCodeAt(0))]).buffer
    );
    expect(await readSheet(wide)).toEqual(want);
    const windows = Uint8Array.from([...text].map((c) => c.charCodeAt(0)));
    expect(await readSheet(windows)).toEqual(want);
  });

  it("says why when it cannot be read", async () => {
    const problem = (data: number[]) =>
      readSheet(Uint8Array.from(data)).then(
        () => "read",
        (error) => error.problem
      );
    expect(await problem([0xd0, 0xcf, 0x11, 0xe0])).toBe("oldExcel");
    expect(await problem([0x50, 0x4b, 3, 4, 0, 0])).toBe("unreadable");
    expect(await problem([0x89, 0x50, 0x4e, 0x47, 0, 0])).toBe("unreadable");
  });
});

it("is the same code in the browser application", () => {
  const source = join(TEMPLATES, "tanstack-start-nestjs/frontend/src/lib/translation-sheet.ts");
  const built = execFileSync("bun", ["build", source, "--format", "esm", "--no-bundle"], {
    encoding: "utf-8",
    env: { ...process.env, BUN_OPTIONS: "" },
  });
  const carried = readFileSync(join(TEMPLATES, "wasm/ui/sheet.js"), "utf-8");
  expect(carried.replace(/^\/\*\*[\s\S]*?\*\/\s*/, "").trim()).toBe(built.trim());
});
