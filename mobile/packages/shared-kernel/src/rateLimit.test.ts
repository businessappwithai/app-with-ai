import { describe, expect, it } from "vitest";
import { FixedClock, TokenBucketLimiter } from "./index.js";

const clock = () => new FixedClock(new Date("2026-12-02T00:00:00.000Z"));

describe("TokenBucketLimiter (I-9)", () => {
  it("allows a burst, then refuses with the time until the next token", () => {
    const c = clock();
    const limiter = new TokenBucketLimiter({ perMinute: 60, burst: 3, clock: c });
    expect([1, 2, 3].map(() => limiter.take("a").allowed)).toEqual([true, true, true]);
    const refused = limiter.take("a");
    expect(refused).toEqual({ allowed: false, retryAfterMs: 1000 });
  });

  it("refills at the sustained rate", () => {
    const c = clock();
    const limiter = new TokenBucketLimiter({ perMinute: 60, burst: 2, clock: c });
    limiter.take("a"); limiter.take("a");
    expect(limiter.take("a").allowed).toBe(false);
    c.advance(1000);                                   // one token back
    expect(limiter.take("a").allowed).toBe(true);
    expect(limiter.take("a").allowed).toBe(false);
  });

  it("never holds more than the burst, however long it idles", () => {
    const c = clock();
    const limiter = new TokenBucketLimiter({ perMinute: 600, burst: 2, clock: c });
    c.advance(60 * 60_000);
    expect([1, 2, 3].map(() => limiter.take("a").allowed)).toEqual([true, true, false]);
  });

  it("gives each key its own allowance, so one caller cannot spend another's", () => {
    const limiter = new TokenBucketLimiter({ perMinute: 60, burst: 1, clock: clock() });
    expect(limiter.take("tenant-a:alice").allowed).toBe(true);
    expect(limiter.take("tenant-a:alice").allowed).toBe(false);
    expect(limiter.take("tenant-b:bob").allowed).toBe(true);
  });

  it("reports how many requests remain in the bucket", () => {
    const limiter = new TokenBucketLimiter({ perMinute: 60, burst: 3, clock: clock() });
    expect(limiter.take("a")).toEqual({ allowed: true, remaining: 2 });
    expect(limiter.take("a")).toEqual({ allowed: true, remaining: 1 });
  });

  it("peeks without spending, and without creating a bucket for an unseen key", () => {
    const c = clock();
    const limiter = new TokenBucketLimiter({ perMinute: 60, burst: 1, clock: c });
    expect(limiter.peek("a")).toEqual({ allowed: true, remaining: 1 });
    expect(limiter.size).toBe(0);
    limiter.take("a");
    expect(limiter.peek("a")).toEqual({ allowed: false, retryAfterMs: 1000 });
    expect(limiter.peek("a")).toEqual({ allowed: false, retryAfterMs: 1000 });   // peeking changed nothing
    c.advance(1000);
    expect(limiter.peek("a").allowed).toBe(true);
  });

  it("bounds memory: past maxKeys the least recently used key is forgotten", () => {
    const limiter = new TokenBucketLimiter({ perMinute: 60, burst: 1, maxKeys: 3, clock: clock() });
    for (const key of ["a", "b", "c"]) limiter.take(key);
    limiter.take("a");                                  // refused, but a is now most recently used
    limiter.take("d");                                  // evicts b, the least recently used
    expect(limiter.size).toBe(3);
    expect(limiter.take("b").allowed).toBe(true);       // b was forgotten: a fresh allowance
    expect(limiter.take("a").allowed).toBe(false);      // a was kept: still limited
  });

  it("keeps tracking size flat under many distinct keys", () => {
    const limiter = new TokenBucketLimiter({ perMinute: 60, burst: 1, maxKeys: 100, clock: clock() });
    for (let i = 0; i < 5_000; i += 1) limiter.take(`ip-${i}`);
    expect(limiter.size).toBe(100);
  });

  it.each([
    [{ perMinute: 0, burst: 1 }], [{ perMinute: -5, burst: 1 }], [{ perMinute: 60, burst: 0 }],
    [{ perMinute: Number.NaN, burst: 1 }],
  ])("refuses a nonsensical configuration %j", (options) => {
    expect(() => new TokenBucketLimiter(options)).toThrowError(RangeError);
  });
});
