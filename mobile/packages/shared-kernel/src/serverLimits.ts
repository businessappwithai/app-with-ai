import { AppError } from "@lap/agent-domain";
import type { EnvSource } from "./config.js";

export interface ServerRateLimits {
  /** Per verified identity (tenant and subject), after authentication. */
  perMinute: number;
  burst: number;
  /**
   * Failed authentications per source address. Not every request: behind a load balancer every
   * client shares one address, and limiting all of them together would throttle the whole service.
   * An address that has spent its failures is refused before its token is even verified.
   */
  authFailuresPerMinute: number;
  authFailuresBurst: number;
}

const DEFAULTS = { perMinute: 300, burst: 60, authFailuresPerMinute: 120 } as const;

/**
 * Reads the server rate limits (agent-api and the gateway share them). Returns `undefined` when
 * RATE_LIMIT_PER_MINUTE=0 turns limiting off. A value that is not a non-negative integer is a
 * startup error: a typo must not silently disable a protection.
 */
export function loadRateLimits(env: EnvSource): ServerRateLimits | undefined {
  const read = (name: string, fallback: number, value: string | undefined): number => {
    if (value === undefined || value === "") return fallback;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0) {
      throw AppError.of("validation", `${name} must be a non-negative integer, got "${value}"`, {
        invariant: "I-9",
      });
    }
    return n;
  };

  const perMinute = read("RATE_LIMIT_PER_MINUTE", DEFAULTS.perMinute, env.RATE_LIMIT_PER_MINUTE);
  if (perMinute === 0) return undefined;
  const burst = read("RATE_LIMIT_BURST", DEFAULTS.burst, env.RATE_LIMIT_BURST);
  const authFailuresPerMinute = read(
    "RATE_LIMIT_AUTH_FAILURES_PER_MINUTE", DEFAULTS.authFailuresPerMinute, env.RATE_LIMIT_AUTH_FAILURES_PER_MINUTE,
  );
  if (burst < 1) {
    throw AppError.of("validation", "RATE_LIMIT_BURST must be at least 1", { invariant: "I-9" });
  }
  if (authFailuresPerMinute < 1) {
    throw AppError.of(
      "validation", "RATE_LIMIT_AUTH_FAILURES_PER_MINUTE must be at least 1 (set RATE_LIMIT_PER_MINUTE=0 to disable)",
      { invariant: "I-9" },
    );
  }
  return { perMinute, burst, authFailuresPerMinute, authFailuresBurst: Math.min(30, authFailuresPerMinute) };
}

/**
 * Parses CORS_ALLOWED_ORIGINS: a comma-separated list of exact origins ("https://host" with no
 * path), "null" for a WebView serving from file://, or "*". Normalised so a stray slash or a
 * different case in the config still matches the browser's Origin header.
 */
export function parseAllowedOrigins(value: string | undefined): string[] {
  if (value === undefined || value.trim() === "") return [];
  return value.split(",").map((raw) => raw.trim()).filter((raw) => raw !== "").map((raw) => {
    if (raw === "*" || raw === "null") return raw;
    try {
      const url = new URL(raw);
      if (url.origin === "null" || url.pathname.replace(/\/$/, "") !== "") throw new Error("path");
      return url.origin;
    } catch {
      throw AppError.of("validation", `CORS_ALLOWED_ORIGINS entry "${raw}" is not an origin like https://host`, {
        invariant: "I-7",
      });
    }
  });
}
