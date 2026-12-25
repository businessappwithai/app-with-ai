/**
 * The phone app in every generated project: its source, the agent derived from the model, the
 * overlay that builds the two together, the local launcher, and the secrets both sides need.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { parseModel } from "../../../pipeline/parse-model";
import {
  APPLICATION_TOOLS,
  MOBILE_OVERLAY,
  MOBILE_REF,
  REPORTING_TOOLS,
  mobileAgentCode,
  mobileBackendEnv,
  mobileEnv,
  renderMobileAgent,
  renderMobileCompose,
  writeMobile,
} from "../mobile";
import { RUN_MOBILE_SOURCE } from "../mobile-launcher";
import { MOBILE_REPOSITORY } from "../vendor-mobile";

const EXAMPLES = join(import.meta.dirname, "../../../../../../common/language/examples");
/** The package the phone app's own loader is tested on (`generatedPackage.test.ts`). */
const FIXTURE = join(
  import.meta.dirname,
  "../../../../../../mobile/tests/fixtures/appwithai-generated-agent"
);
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

/** The shape the phone app's agent loader insists on (`ManifestSchema`), and its I-12 key check. */
const SECRET_KEY =
  /(^|_)(secret|secrets|password|passwd|pwd|credentials?|apikey|privatekey|accesskey|clientsecret|bearer|token|auth|authorization|key)(_|$)/i;

describe("renderMobileAgent", () => {
  // mobile/ADR 0017: a person edits a record from its form on the phone, saved through the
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
    for (const tool of [...APPLICATION_TOOLS, ...REPORTING_TOOLS])
      expect(yaml).toContain(`  - "${tool}"`);
    expect(yaml).toContain('  - "reporting:read"');
    expect(yaml).toMatch(
      /suggestions:\n {4}- "What records can I see\?"\n {4}- "Which reports can I see\?"/
    );
  });

  it("ranks record types to suggest, and never suggests one by name: the person may not read it", () => {
    const yaml = renderMobileAgent(crm(), "crm")["agent.yaml"]!;
    const ranked = [
      ...yaml.matchAll(/^ {4}- \{ name: "([^"]+)", plural: "([^"]+)", moves: (true|false) \}$/gm),
    ];
    // Every one that has a list of its own: an administrator may put any of them on the phone.
    expect(ranked).toHaveLength(crm().entities.filter((e) => !e.parentEntity).length);
    // Records with a lifecycle first: those are what a person works through.
    const moves = ranked.map((m) => m[3] === "true");
    expect(moves).toEqual([...moves].sort((a, b) => Number(b) - Number(a)));
    const suggestions = /suggestions:\n((?: {4}- .*\n)+)/.exec(yaml)![1]!;
    for (const [, , plural] of ranked) expect(suggestions).not.toContain(plural!);
  });

  it("offers a record type with an acronym in its name under a name the application knows", () => {
    const model = crm();
    const [first] = model.entities;
    const files = renderMobileAgent(
      { ...model, entities: [{ ...first!, name: "AMLScreening" }] },
      "crm"
    );
    expect(files["agent.yaml"]).toContain('name: "AML Screening", plural: "AML screenings"');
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

  it("writes the pages for a person: labels and buttons, no column code or tool name", () => {
    const files = renderMobileAgent(crm(), "crm");
    const page = files["rag/knowledge/bus_opportunity.md"]!;
    expect(page).toMatch(/## How to move an? .+ on: its buttons/);
    expect(page).toMatch(/moves it from .+ to .+\. Pressed by /);
    for (const [name, text] of Object.entries(files)) {
      if (!name.startsWith("rag/knowledge/")) continue;
      expect(text, name).not.toMatch(/search_records|open_record|press_action|recordType/);
      expect(text, name).not.toMatch(/\bA [AEIOU]/);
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

  it("is deterministic, and is the package the phone app's loader is tested on", () => {
    const files = renderMobileAgent(crm(), "crm");
    expect(renderMobileAgent(crm(), "crm")).toEqual(files);
    const fixture = Object.fromEntries(
      walk(FIXTURE).map((f) => [relative(FIXTURE, f), readFileSync(f, "utf8")])
    );
    expect(files).toEqual(fixture);
  });

  it("names the agent in the characters the phone app's Dockerfile accepts", () => {
    expect(mobileAgentCode("Hospital Management_System")).toBe("hospital-management-system");
    expect(mobileAgentCode("--")).toBe("application");
    expect(mobileAgentCode("crm")).toMatch(/^[a-z0-9-]+$/);
  });
});

describe("the environment", () => {
  const secrets = {
    mobileBridge: "m".repeat(43),
    chatBridge: "c".repeat(43),
    tenantId: "0b0a1d7e-5c1a-4f7e-9a51-2a9f3c6c2d10",
  };

  it("adds the overlay beside chat's rather than replacing it", () => {
    const withChat =
      "COMPOSE_FILE=docker-compose.yml:assistant/deploy/docker-compose.chat.yml\nCHAT_BRIDGE_SECRET=keep\n";
    const out = mobileEnv(withChat, { ...OPTIONS, chat: true }, secrets);
    expect(out).toContain(
      `COMPOSE_FILE=docker-compose.yml:assistant/deploy/docker-compose.chat.yml:${MOBILE_OVERLAY}`
    );
    expect(out).toContain("CHAT_BRIDGE_SECRET=keep");
    expect(out).not.toContain(`CHAT_BRIDGE_SECRET=${secrets.chatBridge}`);
    expect(out).toContain("MOBILE_REPORT_URL=http://report:3000/report");
    expect(out).toMatch(
      /^MOBILE_BACKEND_CORS_ORIGIN=.*http:\/\/localhost:4080.*http:\/\/localhost:4090$/m
    );
    expect(mobileEnv(out, { ...OPTIONS, chat: true }, secrets)).toBe(out);
  });

  it("gives the backend both secrets and trusts the phone's origin, keeping what it had", () => {
    const out = mobileBackendEnv(
      "PORT=4001\nCORS_ORIGIN=http://localhost:4000\nMOBILE_BRIDGE_SECRET=old\n",
      secrets
    );
    expect(out).toContain("CORS_ORIGIN=http://localhost:4000,http://localhost:4090");
    expect(out).toContain("MOBILE_BRIDGE_SECRET=old");
    expect(out).toContain(`CHAT_BRIDGE_SECRET=${secrets.chatBridge}`);
    expect(mobileBackendEnv(out, secrets)).toBe(out);
  });

  it("fills the backend template's empty secret line in place instead of leaving it empty", () => {
    const out = mobileBackendEnv(
      "PORT=4001\n# Give the same value to MobileAI.\nMOBILE_BRIDGE_SECRET=\nLOG_LEVEL=info\n",
      secrets
    );
    expect(out).toContain(
      `# Give the same value to MobileAI.\nMOBILE_BRIDGE_SECRET=${secrets.mobileBridge}\nLOG_LEVEL=info`
    );
    expect(out.match(/MOBILE_BRIDGE_SECRET=/g)).toHaveLength(1);
  });
});

describe("writeMobile", () => {
  it("writes the agent, overlay, launcher, Android config and README, with one set of secrets on both sides", async () => {
    const dir = project();
    await writeMobile(dir, crm(), OPTIONS, null);
    for (const file of [
      "agent/agent.yaml",
      "agent/policies/policy.yaml",
      "agent/prompts/system.md",
      "agent/rag/rag.yaml",
      "docker-compose.mobile.yml",
      "run-mobile.ts",
      "android/agent-config.json",
      "README.md",
    ]) {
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
    expect(
      JSON.parse(readFileSync(join(dir, "mobile/android/agent-config.json"), "utf8"))
    ).toMatchObject({
      AUTH_MODE: "appwithai",
      APPWITHAI_TENANT_ID: tenant,
      ENABLED_AGENTS: "crm",
    });
    // The source is public or already here: nothing asks for a token.
    expect(env).not.toMatch(/TOKEN/);
    expect(env).toMatch(/^MOBILE_PUBLIC_ORIGIN=$/m);
  });

  it("takes a secret the backend already holds rather than writing a second one", async () => {
    const dir = project(`PORT=4001\nMOBILE_BRIDGE_SECRET=${"b".repeat(43)}\n`);
    await writeMobile(dir, crm(), OPTIONS, null);
    expect(readFileSync(join(dir, ".env"), "utf8")).toContain(
      `MOBILE_BRIDGE_SECRET=${"b".repeat(43)}`
    );
    expect(
      readFileSync(join(dir, "backend/.env"), "utf8").match(/MOBILE_BRIDGE_SECRET=/g)
    ).toHaveLength(1);
  });

  it("never replaces a secret, and a second run changes nothing", async () => {
    const dir = project();
    await writeMobile(dir, crm(), OPTIONS, null);
    const read = () =>
      [
        ".env",
        "backend/.env",
        "mobile/docker-compose.mobile.yml",
        "mobile/android/agent-config.json",
      ].map((f) => readFileSync(join(dir, f), "utf8"));
    const first = read();
    await writeMobile(dir, crm(), OPTIONS, null);
    expect(read()).toEqual(first);
  });
});

describe("the compose overlay", () => {
  const overlay = renderMobileCompose(OPTIONS, "crm", true);

  it("builds the project's own copy of the phone app with this agent, and needs no secret to do it", () => {
    expect(overlay).toContain("context: ./mobile/platform");
    expect(overlay).toContain("agent: ./mobile/agent");
    expect(overlay).toContain("AGENT_CODE: crm");
    expect(overlay).not.toMatch(/GIT_|secrets:|github\.com/);
  });

  it("fetches this repository's mobile/ where there was no copy", () => {
    expect(renderMobileCompose(OPTIONS, "crm", false)).toContain(
      `context: ${MOBILE_REPOSITORY}#\${MOBILE_REF:-${MOBILE_REF}}:mobile`
    );
  });

  it("trusts the public address on both sides only when one is set", () => {
    const origin = "${MOBILE_PUBLIC_ORIGIN:+,${MOBILE_PUBLIC_ORIGIN}}";
    expect(overlay.split(origin)).toHaveLength(3);
  });

  it("names the services, signs in through the application's own session, and shares the secrets", () => {
    for (const service of ["mobile-api", "mobile", "backend", "report"])
      expect(overlay).toContain(`\n  ${service}:\n`);
    expect(overlay).toContain("AUTH_MODE: appwithai");
    expect(overlay).toContain("APPWITHAI_APP_URL: http://backend:4001");
    expect(overlay).toContain("APP_BACKEND_URL: http://backend:4001");
    expect(overlay).toContain("MOBILE_API_URL: http://mobile-api:8787");
    expect(overlay).toContain('"${MOBILE_PORT:-4090}:8080"');
  });
});

describe("run-mobile.ts", () => {
  it("builds and serves on Bun alone, and asks for no token", () => {
    expect(RUN_MOBILE_SOURCE).toContain('run("bun", ["install"], BUILD)');
    expect(RUN_MOBILE_SOURCE).toContain('spawn("bun", ["services/agent-api/src/main.ts"]');
    expect(RUN_MOBILE_SOURCE).not.toMatch(/"node"|pnpm|npm/);
    expect(RUN_MOBILE_SOURCE).not.toMatch(/GIT_TOKEN|extraHeader|x-access-token/);
  });

  it("builds from the project's copy, else from this repository", () => {
    expect(RUN_MOBILE_SOURCE).toContain('join(PROJECT, "mobile", "platform")');
    expect(RUN_MOBILE_SOURCE).toContain(`const REPOSITORY = "${MOBILE_REPOSITORY}"`);
  });

  it("routes only sign-in, sign-out and get-session to the application, and /api/v1 to the phone's server", () => {
    expect(RUN_MOBILE_SOURCE).toContain(
      String.raw`/^\/api\/auth\/(sign-in\/email|sign-out|get-session)$/`
    );
    expect(RUN_MOBILE_SOURCE).toContain('url.pathname.startsWith("/api/v1/")');
    expect(RUN_MOBILE_SOURCE).toContain('AUTH_MODE: "appwithai"');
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
