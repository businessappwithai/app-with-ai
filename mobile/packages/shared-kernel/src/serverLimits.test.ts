import { describe, expect, it } from "vitest";
import { loadRateLimits, parseAllowedOrigins } from "./index.js";

describe("loadRateLimits", () => {
  it("has defaults, so a deployment is limited unless it asks not to be", () => {
    expect(loadRateLimits({})).toEqual({
      perMinute: 300, burst: 60, authFailuresPerMinute: 120, authFailuresBurst: 30,
    });
  });

  it("is switched off only by an explicit RATE_LIMIT_PER_MINUTE=0", () => {
    expect(loadRateLimits({ RATE_LIMIT_PER_MINUTE: "0" })).toBeUndefined();
  });

  it("reads the overrides, treating an empty value as unset (as .env.example ships them)", () => {
    expect(loadRateLimits({
      RATE_LIMIT_PER_MINUTE: "100", RATE_LIMIT_BURST: "", RATE_LIMIT_AUTH_FAILURES_PER_MINUTE: "10",
    })).toEqual({ perMinute: 100, burst: 60, authFailuresPerMinute: 10, authFailuresBurst: 10 });
  });

  it.each([
    [{ RATE_LIMIT_PER_MINUTE: "fast" }], [{ RATE_LIMIT_PER_MINUTE: "-1" }],
    [{ RATE_LIMIT_PER_MINUTE: "2.5" }], [{ RATE_LIMIT_BURST: "0" }],
    [{ RATE_LIMIT_AUTH_FAILURES_PER_MINUTE: "0" }],
  ])("refuses %j rather than silently disabling a protection", (env) => {
    expect(() => loadRateLimits(env)).toThrowError(/RATE_LIMIT/);
  });
});

describe("parseAllowedOrigins", () => {
  it("is empty when unset", () => {
    expect(parseAllowedOrigins(undefined)).toEqual([]);
    expect(parseAllowedOrigins("  ")).toEqual([]);
  });

  it("normalises origins so a trailing slash or case still matches the browser's header", () => {
    expect(parseAllowedOrigins("https://appassets.androidplatform.net/, HTTPS://App.Example.com , http://localhost:5173"))
      .toEqual(["https://appassets.androidplatform.net", "https://app.example.com", "http://localhost:5173"]);
  });

  it("allows the two special values", () => {
    expect(parseAllowedOrigins("*")).toEqual(["*"]);
    expect(parseAllowedOrigins("null")).toEqual(["null"]);
  });

  it.each(["example.com", "https://example.com/app", "not a url", "ftp//x"])(
    "refuses %j, which is not an origin", (bad) => {
      expect(() => parseAllowedOrigins(bad)).toThrowError(/not an origin/);
    },
  );
});
