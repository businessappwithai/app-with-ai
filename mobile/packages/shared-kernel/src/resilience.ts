import { AppError, isTransient } from "@lap/agent-domain";
import type { Clock } from "./clock.js";
import { systemClock } from "./clock.js";

export interface RetryOptions {
  attempts: number;
  baseDelayMs: number;
  maxDelayMs?: number;
  /** Injectable so tests do not actually sleep. */
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/** I-9: bounded retry with exponential backoff; only transient failures are retried. */
export async function withRetry<T>(
  op: () => Promise<T>,
  opts: RetryOptions,
  label: string,
): Promise<T> {
  const sleep = opts.sleep ?? defaultSleep;
  const maxDelay = opts.maxDelayMs ?? 8000;
  let lastError: AppError = AppError.of("internal", `${label} never ran`);
  for (let attempt = 0; attempt < opts.attempts; attempt++) {
    try {
      return await op();
    } catch (e) {
      lastError = AppError.from(e, "unavailable");
      if (!isTransient(lastError) || attempt === opts.attempts - 1) throw lastError;
      await sleep(Math.min(maxDelay, opts.baseDelayMs * 2 ** attempt));
    }
  }
  throw lastError;
}

export type CircuitState = "closed" | "open" | "half_open";

/**
 * Part II §103 — a service that keeps failing is skipped rather than retried on every turn,
 * so a dead upstream cannot blow the per-turn latency budget (Part II §102).
 */
export class CircuitBreaker {
  private failures = 0;
  private openedAt = 0;

  constructor(
    private readonly threshold = 3,
    private readonly cooldownMs = 30_000,
    private readonly clock: Clock = systemClock,
  ) {}

  state(): CircuitState {
    if (this.failures < this.threshold) return "closed";
    const elapsed = this.clock.now().getTime() - this.openedAt;
    return elapsed >= this.cooldownMs ? "half_open" : "open";
  }

  canAttempt(): boolean { return this.state() !== "open"; }

  onSuccess(): void { this.failures = 0; this.openedAt = 0; }

  onFailure(): void {
    this.failures += 1;
    if (this.failures >= this.threshold) this.openedAt = this.clock.now().getTime();
  }

  /** Runs `op` unless the circuit is open, in which case the fallback is used immediately. */
  async run<T>(op: () => Promise<T>, fallback: (e: AppError) => T | Promise<T>): Promise<T> {
    if (!this.canAttempt()) {
      return await fallback(AppError.of("unavailable", "circuit open", { invariant: "I-9" }));
    }
    try {
      const v = await op();
      this.onSuccess();
      return v;
    } catch (e) {
      this.onFailure();
      return await fallback(AppError.from(e, "unavailable"));
    }
  }
}
