import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentTime, subscribeToTime, TICK_MS } from "./clock.js";

describe("the shared clock behind age labels", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-03T12:00:00Z")); });
  afterEach(() => { vi.useRealTimers(); });

  it("notifies subscribers as time passes, so an age label does not freeze at 'just now'", () => {
    const seen: number[] = [];
    const stop = subscribeToTime(() => { seen.push(currentTime()); });
    const first = currentTime();
    vi.advanceTimersByTime(TICK_MS * 2);
    expect(seen).toHaveLength(2);
    expect(currentTime() - first).toBeGreaterThanOrEqual(TICK_MS * 2);
    stop();
  });

  it("runs one timer however many messages listen, and none when nobody does", () => {
    const a = subscribeToTime(() => undefined);
    const b = subscribeToTime(() => undefined);
    expect(vi.getTimerCount()).toBe(1);
    a();
    expect(vi.getTimerCount()).toBe(1);
    b();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("starts from the real time when the first listener arrives after a quiet spell", () => {
    vi.setSystemTime(new Date("2026-12-03T15:00:00Z"));
    const stop = subscribeToTime(() => undefined);
    expect(currentTime()).toBe(Date.parse("2026-12-03T15:00:00Z"));
    stop();
  });
});
