import { describe, expect, test } from "bun:test";
import { fillIfEmpty, isSeedOwned, SEED_MARKER } from "@/lib/metadata/dictionary-seed";

describe("fillIfEmpty", () => {
  test("keeps what a person wrote", () => {
    expect(fillIfEmpty("Their words", "The model's words")).toBe("Their words");
  });
  test("fills text that is empty, blank or missing", () => {
    expect(fillIfEmpty(null, "From the model")).toBe("From the model");
    expect(fillIfEmpty(undefined, "From the model")).toBe("From the model");
    expect(fillIfEmpty("   ", "From the model")).toBe("From the model");
  });
  test("leaves nothing as nothing when the model says nothing", () => {
    expect(fillIfEmpty(null, undefined)).toBeNull();
    expect(fillIfEmpty("", "  ")).toBe("");
  });
});

describe("isSeedOwned", () => {
  test("a row the seed wrote, or nobody has touched, may be refreshed", () => {
    expect(isSeedOwned(SEED_MARKER)).toBe(true);
    expect(isSeedOwned(null)).toBe(true);
  });
  test("a row an administrator saved is theirs", () => {
    expect(isSeedOwned("4a73b7f1-e8e6-43e6-ba3c-59d815b0549d")).toBe(false);
  });
});
