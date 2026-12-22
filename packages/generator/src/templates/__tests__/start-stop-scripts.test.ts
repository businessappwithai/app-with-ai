/**
 * One pair of scripts starts and stops every application of a generated project, in containers or as
 * local processes, and everything they run is Bun 1.5.0.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "../../../templates/tanstack-start-nestjs");
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

describe("start.sh and stop.sh", () => {
  it.each(["start.sh.hbs", "stop.sh.hbs"])("%s is valid bash", (file) => {
    const check = spawnSync("bash", ["-n"], { input: read(file), encoding: "utf8" });
    expect(check.stderr).toBe("");
    expect(check.status).toBe(0);
  });

  it("starts the reports, the chat assistant and the phone app after the application", () => {
    const start = read("start.sh.hbs");
    const order = [
      "launch backend",
      "launch frontend",
      "bun reporting/run-reporting.ts",
      "bun assistant/scripts/run-chat.ts",
      "bun mobile/run-mobile.ts",
    ].map((text) => start.indexOf(text));
    expect(order.every((at) => at > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    for (const name of ["REPORTING", "CHAT", "MOBILE"]) expect(start).toContain(`wanted ${name}`);
  });

  it("refuses another Bun and asks for no Node", () => {
    const start = read("start.sh.hbs");
    expect(start).toContain('[ "$(bun --version)" = 1.5.0 ]');
    expect(start).not.toMatch(/command -v (node|pnpm|npm)/);
  });

  it("asks before it deletes the data", () => {
    const stop = read("stop.sh.hbs");
    const at = ["read -r answer", '[ "$answer" = yes ]', "volumes=--volumes", "down $volumes"].map(
      (text) => stop.indexOf(text)
    );
    expect(at.every((i) => i > 0)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });
});

describe("compile.ts", () => {
  it("compiles the application and the reporting platform with bun build --compile", () => {
    const compile = read("compile.ts");
    for (const text of ['"--compile"', '"app-api"', '"app-web"', '"reporting"', "--build-only"]) {
      expect(compile).toContain(text);
    }
    expect(read("start.sh.hbs")).toContain("bun compile.ts app");
    expect(read("reporting/run-reporting.ts")).toContain('includes("--compiled")');
  });
});
