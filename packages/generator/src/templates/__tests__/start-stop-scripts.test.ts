/**
 * One pair of scripts starts and stops every application of a generated project, in containers or as
 * local processes, and everything they run is Bun 1.5.0.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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

  it("lets people sign in through the chat assistant and the phone app of a fresh checkout", () => {
    const start = read("start.sh.hbs");
    const part = start.slice(
      start.indexOf("trust() {"),
      start.indexOf("# Made again when anything")
    );
    const dir = mkdtempSync(join(tmpdir(), "start-"));
    try {
      for (const launcher of ["assistant/scripts/run-chat.ts", "mobile/run-mobile.ts"]) {
        mkdirSync(join(dir, launcher, ".."), { recursive: true });
        writeFileSync(join(dir, launcher), "");
      }
      const trusted = (env: Record<string, string> = {}) =>
        spawnSync(
          "bash",
          [
            "-c",
            `set -euo pipefail
          FRONTEND_PORT=4000 CHAT_PORT=4080 MOBILE_PORT=4090
          wanted() { [ "$(printenv "$1" || true)" != off ]; }
          setting() { printenv "$1"; }
          ${part}
          echo "\${CORS_ORIGIN:-none}"`,
          ],
          { cwd: dir, encoding: "utf8", env: { PATH: process.env.PATH, ...env } }
        ).stdout.trim();
      const all = "http://localhost:4000,http://localhost:4080,http://localhost:4090";
      // backend/.env is not in git, so a checkout has none.
      expect(trusted()).toBe(all);
      expect(trusted({ CHAT: "off", MOBILE: "off" })).toBe("none");
      expect(trusted({ PUBLIC_ORIGIN: "https://a.example" })).toContain("4080,https://a.example,");
      // One that is named already is not named twice.
      mkdirSync(join(dir, "backend"));
      writeFileSync(join(dir, "backend/.env"), `CORS_ORIGIN=${all}\n`);
      expect(trusted()).toBe(all);
    } finally {
      rmSync(dir, { recursive: true });
    }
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

describe("a release for another kind of machine", () => {
  const compile = read("compile.ts");
  const windows = read("windows.ts");

  it("can be made for Linux, both Macs and Windows, with each one's native code", () => {
    for (const target of ["linux-x64", "darwin-arm64", "darwin-x64", "windows-x64"])
      expect(compile).toContain(`"bun-${target}"`);
    expect(compile).toContain('["bun", "install", "--os", "*", "--cpu", "*"]');
  });

  // Bun's own signature is left on it, wrong once the applications are in the file.
  it("an Intel Mac's executable has no signature rather than a wrong one", () => {
    expect(compile).toContain('if (machine === "macos-x64") withoutSignature(made[machine]);');
  });

  it("the servers find bin/app.exe on Windows", () => {
    for (const source of [
      read("reporting/run-reporting.ts"),
      RUN_MOBILE_SOURCE,
      readFileSync(join(ROOT, "../../../../intelligence/scripts/run-chat.ts"), "utf8"),
      windows,
    ])
      expect(source).toContain('"bin/app.exe" : "bin/app"');
    // Windows has no shell script called bun; the gateway runs on the Bun that is running.
    expect(
      readFileSync(join(ROOT, "../../../../intelligence/scripts/run-chat.ts"), "utf8")
    ).toContain('[process.execPath, "scripts/gateway.ts"], { BUN_BE_BUN: "1"');
  });

  it("windows.ts starts what start.sh starts, in the same order and with the same settings", () => {
    const order = [
      '["migrate"]',
      '["api"]',
      '["web"]',
      '"/report"',
      '"reporting/run-reporting.ts"))',
      '"assistant/scripts/run-chat.ts");',
      '"mobile/run-mobile.ts");',
    ];
    for (const text of order) expect(windows).toContain(text);
    const launched = [1, 2, 4, 5, 6].map((i) => windows.lastIndexOf(order[i]!));
    expect([...launched].sort((a, b) => a - b)).toEqual(launched);
    // Bun has read .env, secrets still empty, by the time a first start fills them in.
    expect(windows).toContain("if (!process.env[name]) delete process.env[name];");
    for (const name of ["REPORT_PORT", "GATEWAY_PORT", "MOBILE_PORT", "MOBILE_LOCAL_REPORT_URL"]) {
      expect(windows).toContain(name);
      expect(read("start.sh.hbs")).toContain(name);
    }
  });
});

describe("a release made to be shared", () => {
  it("names the secrets it leaves out, and its first start makes them once, the same in both files", () => {
    const compile = read("compile.ts");
    expect(compile).toContain('"bin/first-start"');
    for (const name of ["BETTER_AUTH_SECRET", "CHAT_BRIDGE_SECRET", "REPORT_ENCRYPTION_KEY"])
      expect(compile).toContain(`"${name}"`);

    const start = read("start.sh.hbs");
    const block = /if \[ -f bin\/first-start \]; then[\s\S]*?\nfi\n/.exec(start)![0];
    const folder = mkdtempSync(join(tmpdir(), "first-start-"));
    try {
      mkdirSync(join(folder, "bin"));
      mkdirSync(join(folder, "backend"));
      writeFileSync(join(folder, ".env"), "PORT=1\nA_SECRET=\nB_SECRET=\nMINE=\n");
      writeFileSync(join(folder, "backend/.env"), "A_SECRET=\nWEBHOOK_SECRET=\n");
      writeFileSync(join(folder, "bin/first-start"), "A_SECRET\nB_SECRET\n");
      const script = `set -euo pipefail; log() { :; }; fail() { echo "$*" >&2; exit 1; }\n${block}`;
      const run = () => spawnSync("bash", ["-c", script], { cwd: folder, encoding: "utf8" });
      expect(run().status).toBe(0);
      const root = readFileSync(join(folder, ".env"), "utf8");
      const [, a, b] = /^PORT=1\nA_SECRET=([0-9a-f]{64})\nB_SECRET=([0-9a-f]{64})\nMINE=\n$/.exec(
        root
      )!;
      expect(a).not.toBe(b);
      expect(readFileSync(join(folder, "backend/.env"), "utf8")).toBe(
        `A_SECRET=${a}\nWEBHOOK_SECRET=\n`
      );
      expect(run().status).toBe(0);
      expect(readFileSync(join(folder, ".env"), "utf8")).toBe(root);
    } finally {
      rmSync(folder, { recursive: true, force: true });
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
