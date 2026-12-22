// clock.ts — inject time so tests are deterministic (I-11).
export interface Clock { now(): Date; }
export const systemClock: Clock = { now: () => new Date() };

/** Deterministic clock for tests and golden context assembly. */
export class FixedClock implements Clock {
  constructor(private current: Date) {}
  now(): Date { return new Date(this.current.getTime()); }
  advance(ms: number): void { this.current = new Date(this.current.getTime() + ms); }
  set(d: Date): void { this.current = d; }
}
