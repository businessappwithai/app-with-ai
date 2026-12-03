/**
 * `--with-mobile`: a project generated with it carries the phone app's agent, the overlay that
 * builds MobileAI at a pinned commit, a local launcher and the secrets both sides need; one
 * generated without it carries none of it (the pipeline only calls `writeMobile` when asked).
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { parseModel } from "../../../pipeline/parse-model";
import {
  APPLICATION_TOOLS, MOBILE_OVERLAY, MOBILE_REF, REPORTING_TOOLS, mobileAgentCode, mobileBackendEnv,
  mobileEnv, renderMobileAgent, renderMobileCompose, writeMobile,
} from "../mobile";
import { RUN_MOBILE_SOURCE } from "../mobile-launcher";

const EXAMPLES = join(import.meta.dirname, "../../../../../../common/language/examples");
const FIXTURE = join(import.meta.dirname, "fixtures/mobile-agent");
const crm = () => parseModel(readFileSync(join(EXAMPLES, "crm.eml.mmd"), "utf8"));
const OPTIONS = { projectName: "crm", backendPort: 4001, frontendPort: 4000, chat: false };

const project = (backendEnv = "PORT=4001\nCORS_ORIGIN=http://localhost:4000\n") => {
  const dir = mkdtempSync(join(tmpdir(), "mobile-gen-"));
  mkdirSync(join(dir, "backend"));
  writeFileSync(join(dir, "backend/.env"), backendEnv);
  return dir;
};

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]
  );
}

/** The shape MobileAI's agent loader insists on (`ManifestSchema`), and its I-12 key check. */
const SECRET_KEY = /(^|_)(secret|secrets|password|passwd|pwd|credentials?|apikey|privatekey|accesskey|clientsecret|bearer|token|auth|authorization|key)(_|$)/i;

describe("renderMobileAgent", () => {
  // MobileAI ADR-0017: a person edits a record from its form on the phone, saved through the
  // application as them. The phone offers Save only when the agent grants appwithai:write.
  it("grants the person's edits from the phone, in the manifest and the policy", () => {
    const files = renderMobileAgent(crm(), "crm");
    expect(files["agent.yaml"]).toMatch(/- "appwithai:write"/);
    expect(files["policies/policy.yaml"]).toMatch(/- "appwithai:write"/);
  });

  it("names the application, its tools and grants, and suggests questions in the model's own words", () => {
    const files = renderMobileAgent(crm(), "crm");
    const yaml = files["agent.yaml"]!;
    expect(yaml).toContain('  code: "crm"');
    expect(yaml).toContain('  name: "Crm"');
    for (const tool of [...APPLICATION_TOOLS, ...REPORTING_TOOLS]) expect(yaml).toContain(`  - "${tool}"`);
    expect(yaml).toContain('  - "reporting:read"');
    expect(yaml).toMatch(/suggestions:\n {4}- "What records can I see\?"\n {4}- "Show me [a-z ]+s"\n {4}- "Which [a-z ]+ are waiting for me\?"/);
  });

  it("carries one knowledge page per entity from the assistant's skills, front matter removed", () => {
    const model = crm();
    const files = renderMobileAgent(model, "crm");
    const pages = Object.keys(files).filter((f) => f.startsWith("rag/knowledge/"));
    expect(pages.length).toBe(model.entities.length + 1); // + index.md
    for (const page of pages) {
      expect(files[page]!.startsWith("---")).toBe(false);
      expect(files[page]).toMatch(/^# /m);
      expect(files["rag/rag.yaml"]).toContain(`"${page}"`);
    }
  });

  it("I-12: no key in the manifest or the policy looks like a credential, and no value does", () => {
    const files = renderMobileAgent(crm(), "crm");
    for (const name of ["agent.yaml", "policies/policy.yaml", "rag/rag.yaml"]) {
      for (const line of files[name]!.split("\n")) {
        const key = /^\s*([A-Za-z_]+):/.exec(line)?.[1];
        if (key) expect(SECRET_KEY.test(key), `${name}: ${key}`).toBe(false);
        expect(line).not.toMatch(/sk-|ghp_|eyJ[A-Za-z0-9_-]{10,}\./);
      }
    }
  });

  it("is deterministic, and matches the fixture MobileAI loads (regenerate both together)", () => {
    const files = renderMobileAgent(crm(), "crm");
    expect(renderMobileAgent(crm(), "crm")).toEqual(files);
    const fixture = Object.fromEntries(walk(FIXTURE).map((f) => [relative(FIXTURE, f), readFileSync(f, "utf8")]));
    expect(files).toEqual(fixture);
  });

  it("names the agent in the characters MobileAI's Dockerfile accepts", () => {
    expect(mobileAgentCode("Hospital Management_System")).toBe("hospital-management-system");
    expect(mobileAgentCode("--")).toBe("application");
    expect(mobileAgentCode("crm")).toMatch(/^[a-z0-9-]+$/);
  });
});

describe("the environment", () => {
  const secrets = { mobileBridge: "m".repeat(43), chatBridge: "c".repeat(43), tenantId: "0b0a1d7e-5c1a-4f7e-9a51-2a9f3c6c2d10" };

  it("adds the overlay beside chat's rather than replacing it", () => {
    const withChat = "COMPOSE_FILE=docker-compose.yml:assistant/deploy/docker-compose.chat.yml\nCHAT_BRIDGE_SECRET=keep\n";
    const out = mobileEnv(withChat, { ...OPTIONS, chat: true }, secrets);
    expect(out).toContain(`COMPOSE_FILE=docker-compose.yml:assistant/deploy/docker-compose.chat.yml:${MOBILE_OVERLAY}`);
    expect(out).toContain("CHAT_BRIDGE_SECRET=keep");
    expect(out).not.toContain(`CHAT_BRIDGE_SECRET=${secrets.chatBridge}`);
    expect(out).toContain("MOBILE_REPORT_URL=http://report:3000/report");
    expect(out).toMatch(/^MOBILE_BACKEND_CORS_ORIGIN=.*http:\/\/localhost:4080.*http:\/\/localhost:4090$/m);
    expect(mobileEnv(out, { ...OPTIONS, chat: true }, secrets)).toBe(out);
  });

  it("gives the backend both secrets and trusts the phone's origin, keeping what it had", () => {
    const out = mobileBackendEnv("PORT=4001\nCORS_ORIGIN=http://localhost:4000\nMOBILE_BRIDGE_SECRET=old\n", secrets);
    expect(out).toContain("CORS_ORIGIN=http://localhost:4000,http://localhost:4090");
    expect(out).toContain("MOBILE_BRIDGE_SECRET=old");
    expect(out).toContain(`CHAT_BRIDGE_SECRET=${secrets.chatBridge}`);
    expect(mobileBackendEnv(out, secrets)).toBe(out);
  });

  it("fills the backend template's empty secret line in place instead of leaving it empty", () => {
    const out = mobileBackendEnv("PORT=4001\n# Give the same value to MobileAI.\nMOBILE_BRIDGE_SECRET=\nLOG_LEVEL=info\n", secrets);
    expect(out).toContain(`# Give the same value to MobileAI.\nMOBILE_BRIDGE_SECRET=${secrets.mobileBridge}\nLOG_LEVEL=info`);
    expect(out.match(/MOBILE_BRIDGE_SECRET=/g)).toHaveLength(1);
  });
});

describe("writeMobile", () => {
  it("writes the agent, overlay, launcher, Android config and README, with one set of secrets on both sides", async () => {
    const dir = project();
    await writeMobile(dir, crm(), OPTIONS);
    for (const file of ["agent/agent.yaml", "agent/policies/policy.yaml", "agent/prompts/system.md", "agent/rag/rag.yaml",
      "docker-compose.mobile.yml", "run-mobile.ts", "android/agent-config.json", "README.md"]) {
      expect(existsSync(join(dir, "mobile", file)), file).toBe(true);
    }
    const env = readFileSync(join(dir, ".env"), "utf8");
    const backend = readFileSync(join(dir, "backend/.env"), "utf8");
    for (const name of ["MOBILE_BRIDGE_SECRET", "CHAT_BRIDGE_SECRET"]) {
      const value = new RegExp(`^${name}=(.{43})$`, "m").exec(env)?.[1];
      expect(value, name).toBeTruthy();
      expect(backend).toContain(`${name}=${value}`);
    }
    const tenant = /^APPWITHAI_TENANT_ID=(.+)$/m.exec(env)?.[1];
    expect(tenant).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.parse(readFileSync(join(dir, "mobile/android/agent-config.json"), "utf8"))).toMatchObject({
      AUTH_MODE: "appwithai", APPWITHAI_TENANT_ID: tenant, ENABLED_AGENTS: "crm",
    });
    expect(env).toContain(`MOBILE_REF=${MOBILE_REF}`);
    expect(env).toMatch(/^MOBILE_GIT_TOKEN=$/m);
    expect(readFileSync(join(dir, ".gitignore"), "utf8")).toMatch(/^mobile\/\.checkout\/$/m);
  });

  it("takes a secret the backend already holds rather than writing a second one", async () => {
    const dir = project(`PORT=4001\nMOBILE_BRIDGE_SECRET=${"b".repeat(43)}\n`);
    await writeMobile(dir, crm(), OPTIONS);
    expect(readFileSync(join(dir, ".env"), "utf8")).toContain(`MOBILE_BRIDGE_SECRET=${"b".repeat(43)}`);
    expect(readFileSync(join(dir, "backend/.env"), "utf8").match(/MOBILE_BRIDGE_SECRET=/g)).toHaveLength(1);
  });

  it("never replaces a secret, and a second run changes nothing", async () => {
    const dir = project();
    await writeMobile(dir, crm(), OPTIONS);
    const read = () => [".env", "backend/.env", ".gitignore", "mobile/docker-compose.mobile.yml", "mobile/android/agent-config.json"]
      .map((f) => readFileSync(join(dir, f), "utf8"));
    const first = read();
    await writeMobile(dir, crm(), OPTIONS);
    expect(read()).toEqual(first);
  });
});

describe("the compose overlay", () => {
  const overlay = renderMobileCompose(OPTIONS, "crm");

  it("builds MobileAI's own recipe at the pinned commit with this agent, the token as a build secret", () => {
    expect(overlay).toContain(`context: https://github.com/businessappwithai/MobileAI.git#\${MOBILE_REF:-${MOBILE_REF}}`);
    expect(overlay).toContain("agent: ./mobile/agent");
    expect(overlay).toContain("AGENT_CODE: crm");
    expect(overlay).toMatch(/secrets:\n {2}GIT_AUTH_TOKEN:\n {4}environment: MOBILE_GIT_TOKEN/);
    // D2: the token is never an argument or an environment value of a service.
    expect(overlay).not.toMatch(/^\s+(MOBILE_GIT_TOKEN|GIT_AUTH_TOKEN): \S/m);
  });

  it("names the services, signs in through the application's own session, and shares the secrets", () => {
    for (const service of ["mobile-api", "mobile", "backend", "report"]) expect(overlay).toContain(`\n  ${service}:\n`);
    expect(overlay).toContain("AUTH_MODE: appwithai");
    expect(overlay).toContain("APPWITHAI_APP_URL: http://backend:4001");
    expect(overlay).toContain("APP_BACKEND_URL: http://backend:4001");
    expect(overlay).toContain("MOBILE_API_URL: http://mobile-api:8787");
    expect(overlay).toContain('"${MOBILE_PORT:-4090}:8080"');
  });
});

describe("run-mobile.ts", () => {
  it("refuses clearly without Node 20+ or pnpm, and never writes the token into the checkout", () => {
    expect(RUN_MOBILE_SOURCE).toContain('tool("node", 20)');
    expect(RUN_MOBILE_SOURCE).toContain('tool("pnpm")');
    expect(RUN_MOBILE_SOURCE).toContain("http.https://github.com/.extraHeader=Authorization: Basic");
    expect(RUN_MOBILE_SOURCE).not.toMatch(/remote add|x-access-token:\$\{[^}]+\}@github/);
  });

  it("routes only sign-in, sign-out and get-session to the application, and /api/v1 to the phone's server", () => {
    expect(RUN_MOBILE_SOURCE).toContain(String.raw`/^\/api\/auth\/(sign-in\/email|sign-out|get-session)$/`);
    expect(RUN_MOBILE_SOURCE).toContain('url.pathname.startsWith("/api/v1/")');
    expect(RUN_MOBILE_SOURCE).toContain("AUTH_MODE: \"appwithai\"");
  });

  it("is Bun-only TypeScript (the project's toolchain) with no node:crypto", () => {
    expect(RUN_MOBILE_SOURCE.startsWith("#!/usr/bin/env bun")).toBe(true);
    expect(RUN_MOBILE_SOURCE).not.toContain("node:crypto");
  });
});

describe("the browser bundle", () => {
  it("reaches mobile.ts through the pipeline, so it must not import node:crypto", () => {
    const source = readFileSync(join(import.meta.dirname, "../mobile.ts"), "utf8");
    expect(source).not.toMatch(/from "node:crypto"|require\("node:crypto"\)/);
  });
});
