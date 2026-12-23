import { describe, expect, it } from "vitest";
import { packageName } from "../full-stack.generator";

// `release/airport management system-linux-x64.zip` broke every command its own README gave.
describe("the generated project's package name", () => {
  it.each([
    ["airport management system", "airport-management-system"],
    ["crm", "crm"],
    ["Research & Development (R&D)", "research-development-r-d"],
    ["  ", "app"],
  ])("%s -> %s", (title, name) => {
    expect(packageName(title)).toBe(name);
  });
});
