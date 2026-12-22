import { describe, expect, it } from "vitest";
import {
  AUTHORITY_ORDER, AppError, EMBEDDING_DIM, DEFAULT_EMBEDDING_MODEL, authorityRank, err,
  isErr, isOk, isTransient, isUuid, mayOverride, ok, unwrap, unwrapOr,
} from "./index.js";

describe("Result", () => {
  it("discriminates ok and err", () => {
    expect(isOk(ok(1))).toBe(true);
    expect(isErr(err(AppError.of("internal", "x")))).toBe(true);
    expect(unwrap(ok("v"))).toBe("v");
    expect(unwrapOr(err(AppError.of("internal", "x")), "fallback")).toBe("fallback");
  });

  it("throws the typed error when unwrapping a failure", () => {
    expect(() => unwrap(err(AppError.of("not_found", "gone")))).toThrowError(AppError);
  });
});

describe("AppError", () => {
  it("normalizes anything thrown into the taxonomy (§0.7)", () => {
    expect(AppError.from("a string").kind).toBe("internal");
    expect(AppError.from(new Error("boom"), "unavailable").kind).toBe("unavailable");
    const original = AppError.of("timeout", "slow");
    expect(AppError.from(original)).toBe(original);
  });

  it("marks only transient kinds as retryable (I-9)", () => {
    expect(isTransient(AppError.of("timeout", ""))).toBe(true);
    expect(isTransient(AppError.of("unavailable", ""))).toBe(true);
    expect(isTransient(AppError.of("validation", ""))).toBe(false);
    expect(isTransient(AppError.of("unauthorized", ""))).toBe(false);
  });

  it("serializes the invariant it defends", () => {
    expect(AppError.of("policy_denied", "no", { invariant: "I-4" }).toJSON()).toEqual({
      kind: "policy_denied", message: "no", invariant: "I-4",
    });
  });
});

describe("authority hierarchy (I-5, Part II §12)", () => {
  it("orders tiers exactly as the specification does", () => {
    expect([...AUTHORITY_ORDER]).toEqual([
      "live_service", "verified_db", "synced_cache", "knowledge", "memory",
      "conversation_inference", "model_prior",
    ]);
  });

  it("lets a higher tier override a lower one and never the reverse", () => {
    expect(mayOverride("live_service", "memory")).toBe(true);
    expect(mayOverride("memory", "live_service")).toBe(false);
    expect(mayOverride("model_prior", "knowledge")).toBe(false);
    expect(mayOverride("knowledge", "knowledge")).toBe(false);
    expect(authorityRank("live_service")).toBeLessThan(authorityRank("model_prior"));
  });
});

describe("single-sourced constants (I-10)", () => {
  it("pins the embedding dimension and model in one place", () => {
    expect(EMBEDDING_DIM).toBe(384);
    expect(DEFAULT_EMBEDDING_MODEL).toBe("hashing-384-v1");
  });
});

describe("identifier validation (I-7)", () => {
  it("accepts uuids and rejects anything that could carry SQL", () => {
    expect(isUuid("11111111-1111-7111-8111-111111111111")).toBe(true);
    expect(isUuid("'; DROP TABLE agent_memory; --")).toBe(false);
    expect(isUuid("")).toBe(false);
    expect(isUuid(42)).toBe(false);
  });
});
