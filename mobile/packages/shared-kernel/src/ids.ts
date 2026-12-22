import type { Clock } from "./clock.js";
import { systemClock } from "./clock.js";

// ids.ts — UUID v7 (time-ordered, index-friendly). Behind a port so tests seed determinism.
export interface IdGen { next(): string; }

function randomBytes(n: number): Uint8Array {
  const out = new Uint8Array(n);
  const g = globalThis as { crypto?: { getRandomValues?: (a: Uint8Array) => Uint8Array } };
  if (g.crypto?.getRandomValues) return g.crypto.getRandomValues(out);
  for (let i = 0; i < n; i++) out[i] = Math.floor(Math.random() * 256);
  return out;
}

const hex = (b: Uint8Array): string =>
  Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** RFC 9562 UUIDv7: 48-bit big-endian ms timestamp, version 7, variant 10. */
export function uuidv7(now: number = Date.now()): string {
  const bytes = randomBytes(16);
  const ts = BigInt(now);
  for (let i = 0; i < 6; i++) {
    bytes[i] = Number((ts >> BigInt(8 * (5 - i))) & 0xffn);
  }
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x70;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const h = hex(bytes);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export class Uuid7Gen implements IdGen {
  constructor(private readonly clock: Clock = systemClock) {}
  next(): string { return uuidv7(this.clock.now().getTime()); }
}

/** Deterministic ids for tests and golden fixtures (I-11). */
export class SeededIdGen implements IdGen {
  private n = 0;
  constructor(private readonly prefix = "00000000-0000-7000-8000") {}
  next(): string {
    this.n += 1;
    return `${this.prefix}-${this.n.toString(16).padStart(12, "0")}`;
  }
}
