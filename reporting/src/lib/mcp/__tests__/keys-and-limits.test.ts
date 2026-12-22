import { describe, expect, test } from "bun:test";
import { bearerKey, generateKey, hashKey, KEY_PREFIX } from "../agent-keys";
import { isPrivilegedRole } from "@/lib/auth/admin-role";
import { assertMcpConfigured, MIN_SECRET_LENGTH, readMcpConfig } from "../config";
import {
  isValidIdempotencyKey,
  payloadHash,
  stableStringify,
} from "../idempotency";
import { limitFromEnv, RateLimiter, DEFAULT_LIMIT_PER_MINUTE } from "../rate-limit";
import { isAdminUser } from "@/lib/permissions/resource-guard";

describe("agent keys", () => {
  test("a generated key has the prefix, is unique, and only its hash is derived from it", () => {
    const a = generateKey();
    const b = generateKey();
    expect(a.key.startsWith(KEY_PREFIX)).toBe(true);
    expect(a.key).not.toBe(b.key);
    expect(a.hash).toBe(hashKey(a.key));
    expect(a.hash).not.toContain(a.key);
    expect(a.key.startsWith(a.prefix)).toBe(true);
    expect(a.prefix.length).toBeLessThan(a.key.length);
  });

  test("the bearer header is read only in its exact form", () => {
    const { key } = generateKey();
    expect(bearerKey(`Bearer ${key}`)).toBe(key);
    expect(bearerKey(`bearer ${key}`)).toBe(key);
    expect(bearerKey(key)).toBeNull();
    expect(bearerKey("Basic abc")).toBeNull();
    expect(bearerKey("Bearer ")).toBeNull();
    expect(bearerKey(null)).toBeNull();
    expect(bearerKey("Bearer not-a-platform-key")).toBeNull();
  });

  test("a role that would make an agent an administrator is privileged", () => {
    expect(isPrivilegedRole("Administrator", [])).toBe(true);
    expect(isPrivilegedRole("admin", ["report:view"])).toBe(true);
    // A name that only contains the word is an ordinary role.
    expect(isPrivilegedRole("Security Admin", ["report:view"])).toBe(false);
    expect(isPrivilegedRole("Administrator (model role)", ["report:view"])).toBe(false);
    expect(isPrivilegedRole("Anything", ["*:*"])).toBe(true);
    expect(isPrivilegedRole("Anything", ["admin:*"])).toBe(true);
    expect(isPrivilegedRole("Analyst", ["report:*", "query:*"])).toBe(false);
  });

  test("an agent is never an administrator, whatever its roles are called", () => {
    expect(isAdminUser({ roles: ["Administrator"], permissions: ["*:*"], kind: "agent" })).toBe(
      false
    );
    expect(isAdminUser({ roles: ["Administrator"], permissions: ["*:*"], kind: "person" })).toBe(
      true
    );
    expect(isAdminUser({ roles: ["Administrator"], permissions: [] })).toBe(true);
  });
});

describe("configuration", () => {
  test("the server is off unless it is switched on", () => {
    expect(readMcpConfig({}).enabled).toBe(false);
    expect(readMcpConfig({ REPORTING_MCP_ENABLED: "0" }).enabled).toBe(false);
    expect(readMcpConfig({ REPORTING_MCP_ENABLED: "1" }).enabled).toBe(true);
  });

  test("a short or missing secret is no secret, and there is no default", () => {
    const short = "x".repeat(MIN_SECRET_LENGTH - 1);
    expect(readMcpConfig({ REPORTING_MCP_ENABLED: "1", MCP_STATE_SECRET: short }).secret).toBe(
      undefined
    );
    expect(readMcpConfig({ REPORTING_MCP_ENABLED: "1" }).secret).toBeUndefined();
    const long = "x".repeat(MIN_SECRET_LENGTH);
    expect(readMcpConfig({ REPORTING_MCP_ENABLED: "1", MCP_STATE_SECRET: long }).secret).toBe(
      long
    );
  });

  test("boot refuses an enabled server with no usable secret", () => {
    expect(() => assertMcpConfigured({ REPORTING_MCP_ENABLED: "1" })).toThrow();
    expect(() => assertMcpConfigured({})).not.toThrow();
    expect(() =>
      assertMcpConfigured({
        REPORTING_MCP_ENABLED: "1",
        MCP_STATE_SECRET: "x".repeat(MIN_SECRET_LENGTH),
      })
    ).not.toThrow();
  });
});

describe("idempotency keys", () => {
  test("a key is 1 to 255 printable characters", () => {
    expect(isValidIdempotencyKey("order-2026-12-20/1")).toBe(true);
    expect(isValidIdempotencyKey("")).toBe(false);
    expect(isValidIdempotencyKey("x".repeat(256))).toBe(false);
    expect(isValidIdempotencyKey("a\nb")).toBe(false);
    expect(isValidIdempotencyKey("ключ")).toBe(false);
    expect(isValidIdempotencyKey(42)).toBe(false);
  });

  test("the payload hash ignores key order and nothing else", () => {
    expect(stableStringify({ b: 1, a: { d: 2, c: 3 } })).toBe(stableStringify({ a: { c: 3, d: 2 }, b: 1 }));
    expect(payloadHash("report.create", { a: 1, b: 2 })).toBe(
      payloadHash("report.create", { b: 2, a: 1 })
    );
    expect(payloadHash("report.create", { a: 1 })).not.toBe(payloadHash("report.create", { a: 2 }));
    expect(payloadHash("report.create", { a: 1 })).not.toBe(payloadHash("chart.create", { a: 1 }));
    expect(payloadHash("x", [1, 2])).not.toBe(payloadHash("x", [2, 1]));
  });
});

describe("rate limit", () => {
  test("it allows the limit, refuses beyond it, and starts again next minute", () => {
    let now = 1_000_000;
    const limiter = new RateLimiter(3, () => now);
    expect([1, 2, 3].map(() => limiter.hit("a").allowed)).toEqual([true, true, true]);
    const refused = limiter.hit("a");
    expect(refused.allowed).toBe(false);
    expect(refused.retryAfterSeconds).toBeGreaterThanOrEqual(1);
    expect(refused.retryAfterSeconds).toBeLessThanOrEqual(60);
    now += 60_000;
    expect(limiter.hit("a").allowed).toBe(true);
  });

  test("one caller's use does not count against another's", () => {
    const limiter = new RateLimiter(1, () => 5);
    expect(limiter.hit("a").allowed).toBe(true);
    expect(limiter.hit("a").allowed).toBe(false);
    expect(limiter.hit("b").allowed).toBe(true);
  });

  test("the limit comes from the environment, and a bad value falls back to the default", () => {
    expect(limitFromEnv({ MCP_RATE_LIMIT_PER_MINUTE: "30" })).toBe(30);
    expect(limitFromEnv({ MCP_RATE_LIMIT_PER_MINUTE: "0" })).toBe(DEFAULT_LIMIT_PER_MINUTE);
    expect(limitFromEnv({ MCP_RATE_LIMIT_PER_MINUTE: "lots" })).toBe(DEFAULT_LIMIT_PER_MINUTE);
    expect(limitFromEnv({})).toBe(DEFAULT_LIMIT_PER_MINUTE);
  });
});
