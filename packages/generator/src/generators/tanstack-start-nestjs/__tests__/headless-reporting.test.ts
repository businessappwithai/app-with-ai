/**
 * `--with-headless` as it reaches the bundled reporting platform: the compose switches, the secret
 * in `.env` that is written once, the README section, and the generated suite that holds the
 * platform's MCP server to the pack. Without the flag none of it appears.
 */
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  headlessEnv,
  MCP_STATE_SECRET_MIN_LENGTH,
  selectHeadless,
  writeHeadlessReporting,
} from "../headless-reporting";

const TEMPLATES = join(import.meta.dirname, "../../../../templates/tanstack-start-nestjs");
const compose = readFileSync(join(TEMPLATES, "docker-compose.yml.hbs"), "utf8");
const readme = readFileSync(join(TEMPLATES, "reporting/README.md.hbs"), "utf8");

describe("headlessEnv", () => {
  it("writes a secret the platform will accept into an empty file", () => {
    const text = headlessEnv("");
    const secret = /^MCP_STATE_SECRET=(.+)$/m.exec(text)?.[1] ?? "";
    expect(secret.length).toBeGreaterThanOrEqual(MCP_STATE_SECRET_MIN_LENGTH);
    expect(text).toContain("--with-headless");
  });

  it("keeps every line already there and never replaces a secret that is long enough", () => {
    const held = `A=1\nMCP_STATE_SECRET=${"k".repeat(40)}\nB=2\n`;
    expect(headlessEnv(held)).toBe(held);
  });

  it("replaces a secret that is too short or empty, in place, because it would leave the server at 503", () => {
    const text = headlessEnv("A=1\nMCP_STATE_SECRET=\nB=2\n", "n".repeat(43));
    expect(text).toBe(`A=1\nMCP_STATE_SECRET=${"n".repeat(43)}\nB=2\n`);
    expect(headlessEnv("MCP_STATE_SECRET=short\n", "n".repeat(43))).toBe(`MCP_STATE_SECRET=${"n".repeat(43)}\n`);
  });

  it("starts a new line when the file does not end with one", () => {
    expect(headlessEnv("A=1", "n".repeat(43))).toMatch(/^A=1\n# .*\n# .*\nMCP_STATE_SECRET=n{43}\n$/);
  });
});

describe("writeHeadlessReporting", () => {
  it("writes once: a second generation over the same directory changes nothing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "headless-"));
    expect((await writeHeadlessReporting(dir)).changed).toBe(true);
    const first = readFileSync(join(dir, ".env"), "utf8");
    expect((await writeHeadlessReporting(dir)).changed).toBe(false);
    expect(readFileSync(join(dir, ".env"), "utf8")).toBe(first);
  });

  it("leaves the other settings of an existing .env alone", async () => {
    const dir = mkdtempSync(join(tmpdir(), "headless-"));
    writeFileSync(join(dir, ".env"), "COMPOSE_FILE=docker-compose.yml\nREPORT_PORT=3100\n");
    await writeHeadlessReporting(dir);
    const text = readFileSync(join(dir, ".env"), "utf8");
    expect(text).toContain("COMPOSE_FILE=docker-compose.yml\nREPORT_PORT=3100\n");
    expect(existsSync(join(dir, ".env"))).toBe(true);
  });
});

describe("the headless blocks of the templates", () => {
  it("are on the report service only, and present with the flag", () => {
    const on = selectHeadless(compose, true);
    expect(on).toContain('REPORTING_MCP_ENABLED: "1"');
    expect(on).toContain("MCP_STATE_SECRET: ${MCP_STATE_SECRET:?");
    expect(on).not.toContain("# <headless>");
    // The block sits inside `report:`, before `report-seeder:`.
    expect(on.indexOf("REPORTING_MCP_ENABLED")).toBeGreaterThan(on.indexOf("\n  report:\n"));
    expect(on.indexOf("REPORTING_MCP_ENABLED")).toBeLessThan(on.indexOf("\n  report-seeder:\n"));
  });

  it("are gone without it, leaving the compose file as it was", () => {
    const off = selectHeadless(compose, false);
    expect(off).not.toContain("REPORTING_MCP_ENABLED");
    expect(off).not.toContain("MCP_STATE_SECRET");
    expect(off).not.toContain("headless>");
  });

  it("document the endpoint in the reporting README only with the flag", () => {
    expect(selectHeadless(readme, true)).toContain("POST http://localhost:3100/api/mcp");
    expect(selectHeadless(readme, true)).toContain("30-reporting-mcp");
    expect(selectHeadless(readme, false)).not.toContain("/api/mcp");
    expect(selectHeadless(readme, false)).toContain("## Running without it");
  });

  it("ship suite 30, which the test generator writes only with the flag", () => {
    expect(existsSync(join(TEMPLATES, "tests/suites/30-reporting-mcp.test.ts.hbs"))).toBe(true);
    const generator = readFileSync(join(import.meta.dirname, "../../tests/bun-e2e.generator.ts"), "utf8");
    expect(generator).toContain('HEADLESS_SUITES = ["30-reporting-mcp.test.ts"]');
    expect(generator).not.toMatch(/SHARED_SUITES = \[[^\]]*30-reporting-mcp/s);
  });
});
