/**
 * What an ingestion agent reads, and who it reads it from.
 *
 * A message is untrusted input. Everything here is about reducing it to plain text with stable
 * offsets (the spans a value is traced back to) and about deciding, before any model sees a word
 * of it, whether the sender may be heard at all.
 */

import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/** Longest source text an agent reads. Anything beyond it is not read and not quoted. */
export const MAX_SOURCE_CHARS = 20_000;

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/** Markup reduced to its text. Only used for a message that carries no plain-text part. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6])\s*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, entity: string) => {
      if (entity.startsWith("#x") || entity.startsWith("#X")) {
        const code = Number.parseInt(entity.slice(2), 16);
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : " ";
      }
      if (entity.startsWith("#")) {
        const code = Number.parseInt(entity.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : " ";
      }
      return NAMED_ENTITIES[entity.toLowerCase()] ?? whole;
    });
}

/**
 * Plain text with one spelling of a line break, no control characters and no runs of blank
 * lines. The result is what the model is shown and what a quoted span must be found in.
 */
export function normalizeText(raw: string, max: number = MAX_SOURCE_CHARS): string {
  return raw
    .replace(/\r\n?/g, "\n")
    // eslint-disable-next-line no-control-regex -- stripping them is the point
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, max);
}

/** The bare address of `Name <a@b>` or `a@b`, lower-cased; null when there is none. */
export function senderAddress(from: string | null | undefined): string | null {
  if (!from) return null;
  const bracketed = /<([^<>\s]+@[^<>\s]+)>/.exec(from);
  const candidate = (bracketed?.[1] ?? from).trim().toLowerCase();
  return /^[^\s@<>]+@[^\s@<>]+$/.test(candidate) ? candidate : null;
}

/**
 * Whether an address is on the list. An entry is an address (`ap@supplier.example`) or a whole
 * domain (`@supplier.example`). An empty list admits nobody: an agent that was never told whom to
 * listen to listens to no one.
 */
export function senderAllowed(sender: string | null, allowed: readonly string[]): boolean {
  if (!sender) return false;
  const address = sender.toLowerCase();
  return allowed.some((entry) => {
    const rule = entry.trim().toLowerCase();
    if (!rule) return false;
    return rule.startsWith("@") ? address.endsWith(rule) : address === rule;
  });
}

export function sha256(...parts: string[]): string {
  const hash = createHash("sha256");
  parts.forEach((part, index) => {
    if (index > 0) hash.update("\u0000");
    hash.update(part);
  });
  return hash.digest("hex");
}

/** The key one source item is delivered under: the same message is the same key, always. */
export function itemIdempotencyKey(definitionId: string, sourceRef: string, payloadHash: string): string {
  return sha256(definitionId, sourceRef, payloadHash);
}

export const MIN_WEBHOOK_SECRET = 32;

/** `sha256=<hex>` of the raw body under the secret: the signature a sender attaches. */
export function signBody(secret: string, rawBody: string): string {
  return `sha256=${createHmac("sha256", secret).update(rawBody).digest("hex")}`;
}

/**
 * Whether `header` is the signature of `rawBody` under `secret`. Compared in constant time, and
 * over the bytes received: a body parsed and written back is not the body that was signed.
 */
export function verifySignature(secret: string, rawBody: string, header: string | null): boolean {
  if (!header) return false;
  const expected = Buffer.from(signBody(secret, rawBody));
  const given = Buffer.from(header.trim());
  return given.length === expected.length && timingSafeEqual(given, expected);
}
