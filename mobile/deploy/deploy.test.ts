import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** ADR-0015 — what the deployment recipe lets into an image layer and into the page. */

const here = resolve(__dirname);
const dockerfile = readFileSync(join(here, "Dockerfile"), "utf8");
const nginx = readFileSync(join(here, "nginx/default.conf.template"), "utf8");
const entry = readFileSync(join(here, "entrypoint/40-lap-env.sh"), "utf8");

describe("deploy/Dockerfile", () => {
  it("D2: never takes the repository token as an ARG or ENV (it is a BuildKit secret)", () => {
    const instructions = dockerfile.split("\n").filter((l) => /^\s*(ARG|ENV)\b/.test(l));
    for (const line of instructions) expect(line).not.toMatch(/TOKEN|SECRET|PASSWORD/i);
  });

  it("has the api and web targets, and takes the agent package from its own build context", () => {
    expect(dockerfile).toMatch(/^FROM .* AS api$/m);
    expect(dockerfile).toMatch(/^FROM .* AS web$/m);
    expect(dockerfile).toContain("COPY --from=agent . /tmp/agent/");
    expect(dockerfile).toContain("bun run gen:agents");
  });
});

describe("deploy/nginx", () => {
  it("routes only sign-in, sign-out and get-session to the application, and /api/v1 to the agent API", () => {
    expect(nginx).toMatch(/location ~ \^\/api\/auth\/\(sign-in\/email\|sign-out\|get-session\)\$/);
    expect(nginx).toContain("location /api/auth/ { return 404; }");
    expect(nginx).toMatch(/location \/api\/v1\/ \{\s*proxy_pass \$\{MOBILE_API_URL\};/);
  });
});

describe("deploy/entrypoint/40-lap-env.sh", () => {
  const run = (env: Record<string, string>): string => {
    const dir = mkdtempSync(join(tmpdir(), "lap-env-"));
    const script = join(dir, "run.sh");
    writeFileSync(script, entry.replace("/usr/share/nginx/html/env.js", join(dir, "env.js")));
    execFileSync("sh", [script], { env: { PATH: process.env["PATH"] ?? "", ...env }, stdio: "pipe" });
    return readFileSync(join(dir, "env.js"), "utf8");
  };

  it("I-12: writes the allowed names and never a secret, even when one is in the environment", () => {
    const out = run({
      AUTH_MODE: "appwithai",
      APPWITHAI_TENANT_ID: "0b0a1d7e-5c1a-4f7e-9a51-2a9f3c6c2d10",
      MOBILE_BRIDGE_SECRET: "never-on-the-page-0123456789abcdef",
      CHAT_BRIDGE_SECRET: "never-on-the-page-too-0123456789abcd",
      MOBILE_GIT_TOKEN: "ghp_never",
    });
    expect(out).toContain('AUTH_MODE: "appwithai"');
    expect(out).toContain("AGENT_API_URL: location.origin");
    expect(out).not.toMatch(/never|SECRET|TOKEN/);
  });

  it("escapes a value so it cannot end the string or the script", () => {
    const out = run({ APP_NAME: 'CRM "x" </script><script>alert(1)' });
    const window: { __LAP_ENV__?: Record<string, string> } = {};
    new Function("window", "location", out)(window, { origin: "https://m" });
    expect(window.__LAP_ENV__?.["APP_NAME"]).toBe('CRM "x" </script><script>alert(1)');
    expect(out).not.toContain("</script>");
  });
});
