/**
 * Translating in a spreadsheet: `frontend/src/lib/translation-sheet.ts` of the
 * NestJS stack with its types taken off, which is where to read and change it.
 * This application has no build step, so it carries the JavaScript:
 *   bun build <that file> --format esm --no-bundle
 * Held to it by generators/__tests__/translation-sheet.test.ts.
 */

export class SheetError extends Error {
  problem;
  constructor(problem) {
    super(problem);
    this.problem = problem;
  }
}
const idOf = (entry) => `${entry.file}:${entry.key}`;
const tidy = (text) => (text ?? "").replace(/\r\n?/g, `
`).trim();
export function sheetRows(headings, entries, where) {
  return [
    headings,
    ...entries.map((entry) => [
      entry.source,
      entry.text ?? "",
      entry.sourcePlural ?? "",
      entry.plural ?? "",
      where(entry.file),
      idOf(entry)
    ])
  ];
}
function columnOf(rows, known, taken = []) {
  const counts = [];
  for (const row of rows) {
    row.forEach((cell, at) => {
      if (cell && !taken.includes(at) && known(cell))
        counts[at] = (counts[at] ?? 0) + 1;
    });
  }
  let best = -1;
  counts.forEach((count, at) => {
    if (best < 0 || count > counts[best])
      best = at;
  });
  return best;
}
export function planImport(sheet, entries) {
  const rows = sheet.map((row) => Array.from(row, tidy));
  const byId = new Map(entries.map((entry) => [idOf(entry), entry]));
  const bySource = new Map;
  const byPlural = new Map;
  const file = (into, text, entry) => {
    if (text)
      into.set(text, [...into.get(text) ?? [], entry]);
  };
  for (const entry of entries) {
    file(bySource, tidy(entry.source), entry);
    file(byPlural, tidy(entry.sourcePlural), entry);
  }
  const keyAt = columnOf(rows, (cell) => byId.has(cell));
  const sourceAt = columnOf(rows, (cell) => bySource.has(cell), [keyAt]);
  if (sourceAt < 0 && keyAt < 0)
    throw new SheetError("unrecognised");
  const textAt = (sourceAt < 0 ? keyAt : sourceAt) + 1;
  const pluralAt = keyAt < 0 ? -1 : columnOf(rows, (cell) => byPlural.has(cell), [keyAt, sourceAt, textAt]);
  const heading = tidy(byId.get("ui:translations.defaultText")?.source);
  const found = new Map;
  const unknown = [];
  const said = new Map;
  rows.forEach((row, at) => {
    const text = textAt === keyAt ? "" : row[textAt] ?? "";
    const plural = pluralAt < 0 ? "" : row[pluralAt + 1] ?? "";
    if (!text && !plural)
      return;
    const source = row[sourceAt] ?? "";
    const named = byId.get(row[keyAt] ?? "");
    if (at === 0 && !named && (source === heading || !bySource.has(source)))
      return;
    const meant = named ? [named] : bySource.get(source) ?? [];
    if (meant.length === 0)
      unknown.push(at + 1);
    for (const entry of meant) {
      const id = idOf(entry);
      found.set(id, { text, plural, from: named ? source : "" });
      if (text)
        said.set(id, (said.get(id) ?? new Set).add(text));
    }
  });
  const plan = { writes: [], same: 0, unknown, conflicts: [] };
  const told = new Set;
  for (const [id, texts] of said) {
    if (texts.size < 2)
      continue;
    const { source } = byId.get(id);
    const given = [...texts];
    const used = found.get(id).text || given.at(-1);
    const line = JSON.stringify([source, given, used]);
    if (!told.has(line))
      plan.conflicts.push({ source, given, used });
    told.add(line);
  }
  for (const [id, { text: given, plural: givenPlural, from }] of found) {
    const entry = byId.get(id);
    const text = given || tidy(entry.text);
    const plural = entry.sourcePlural ? givenPlural || tidy(entry.plural) : "";
    if (!text)
      continue;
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
        ...from && from !== tidy(entry.source) ? { source: from } : {}
      },
      source: entry.source,
      ...entry.text ? { before: entry.text } : {}
    });
  }
  return plan;
}
export async function readSheet(bytes) {
  if (bytes[0] === 208 && bytes[1] === 207)
    throw new SheetError("oldExcel");
  if (bytes[0] === 80 && bytes[1] === 75) {
    try {
      return await readXlsx(bytes);
    } catch (error) {
      if (error instanceof SheetError)
        throw error;
      throw new SheetError("unreadable");
    }
  }
  return parseCsv(decode(bytes));
}
function decode(bytes) {
  if (bytes[0] === 255 && bytes[1] === 254)
    return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 254 && bytes[1] === 255)
    return new TextDecoder("utf-16be").decode(bytes);
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder("windows-1252").decode(bytes);
  }
  if (text.includes("\x00"))
    throw new SheetError("unreadable");
  return text;
}
export function parseCsv(text) {
  const told = /^sep=(.)\r?\n/.exec(text);
  if (told)
    return splitCsv(text.slice(told[0].length), told[1]);
  const paired = (rows) => rows.filter((row) => row.length > 1).length;
  return [",", ";", "\t"].map((separator) => splitCsv(text, separator)).reduce((best, rows) => paired(rows) > paired(best) ? rows : best);
}
function splitCsv(text, separator) {
  const rows = [];
  let row = [];
  let cell = "";
  let quoted = false;
  const endCell = () => {
    row.push(cell.replace(/^'(?=[=+\-@])/, ""));
    cell = "";
  };
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
  };
  for (let at = 0;at < text.length; at += 1) {
    const char = text[at];
    if (quoted) {
      if (char !== '"')
        cell += char;
      else if (text[at + 1] === '"') {
        cell += '"';
        at += 1;
      } else
        quoted = false;
    } else if (char === '"' && cell === "")
      quoted = true;
    else if (char === separator)
      endCell();
    else if (char === `
` || char === "\r") {
      if (char === "\r" && text[at + 1] === `
`)
        at += 1;
      endRow();
    } else
      cell += char;
  }
  if (cell || row.length > 0)
    endRow();
  return rows;
}
async function inflate(bytes) {
  const stream = new Response(bytes).body.pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
function unzip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 101010256)
    end -= 1;
  if (end < 0)
    throw new SheetError("unreadable");
  const files = new Map;
  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true);left > 0; left -= 1) {
    const [name, extra, comment] = [28, 30, 32].map((offset) => view.getUint16(at + offset, true));
    files.set(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + name)), {
      method: view.getUint16(at + 10, true),
      size: view.getUint32(at + 20, true),
      at: view.getUint32(at + 42, true)
    });
    at += 46 + name + extra + comment;
  }
  return async (name) => {
    const file = files.get(name);
    if (!file)
      return null;
    const start = file.at + 30 + view.getUint16(file.at + 26, true) + view.getUint16(file.at + 28, true);
    const packed = bytes.slice(start, start + file.size);
    return new TextDecoder().decode(file.method === 0 ? packed : await inflate(packed));
  };
}
const parseXml = (text) => new DOMParser().parseFromString(text, "application/xml");
const all = (node, name) => [...node.getElementsByTagNameNS("*", name)];
const wordsOf = (node) => all(node, "t").filter((part) => part.parentNode.localName !== "rPh").map((part) => part.textContent ?? "").join("").replace(/_x([0-9A-Fa-f]{4})_/g, (_, code) => String.fromCharCode(Number.parseInt(code, 16)));
const columnIndex = (reference) => [...reference.replace(/[^A-Z]/g, "")].reduce((sum, char) => sum * 26 + char.charCodeAt(0) - 64, 0) - 1;
async function readXlsx(bytes) {
  const open = unzip(bytes);
  const read = async (name) => {
    const text = await open(name);
    return text === null ? null : parseXml(text);
  };
  const [workbook, links, strings] = await Promise.all([
    read("xl/workbook.xml"),
    read("xl/_rels/workbook.xml.rels"),
    read("xl/sharedStrings.xml")
  ]);
  const first = workbook && all(workbook, "sheet")[0];
  const id = first && [...first.attributes].find((each) => each.localName === "id" && each.prefix)?.value;
  const target = links && all(links, "Relationship").find((link) => link.getAttribute("Id") === id);
  const path = target?.getAttribute("Target") ?? "worksheets/sheet1.xml";
  const sheet = await read(path.startsWith("/") ? path.slice(1) : `xl/${path}`);
  if (!sheet)
    throw new SheetError("unreadable");
  const shared = strings ? all(strings, "si").map(wordsOf) : [];
  const rows = [];
  for (const row of all(sheet, "row")) {
    const cells = [];
    for (const cell of all(row, "c")) {
      const reference = cell.getAttribute("r");
      const at = reference ? columnIndex(reference) : cells.length;
      const type = cell.getAttribute("t");
      const value = all(cell, "v")[0]?.textContent ?? "";
      while (cells.length < at)
        cells.push("");
      cells[at] = type === "inlineStr" ? wordsOf(cell) : type === "s" ? shared[Number(value)] ?? "" : value;
    }
    const number = Number(row.getAttribute("r") ?? rows.length + 1);
    while (rows.length < number - 1 && rows.length < 1e5)
      rows.push([]);
    rows.push(cells);
  }
  return rows;
}
const escapeXml = (text) => text.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
`;
const OFFICE = "http://schemas.openxmlformats.org";
const RELATIONS = `${OFFICE}/officeDocument/2006/relationships`;
const MAIN = `${OFFICE}/spreadsheetml/2006/main`;
const PART = "application/vnd.openxmlformats-officedocument.spreadsheetml";
export function writeXlsx(name, rows, widths) {
  const cell = (text, column, row) => `<c r="${String.fromCharCode(65 + column)}${row + 1}" s="${row === 0 ? 1 : 2}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(text)}</t></is></c>`;
  const sheet = `${XML}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((width, at) => `<col min="${at + 1}" max="${at + 1}" width="${width}" customWidth="1"/>`).join("")}</cols><sheetData>${rows.map((row, at) => `<row r="${at + 1}">${row.map((text, column) => cell(text, column, at)).join("")}</row>`).join("")}</sheetData></worksheet>`;
  const styles = `${XML}<styleSheet xmlns="${MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1" applyNumberFormat="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const title = escapeXml(name.replace(/[[\]:*?/\\']/g, " ").slice(0, 31).trim() || "Sheet1");
  return zip({
    "[Content_Types].xml": `${XML}<Types xmlns="${OFFICE}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${PART}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${PART}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${PART}.styles+xml"/></Types>`,
    "_rels/.rels": `${XML}<Relationships xmlns="${OFFICE}/package/2006/relationships"><Relationship Id="rId1" Type="${RELATIONS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${XML}<workbook xmlns="${MAIN}" xmlns:r="${RELATIONS}"><sheets><sheet name="${title}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `${XML}<Relationships xmlns="${OFFICE}/package/2006/relationships"><Relationship Id="rId1" Type="${RELATIONS}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${RELATIONS}/styles" Target="styles.xml"/></Relationships>`,
    "xl/worksheets/sheet1.xml": sheet,
    "xl/styles.xml": styles
  });
}
function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0;bit < 8; bit += 1)
      crc = crc >>> 1 ^ (crc & 1 ? 3988292384 : 0);
  }
  return ~crc >>> 0;
}
function zip(files) {
  const encoder = new TextEncoder;
  const local = [];
  const central = [];
  let at = 0;
  for (const [path, text] of Object.entries(files)) {
    const [name, data] = [encoder.encode(path), encoder.encode(text)];
    const about = new Uint8Array(26);
    const view = new DataView(about.buffer);
    view.setUint16(0, 20, true);
    view.setUint16(8, 33, true);
    view.setUint32(10, crc32(data), true);
    view.setUint32(14, data.length, true);
    view.setUint32(18, data.length, true);
    view.setUint16(22, name.length, true);
    local.push(Uint8Array.of(80, 75, 3, 4), about, name, data);
    const tail = new Uint8Array(14);
    new DataView(tail.buffer).setUint32(10, at, true);
    central.push(Uint8Array.of(80, 75, 1, 2, 20, 0), about, tail, name);
    at += 30 + name.length + data.length;
  }
  const size = central.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const view = new DataView(end.buffer);
  view.setUint32(0, 101010256, true);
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
