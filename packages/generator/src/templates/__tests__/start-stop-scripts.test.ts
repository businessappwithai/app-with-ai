/**
 * One pair of scripts starts and stops every application of a generated project, in containers or as
 * local processes, and everything they run is Bun 1.5.0.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RUN_MOBILE_SOURCE } from "../../generators/tanstack-start-nestjs/mobile-launcher";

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
  const compile = read("compile.ts");

  it("puts every server of the project into one executable", () => {
    for (const word of [
      "servers.api",
      "servers.web",
      "servers.migrate",
      "servers.reporting",
      "servers.chat",
      "servers.phone",
    ]) {
      expect(compile).toContain(`${word} = `);
    }
    const start = read("start.sh.hbs");
    for (const text of ['"$ROOT/bin/app" api', '"$ROOT/bin/app" web', '"$ROOT/bin/app" migrate']) {
      expect(start).toContain(text);
    }
    for (const launcher of [
      "reporting/run-reporting.ts",
      "assistant/scripts/run-chat.ts",
      "mobile/run-mobile.ts",
    ]) {
      expect(start).toMatch(
        new RegExp(`bun ${launcher.replace(/[.]/g, "\\.")} \\$\\{compiled:\\+--compiled\\}`)
      );
    }
  });

  it("finds its files beside bin/, not where it was compiled", () => {
    expect(compile).toContain("process.env.APP_ROOT = dirname(dirname(process.execPath))");
    expect(compile).toContain("__dirname");
  });

  it("knows how migrate.ts loads its files", () => {
    const migrate = read("backend/src/migrate.ts.hbs");
    expect(migrate.match(/await import\((migrationPath|seedPath)\)/g)).toHaveLength(2);
  });

  it("a release starts with nothing installed: its Bun is the one in the executable", () => {
    const start = read("start.sh.hbs");
    expect(start).toContain('export PATH="$ROOT/bin:$PATH"');
    expect(start).toContain('[ -z "$release" ] && [ ! -d node_modules ]');
    expect(compile).toContain("BUN_BE_BUN=1 exec");
    // Left set, bin/app would go on being Bun when a launcher starts a server with it.
    for (const source of [
      read("reporting/run-reporting.ts"),
      RUN_MOBILE_SOURCE,
      readFileSync(join(ROOT, "../../../../intelligence/scripts/run-chat.ts"), "utf8"),
    ]) {
      expect(source).toContain("delete process.env.BUN_BE_BUN");
      expect(source).toContain("bin/release");
    }
  });
});

describe("usage reports", () => {
  it("no part of the project sends any", () => {
    for (const file of [
      "start.sh.hbs",
      "Dockerfile.hbs",
      "frontend/Dockerfile.hbs",
      "reporting/Dockerfile.hbs",
    ]) {
      expect(read(file), file).toContain("COPILOTKIT_TELEMETRY_DISABLED=true");
    }
    expect(read("reporting/run-reporting.ts")).toContain('COPILOTKIT_TELEMETRY_DISABLED: "true"');
  });
});
