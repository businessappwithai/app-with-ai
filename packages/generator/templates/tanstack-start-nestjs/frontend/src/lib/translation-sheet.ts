/**
 * Translating in a spreadsheet: the sheet a translator is given, and what is read
 * back from the one they send.
 *
 * A sheet has each default text with its translation in the column to the right,
 * the same pair again for the plural, and the text's key. It is read by what the
 * columns hold, not by their headings or their order, so a sheet somebody made
 * themselves needs only two columns: the default text and its translation.
 *
 * No library: an .xlsx file is a zip of XML, and every browser can inflate and
 * parse both.
 *
 * The browser application carries this as `ui/sheet.js`, which is this file with
 * its types taken off:
 *   bun build <this file> --format esm --no-bundle
 */

export interface SheetEntry {
  file: string;
  key: string;
  /** The default text. */
  source: string;
  sourcePlural?: string;
  text?: string;
  plural?: string;
}

export interface SheetWrite {
  file: string;
  key: string;
  text: string;
  plural: string | null;
  /** The default text this was translated from, when it has changed since. */
  source?: string;
}

export interface SheetPlan {
  /** What to save, with the default text and the translation it takes the place of. */
  writes: Array<{ write: SheetWrite; source: string; before?: string }>;
  /** Translations the application has already. */
  same: number;
  /** Rows with a translation of something the application does not say, counted from 1. */
  unknown: number[];
  /** Texts the sheet gives two different translations. The one furthest down is saved. */
  conflicts: Array<{ source: string; given: string[]; used: string }>;
}

export type SheetProblem = "oldExcel" | "unreadable" | "unrecognised";

/** The file is not a sheet of translations. `problem` says in what way. */
export class SheetError extends Error {
  problem: SheetProblem;
  constructor(problem: SheetProblem) {
    super(problem);
    this.problem = problem;
  }
}

const idOf = (entry: { file: string; key: string }) => `${entry.file}:${entry.key}`;

/** Line ends as a spreadsheet may rewrite them, and space nobody can see. */
const tidy = (text: string | undefined) => (text ?? "").replace(/\r\n?/g, "\n").trim();

/** One row for each text, under `headings`: text, translation, plural, its translation, where, key. */
export function sheetRows(
  headings: string[],
  entries: SheetEntry[],
  where: (file: string) => string
): string[][] {
  return [
    headings,
    ...entries.map((entry) => [
      entry.source,
      entry.text ?? "",
      entry.sourcePlural ?? "",
      entry.plural ?? "",
      where(entry.file),
      idOf(entry),
    ]),
  ];
}

/** The column where most cells are something `known`, or -1. The first of two that are equal. */
function columnOf(rows: string[][], known: (cell: string) => boolean, taken: number[] = []): number {
  const counts: number[] = [];
  for (const row of rows) {
    row.forEach((cell, at) => {
      if (cell && !taken.includes(at) && known(cell)) counts[at] = (counts[at] ?? 0) + 1;
    });
  }
  let best = -1;
  counts.forEach((count, at) => {
    if (best < 0 || count > counts[best]!) best = at;
  });
  return best;
}

/** What a sheet would change. An empty cell changes nothing: it never takes a translation away. */
export function planImport(sheet: string[][], entries: SheetEntry[]): SheetPlan {
  const rows = sheet.map((row) => Array.from(row, tidy));
  const byId = new Map(entries.map((entry) => [idOf(entry), entry]));
  const bySource = new Map<string, SheetEntry[]>();
  const byPlural = new Map<string, SheetEntry[]>();
  const file = (into: Map<string, SheetEntry[]>, text: string, entry: SheetEntry) => {
    if (text) into.set(text, [...(into.get(text) ?? []), entry]);
  };
  for (const entry of entries) {
    file(bySource, tidy(entry.source), entry);
    file(byPlural, tidy(entry.sourcePlural), entry);
  }

  const keyAt = columnOf(rows, (cell) => byId.has(cell));
  const sourceAt = columnOf(rows, (cell) => bySource.has(cell), [keyAt]);
  if (sourceAt < 0 && keyAt < 0) throw new SheetError("unrecognised");
  const textAt = (sourceAt < 0 ? keyAt : sourceAt) + 1;
  // A pair of plurals is only looked for beside keys: "Orders" may be anything in a sheet without.
  const pluralAt =
    keyAt < 0 ? -1 : columnOf(rows, (cell) => byPlural.has(cell), [keyAt, sourceAt, textAt]);

  const heading = tidy(byId.get("ui:translations.defaultText")?.source);
  const found = new Map<string, { text: string; plural: string; from: string }>();
  const unknown: number[] = [];
  // Every translation the sheet gives each entry, to tell of one that is given two.
  const said = new Map<string, Set<string>>();
  rows.forEach((row, at) => {
    const text = textAt === keyAt ? "" : (row[textAt] ?? "");
    const plural = pluralAt < 0 ? "" : (row[pluralAt + 1] ?? "");
    if (!text && !plural) return;
    const source = row[sourceAt] ?? "";
    const named = byId.get(row[keyAt] ?? "");
    if (at === 0 && !named && (source === heading || !bySource.has(source))) return;
    // Without a key, a text is translated wherever the application says it.
    const meant = named ? [named] : (bySource.get(source) ?? []);
    if (meant.length === 0) unknown.push(at + 1);
    for (const entry of meant) {
      const id = idOf(entry);
      found.set(id, { text, plural, from: named ? source : "" });
      if (text) said.set(id, (said.get(id) ?? new Set()).add(text));
    }
  });

  const plan: SheetPlan = { writes: [], same: 0, unknown, conflicts: [] };
  const told = new Set<string>();
  for (const [id, texts] of said) {
    if (texts.size < 2) continue;
    const { source } = byId.get(id)!;
    const given = [...texts];
    const used = found.get(id)!.text || given.at(-1)!;
    // A text said in many places is told once.
    const line = JSON.stringify([source, given, used]);
    if (!told.has(line)) plan.conflicts.push({ source, given, used });
    told.add(line);
  }
  for (const [id, { text: given, plural: givenPlural, from }] of found) {
    const entry = byId.get(id)!;
    const text = given || tidy(entry.text);
    const plural = entry.sourcePlural ? givenPlural || tidy(entry.plural) : "";
    // A plural of a text that is not itself translated has nothing to stand beside.
    if (!text) continue;
    if (text === tidy(entry.text) && plural === tidy(entry.plural)) {
      plan.same += 1;
      continue;
    }
    plan.writes.push({
      write: {
        file: entry.file,
        key: entry.key,
        text,
        plural: plural || null,
        ...(from && from !== tidy(entry.source) ? { source: from } : {}),
      },
      source: entry.source,
      ...(entry.text ? { before: entry.text } : {}),
    });
  }
  return plan;
}

// ── Reading a file ───────────────────────────────────────────────────────────

/** The rows of the first sheet of an .xlsx file, or of a CSV file. */
export async function readSheet(bytes: Uint8Array<ArrayBuffer>): Promise<string[][]> {
  // The first bytes say what a file is, whatever it is called.
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new SheetError("oldExcel");
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    try {
      return await readXlsx(bytes);
    } catch (error) {
      if (error instanceof SheetError) throw error;
      throw new SheetError("unreadable");
    }
  }
  return parseCsv(decode(bytes));
}

/** Text as Excel saves it: UTF-8, UTF-16 for "Unicode text", or Windows' own for plain "CSV". */
function decode(bytes: Uint8Array<ArrayBuffer>): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder("windows-1252").decode(bytes);
  }
  if (text.includes("\0")) throw new SheetError("unreadable");
  return text;
}

/** Excel separates with a semicolon where a comma is the decimal mark, as in French and German. */
export function parseCsv(text: string): string[][] {
  const told = /^sep=(.)\r?\n/.exec(text);
  if (told) return splitCsv(text.slice(told[0].length), told[1]!);
  const paired = (rows: string[][]) => rows.filter((row) => row.length > 1).length;
  return [",", ";", "\t"]
    .map((separator) => splitCsv(text, separator))
    .reduce((best, rows) => (paired(rows) > paired(best) ? rows : best));
}

function splitCsv(text: string, separator: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const endCell = () => {
    // The apostrophe toCsv puts before what a spreadsheet would take for a formula.
    row.push(cell.replace(/^'(?=[=+\-@])/, ""));
    cell = "";
  };
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
  };
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[at + 1] === '"') {
        cell += '"';
        at += 1;
      } else quoted = false;
    } else if (char === '"' && cell === "") quoted = true;
    else if (char === separator) endCell();
    else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[at + 1] === "\n") at += 1;
      endRow();
    } else cell += char;
  }
  if (cell || row.length > 0) endRow();
  return rows;
}

async function inflate(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Response(bytes).body!.pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** A zip's files by name, each unpacked when it is asked for. */
function unzip(bytes: Uint8Array<ArrayBuffer>): (name: string) => Promise<string | null> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) throw new SheetError("unreadable");
  const files = new Map<string, { method: number; size: number; at: number }>();
  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left -= 1) {
    const [name, extra, comment] = [28, 30, 32].map((offset) => view.getUint16(at + offset, true));
    files.set(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + name!)), {
      method: view.getUint16(at + 10, true),
      size: view.getUint32(at + 20, true),
      at: view.getUint32(at + 42, true),
    });
    at += 46 + name! + extra! + comment!;
  }
  return async (name) => {
    const file = files.get(name);
    if (!file) return null;
    const start =
      file.at + 30 + view.getUint16(file.at + 26, true) + view.getUint16(file.at + 28, true);
    const packed = bytes.slice(start, start + file.size);
    return new TextDecoder().decode(file.method === 0 ? packed : await inflate(packed));
  };
}

const parseXml = (text: string) => new DOMParser().parseFromString(text, "application/xml");
const all = (node: Document | Element, name: string) => [...node.getElementsByTagNameNS("*", name)];

/** The words of a cell or a shared string, without the reading aids Japanese text may carry. */
const wordsOf = (node: Element) =>
  all(node, "t")
    .filter((part) => (part.parentNode as Element).localName !== "rPh")
    .map((part) => part.textContent ?? "")
    .join("")
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, code) => String.fromCharCode(Number.parseInt(code, 16)));

/** `C7` → 2. */
const columnIndex = (reference: string) =>
  [...reference.replace(/[^A-Z]/g, "")].reduce((sum, char) => sum * 26 + char.charCodeAt(0) - 64, 0) - 1;

async function readXlsx(bytes: Uint8Array<ArrayBuffer>): Promise<string[][]> {
  const open = unzip(bytes);
  const read = async (name: string) => {
    const text = await open(name);
    return text === null ? null : parseXml(text);
  };
  const [workbook, links, strings] = await Promise.all([
    read("xl/workbook.xml"),
    read("xl/_rels/workbook.xml.rels"),
    read("xl/sharedStrings.xml"),
  ]);
  const first = workbook && all(workbook, "sheet")[0];
  const id = first && [...first.attributes].find((each) => each.localName === "id" && each.prefix)?.value;
  const target = links && all(links, "Relationship").find((link) => link.getAttribute("Id") === id);
  const path = target?.getAttribute("Target") ?? "worksheets/sheet1.xml";
  const sheet = await read(path.startsWith("/") ? path.slice(1) : `xl/${path}`);
  if (!sheet) throw new SheetError("unreadable");

  const shared = strings ? all(strings, "si").map(wordsOf) : [];
  const rows: string[][] = [];
  for (const row of all(sheet, "row")) {
    const cells: string[] = [];
    for (const cell of all(row, "c")) {
      const reference = cell.getAttribute("r");
      const at = reference ? columnIndex(reference) : cells.length;
      const type = cell.getAttribute("t");
      const value = all(cell, "v")[0]?.textContent ?? "";
      while (cells.length < at) cells.push("");
      cells[at] =
        type === "inlineStr" ? wordsOf(cell) : type === "s" ? (shared[Number(value)] ?? "") : value;
    }
    // A row nobody wrote in is left out of the file; its number says how many.
    const number = Number(row.getAttribute("r") ?? rows.length + 1);
    while (rows.length < number - 1 && rows.length < 100_000) rows.push([]);
    rows.push(cells);
  }
  return rows;
}

// ── Writing one ──────────────────────────────────────────────────────────────

const escapeXml = (text: string) =>
  text
    // What XML cannot hold at all.
    .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const OFFICE = "http://schemas.openxmlformats.org";
const RELATIONS = `${OFFICE}/officeDocument/2006/relationships`;
const MAIN = `${OFFICE}/spreadsheetml/2006/main`;
const PART = "application/vnd.openxmlformats-officedocument.spreadsheetml";

/** An .xlsx file of one sheet: a bold first row that stays in view, and every cell text. */
export function writeXlsx(name: string, rows: string[][], widths: number[]): Uint8Array<ArrayBuffer> {
  const cell = (text: string, column: number, row: number) =>
    `<c r="${String.fromCharCode(65 + column)}${row + 1}" s="${row === 0 ? 1 : 2}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
  const sheet = `${XML}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths
    .map((width, at) => `<col min="${at + 1}" max="${at + 1}" width="${width}" customWidth="1"/>`)
    .join("")}</cols><sheetData>${rows
    .map((row, at) => `<row r="${at + 1}">${row.map((text, column) => cell(text, column, at)).join("")}</row>`)
    .join("")}</sheetData></worksheet>`;
  // Text format (49), so that a translation typed as "1/2" stays what was typed.
  const styles = `${XML}<styleSheet xmlns="${MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  // A sheet's name is at most 31 characters, without the ones Excel uses in formulas.
  const title = escapeXml(name.replace(/[[\]:*?/\\']/g, " ").slice(0, 31).trim() || "Sheet1");
  return zip({
    "[Content_Types].xml": `${XML}<Types xmlns="${OFFICE}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${PART}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${PART}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${PART}.styles+xml"/></Types>`,
    "_rels/.rels": `${XML}<Relationships xmlns="${OFFICE}/package/2006/relationships"><Relationship Id="rId1" Type="${RELATIONS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${XML}<workbook xmlns="${MAIN}" xmlns:r="${RELATIONS}"><sheets><sheet name="${title}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${XML}<Relationships xmlns="${OFFICE}/package/2006/relationships"><Relationship Id="rId1" Type="${RELATIONS}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${RELATIONS}/styles" Target="styles.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": sheet,
    "xl/styles.xml": styles,
  });
}

function crc32(bytes: Uint8Array): number {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

/** Files stored as they are: a sheet of texts is small, and this needs no compressor. */
function zip(files: Record<string, string>): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const local: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let at = 0;
  for (const [path, text] of Object.entries(files)) {
    const [name, data] = [encoder.encode(path), encoder.encode(text)];
    /* Shared by both headers: version, flags, method, time, date (1980-01-01),
       checksum, the two sizes, the length of the name, no extra field. */
    const about = new Uint8Array(26);
    const view = new DataView(about.buffer);
    view.setUint16(0, 20, true);
    view.setUint16(8, 0x21, true);
    view.setUint32(10, crc32(data), true);
    view.setUint32(14, data.length, true);
    view.setUint32(18, data.length, true);
    view.setUint16(22, name.length, true);
    local.push(Uint8Array.of(0x50, 0x4b, 3, 4), about, name, data);
    const tail = new Uint8Array(14);
    new DataView(tail.buffer).setUint32(10, at, true);
    central.push(Uint8Array.of(0x50, 0x4b, 1, 2, 20, 0), about, tail, name);
    at += 30 + name.length + data.length;
  }
  const size = central.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const view = new DataView(end.buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(8, Object.keys(files).length, true);
  view.setUint16(10, Object.keys(files).length, true);
  view.setUint32(12, size, true);
  view.setUint32(16, at, true);
  const out = new Uint8Array(at + size + 22);
  let offset = 0;
  for (const part of [...local, ...central, end]) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
