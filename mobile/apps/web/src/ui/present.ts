/**
 * How the chat words what the runtime reports. The runtime speaks in tool names and transport
 * errors ("container.lookup", "Failed to fetch"); the person reading it is a yard operator, not a
 * developer. Pure functions, so the wording is testable without a browser.
 */

const NETWORK = /failed to fetch|networkerror|network request failed|load failed|fetch failed|econnrefused|enotfound|err_(internet|network|connection)/i;
const TIMEOUT = /timed? ?out|timeout|etimedout/i;

/** Plain-language version of a raw error. Anything unrecognised is shown as it came. */
export function humanizeError(raw: string): string {
  const text = raw.trim();
  if (NETWORK.test(text)) return "Couldn't reach the server.";
  if (TIMEOUT.test(text)) return "The server took too long to answer.";
  return text;
}

const PAUSED = /circuit is open|unavailable|temporarily/i;

/**
 * Worth offering "Try again": the failure is the connection or an upstream that is paused, not the
 * question. Asking again about a container that does not exist, or that policy forbids, changes
 * nothing, so those do not get a button.
 */
export function isRetryable(raw: string): boolean {
  return NETWORK.test(raw) || TIMEOUT.test(raw) || PAUSED.test(raw);
}

/** True when `raw` is machine output that `humanizeError` rewords. */
export function isTechnical(raw: string): boolean {
  return humanizeError(raw) !== raw.trim();
}

/** `container.lookup` → "Container lookup". The full name stays available as a tooltip. */
export function toolLabel(name: string): string {
  const words = name.split(".").slice(-2).join(" ").replace(/[_-]+/g, " ").trim();
  return words === "" ? name : words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The disclosure notes under an answer, as a reader needs them: each said once, in words. A raw
 * transport error next to a sentence that already says the same thing is noise, so it is dropped
 * when a plain note exists; if it is all there is, it is shown translated.
 */
export function presentDisclosures(items: readonly string[]): string[] {
  const unique = [...new Set(items.map((d) => d.trim()).filter((d) => d !== ""))];
  const plain = unique.filter((d) => !isTechnical(d));
  return plain.length > 0 ? plain : [...new Set(unique.map(humanizeError))];
}

/** The notes the answer has not already said: a refusal that is the answer is not repeated under it. */
export function notesBeside(content: string, items: readonly string[]): string[] {
  return presentDisclosures(items).filter((d) => !content.includes(d.replace(/[.\s]+$/, "")));
}

export type DisclosureTone = "info" | "caution";

const CAUTION = /couldn.t|could not|unable|unavailable|offline|cached|stale|out of date|not synchroni[sz]ed|may be|might be|degraded/i;

/**
 * Whether a disclosure warns or merely informs. "Live data from shipping-service." is good news
 * and must not wear the amber of "answered from a cache": colour that always means caution stops
 * meaning anything.
 */
export function disclosureTone(text: string): DisclosureTone {
  return CAUTION.test(text) ? "caution" : "info";
}

/** Index of the last item passing `test`, or -1. (`Array.findLastIndex` is newer than our lib target.) */
export function lastIndexWhere<T>(items: readonly T[], test: (item: T) => boolean): number {
  for (let i = items.length - 1; i >= 0; i -= 1) {
    const item = items[i];
    if (item !== undefined && test(item)) return i;
  }
  return -1;
}

/**
 * Collapses consecutive identical entries into one with a count, keeping the latest. A retried
 * lookup is one thing that was tried twice, not two things.
 */
export function groupRepeats<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
): { item: T; count: number }[] {
  const out: { item: T; count: number }[] = [];
  for (const item of items) {
    const last = out.at(-1);
    if (last !== undefined && keyOf(last.item) === keyOf(item)) {
      last.item = item;
      last.count += 1;
    } else {
      out.push({ item, count: 1 });
    }
  }
  return out;
}

/**
 * `entity_containerNo` → "Container no"; `common_topic` → "Common topic". Keys are written by the
 * agent for itself (`entity_` marks a fact it pulled out of a sentence), so they are shown as the
 * reader would say them. The raw key stays available as a tooltip.
 */
export function memoryLabel(key: string): string {
  const words = key
    .replace(/^entity_/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_.-]+/g, " ")
    .trim()
    .toLowerCase();
  return words === "" ? key : words.charAt(0).toUpperCase() + words.slice(1);
}

/** A remembered value as text: strings as they are, structures as JSON, never "[object Object]". */
export function memoryValueText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

/**
 * How old a retrieval is, in words ("2 min ago"). A fact's age is part of its provenance (I-5): the
 * reader decides how far to trust a number by how fresh it is, so the answer says so inline.
 */
export function ageLabel(iso: string, now: number = Date.now()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "time unknown";
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  return `${Math.round(hours / 24)} d ago`;
}

const FRESHNESS_WORD: Record<string, string> = { live: "Live", cached: "Cached", stale: "Stale" };

/** "Live · Terminal system · 2 min ago": what kind, from where, how fresh, in one line. */
export function provenanceLabel(
  freshness: string, title: string | undefined, retrievedAt: string, now: number = Date.now(),
): string {
  return [FRESHNESS_WORD[freshness] ?? "Cached", title, ageLabel(retrievedAt, now)]
    .filter((part) => part !== undefined && part !== "").join(" · ");
}
