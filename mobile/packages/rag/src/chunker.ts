export interface ChunkOptions {
  /** Target chunk size in estimated tokens (Part II §71 keeps chunks small for a 0.6B model). */
  targetTokens?: number;
  overlapTokens?: number;
}

export interface TextChunk {
  sequenceNo: number;
  content: string;
  section?: string | undefined;
}

const HEADING_RE = /^(#{1,6})\s+(.+)$/;

const LIST_ITEM_RE = /^\s*(?:[-*]|\d+[.)])\s+/m;

/**
 * Structure-aware chunking: split on headings first so a chunk keeps its section label
 * (Part II §133 requires section-level provenance), then pack paragraphs up to the token target
 * with a small overlap so a procedure split across a boundary is still retrievable.
 */
export function chunkDocument(text: string, options: ChunkOptions = {}): TextChunk[] {
  const target = options.targetTokens ?? 180;
  const overlap = options.overlapTokens ?? 20;

  const sections: { section?: string; body: string[] }[] = [{ body: [] }];
  for (const line of text.split("\n")) {
    const heading = HEADING_RE.exec(line.trim());
    if (heading?.[2] !== undefined) {
      sections.push({ section: heading[2].trim(), body: [] });
    } else {
      sections[sections.length - 1]?.body.push(line);
    }
  }

  const chunks: TextChunk[] = [];
  let sequenceNo = 0;

  for (const section of sections) {
    const paragraphs = section.body.join("\n").split(/\n\s*\n/).map((p) => p.trim())
      .filter((p) => p.length > 0);

    let buffer: string[] = [];
    let bufferTokens = 0;

    const flush = (next: string): void => {
      if (buffer.length === 0) return;
      sequenceNo += 1;
      chunks.push({
        sequenceNo,
        content: buffer.join("\n\n"),
        ...(section.section === undefined ? {} : { section: section.section }),
      });
      // Carry the tail forward so the next chunk has context (overlap). A list carries nothing:
      // each item stands alone, and half of one repeated reads as a broken line when quoted.
      const tail = buffer[buffer.length - 1] ?? "";
      buffer = overlap > 0 && tail.length > 0 && !LIST_ITEM_RE.test(tail) && !LIST_ITEM_RE.test(next)
        ? [tail.split(/\s+/).slice(-overlap).join(" ")] : [];
      bufferTokens = buffer.reduce((n, p) => n + Math.ceil(p.length / 4), 0);
    };

    for (const paragraph of paragraphs) {
      // A paragraph longer than the whole target is split on sentence boundaries. Leaving it
      // whole would produce chunks several times the target, which is precisely what wrecks
      // retrieval precision and blows the context budget downstream (Part II §71).
      for (const piece of splitToTarget(paragraph, target)) {
        const tokens = Math.ceil(piece.length / 4);
        if (bufferTokens + tokens > target && bufferTokens > 0) flush(piece);
        buffer.push(piece);
        bufferTokens += tokens;
      }
    }
    if (buffer.join("").trim().length > 0) {
      sequenceNo += 1;
      chunks.push({
        sequenceNo,
        content: buffer.join("\n\n"),
        ...(section.section === undefined ? {} : { section: section.section }),
      });
    }
  }

  return chunks;
}

/** Packs a list's lines into pieces no larger than `target` tokens: an item is never cut in two. */
function splitList(paragraph: string, target: number): string[] {
  const pieces: string[] = [];
  let current = "";
  for (const line of paragraph.split("\n")) {
    if (current !== "" && Math.ceil((current.length + line.length) / 4) > target) {
      pieces.push(current);
      current = "";
    }
    current = current === "" ? line : `${current}\n${line}`;
  }
  if (current !== "") pieces.push(current);
  return pieces;
}

/** Splits a paragraph into pieces no larger than `target` tokens, preferring sentence ends. */
function splitToTarget(paragraph: string, target: number): string[] {
  if (Math.ceil(paragraph.length / 4) <= target) return [paragraph];
  if (LIST_ITEM_RE.test(paragraph)) {
    return splitList(paragraph, target).flatMap((p) => (p.includes("\n") ? [p] : splitSentences(p, target)));
  }
  return splitSentences(paragraph, target);
}

function splitSentences(paragraph: string, target: number): string[] {
  if (Math.ceil(paragraph.length / 4) <= target) return [paragraph];

  const sentences = paragraph.match(/[^.!?]+[.!?]+\s*|[^.!?]+$/g) ?? [paragraph];
  const pieces: string[] = [];
  let current = "";

  for (const sentence of sentences) {
    if (current !== "" && Math.ceil((current.length + sentence.length) / 4) > target) {
      pieces.push(current.trim());
      current = "";
    }
    // A single sentence longer than the target is cut on a word boundary rather than mid-word.
    if (Math.ceil(sentence.length / 4) > target) {
      const words = sentence.split(/\s+/);
      for (const word of words) {
        if (current !== "" && Math.ceil((current.length + word.length + 1) / 4) > target) {
          pieces.push(current.trim());
          current = "";
        }
        current += `${word} `;
      }
      continue;
    }
    current += sentence;
  }
  if (current.trim() !== "") pieces.push(current.trim());
  return pieces.filter((p) => p !== "");
}

/** Part II §73 — content checksum so ingestion can skip unchanged documents. */
export function checksum(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761) >>> 0;
    h2 = Math.imul(h2 ^ ch, 1597334677) >>> 0;
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}
