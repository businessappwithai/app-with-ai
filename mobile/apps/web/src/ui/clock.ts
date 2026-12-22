import { useSyncExternalStore } from "react";

/**
 * A shared clock for age labels ("2 min ago"). A label computed once at render freezes: a chip
 * that said "just now" would still say it an hour later, which tells the reader stale data is
 * fresh (I-5). One interval serves every message on screen, and it runs only while one is mounted.
 */
export const TICK_MS = 30_000;

let now = Date.now();
let timer: ReturnType<typeof setInterval> | undefined;
const listeners = new Set<() => void>();

export function currentTime(): number {
  return now;
}

export function subscribeToTime(listener: () => void): () => void {
  if (listeners.size === 0) now = Date.now();     // a quiet spell leaves `now` out of date
  listeners.add(listener);
  timer ??= setInterval(() => {
    now = Date.now();
    for (const l of listeners) l();
  }, TICK_MS);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };
}

/** The current time in ms, re-rendering the caller every `TICK_MS`. */
export function useNow(): number {
  return useSyncExternalStore(subscribeToTime, currentTime);
}
