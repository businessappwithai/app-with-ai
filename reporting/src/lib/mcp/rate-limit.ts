/**
 * A fixed-window limit on calls per principal, so one agent in a loop cannot take the platform
 * from everyone else. It counts in this process: a deployment with several server processes
 * allows that many times the limit, which bounds a runaway agent all the same.
 */

export const DEFAULT_LIMIT_PER_MINUTE = 120;
const WINDOW_MS = 60_000;

export interface RateDecision {
  allowed: boolean;
  /** Seconds until the window ends, for `Retry-After`. */
  retryAfterSeconds: number;
}

export class RateLimiter {
  private windows = new Map<string, { start: number; count: number }>();

  constructor(
    private readonly limit: number,
    private readonly now: () => number = Date.now
  ) {}

  hit(principal: string): RateDecision {
    const at = this.now();
    this.sweep(at);
    const current = this.windows.get(principal);
    if (!current || at - current.start >= WINDOW_MS) {
      this.windows.set(principal, { start: at, count: 1 });
      return { allowed: true, retryAfterSeconds: 0 };
    }
    current.count += 1;
    return {
      allowed: current.count <= this.limit,
      retryAfterSeconds: Math.max(1, Math.ceil((current.start + WINDOW_MS - at) / 1000)),
    };
  }

  /** Forget windows that have ended, so the map is the size of one minute's callers. */
  private sweep(at: number): void {
    if (this.windows.size < 1024) return;
    for (const [principal, window] of this.windows) {
      if (at - window.start >= WINDOW_MS) this.windows.delete(principal);
    }
  }
}

export function limitFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const parsed = Number.parseInt(env.MCP_RATE_LIMIT_PER_MINUTE ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_LIMIT_PER_MINUTE;
}
