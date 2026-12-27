import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { modelSizedLimits } from "../bun-e2e.generator";

const TEMPLATES = path.resolve(__dirname, "../../../../templates/tanstack-start-nestjs/tests");
const template = (file: string) => readFile(path.join(TEMPLATES, file), "utf-8");

describe("test limits grow with the model", () => {
  it("keeps the floor a small model had", () => {
    expect(modelSizedLimits(12)).toEqual({
      chaosTimeoutMs: 150_000,
      usersTimeoutMs: 75_000,
      requestTimeoutMs: 30_000,
    });
  });

  it("covers what the largest published models took", () => {
    // Construction, 194 record types: suite 07 needed 790s, suite 08 needed 93s.
    const limits = modelSizedLimits(194);
    expect(limits.chaosTimeoutMs).toBeGreaterThan(2 * 790_000);
    expect(limits.usersTimeoutMs).toBeGreaterThan(2 * 93_000);
    expect(limits.requestTimeoutMs).toBeGreaterThan(2 * 30_000);
  });

  it("is what the generated suites and harness read", async () => {
    const config = await template("harness/config.ts.hbs");
    for (const name of Object.keys(modelSizedLimits(1))) {
      expect(config).toContain(`{{config.${name}}}`);
    }
    expect(await template("suites/07-workflow-random.test.ts.hbs")).toContain(
      "config.chaosTimeoutMs"
    );
    expect(await template("suites/08-users-roles.test.ts.hbs")).toContain("config.usersTimeoutMs");
  });
});
