import { type Clock, systemClock } from "./clock.js";

export interface RateLimitOptions {
  /** Sustained rate: tokens added per minute. */
  perMinute: number;
  /** Bucket size: how many requests may arrive at once before the rate applies. */
  burst: number;
  /** Most distinct keys tracked at once; the least recently used is dropped past this. */
  maxKeys?: number;
  clock?: Clock;
}

export type RateLimitDecision =
  | { allowed: true; remaining: number }
  | { allowed: false; retryAfterMs: number };

interface Bucket { tokens: number; updatedAt: number }

/**
 * I-9, Part II §103 — a token bucket per key: a burst is allowed, a sustained rate is not. Keeps
 * one caller (a runaway client, a retry storm, a hostile loop) from taking the service from
 * everyone else; each key has its own bucket, so one tenant cannot spend another's allowance.
 *
 * In-process by design. With several instances each enforces its own limit, so the effective cap
 * is the per-instance limit times the instance count; a shared limit needs the edge (load balancer
 * or gateway), which is a deployment concern recorded in the production-readiness plan.
 *
 * Memory is bounded: past `maxKeys` the least recently used bucket is forgotten, which at worst
 * gives that caller a fresh allowance. Bounding memory matters more than perfect accounting here,
 * because keys can be attacker-chosen (source addresses).
 */
export class TokenBucketLimiter {
  private readonly buckets = new Map<string, Bucket>();
  private readonly refillPerMs: number;
  private readonly maxKeys: number;
  private readonly clock: Clock;

  constructor(private readonly options: RateLimitOptions) {
    if (!(options.perMinute > 0) || !(options.burst >= 1)) {
      throw new RangeError("rate limit needs perMinute > 0 and burst >= 1");
    }
    this.refillPerMs = options.perMinute / 60_000;
    this.maxKeys = options.maxKeys ?? 10_000;
    this.clock = options.clock ?? systemClock;
  }

  /** Spends one token for `key`, or says how long until one is available. */
  take(key: string): RateLimitDecision {
    const now = this.clock.now().getTime();
    const existing = this.buckets.get(key);
    const bucket: Bucket = existing === undefined
      ? { tokens: this.options.burst, updatedAt: now }
      : {
        tokens: Math.min(
          this.options.burst, existing.tokens + (now - existing.updatedAt) * this.refillPerMs,
        ),
        updatedAt: now,
      };

    // Re-insert so the Map's order is least-to-most recently used.
    this.buckets.delete(key);
    this.buckets.set(key, bucket);
    if (this.buckets.size > this.maxKeys) {
      const oldest = this.buckets.keys().next().value;
      if (oldest !== undefined) this.buckets.delete(oldest);
    }

    if (bucket.tokens >= 1) {
      bucket.tokens -= 1;
      return { allowed: true, remaining: Math.floor(bucket.tokens) };
    }
    return { allowed: false, retryAfterMs: Math.ceil((1 - bucket.tokens) / this.refillPerMs) };
  }

  /** Whether `key` could spend a token right now, without spending one or creating a bucket. */
  peek(key: string): RateLimitDecision {
    const existing = this.buckets.get(key);
    if (existing === undefined) return { allowed: true, remaining: this.options.burst };
    const now = this.clock.now().getTime();
    const tokens = Math.min(
      this.options.burst, existing.tokens + (now - existing.updatedAt) * this.refillPerMs,
    );
    return tokens >= 1
      ? { allowed: true, remaining: Math.floor(tokens) }
      : { allowed: false, retryAfterMs: Math.ceil((1 - tokens) / this.refillPerMs) };
  }

  /** Keys currently tracked (for tests and metrics). */
  get size(): number {
    return this.buckets.size;
  }
}
