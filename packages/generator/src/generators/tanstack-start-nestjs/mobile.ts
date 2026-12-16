/**
 * `--with-mobile` — the phone app that comes with a generated application.
 *
 * The mobile app is MobileAI (a separate, private repository). It is not copied in: a generated
 * project builds it from a pinned commit (`MOBILE_REF`). (The reporting platform, which lives in
 * this repository, is copied in instead: `vendor-reporting.ts`.) What this file writes is only what is particular to *this* application:
 *
 *  - `mobile/agent/`  — the agent the phone talks to, derived from the model: its name, its
 *    suggestions, the AppWithAI tools, and knowledge pages from the same derivations as the
 *    assistant's skills (`renderSkills`), so "how do I…" questions are answered from the
 *    Application Dictionary, the lifecycle buttons and `%%rbac`. Configuration only: MobileAI's
 *    loader refuses anything shaped like a credential (its invariant I-12).
 *  - `mobile/docker-compose.mobile.yml` — the overlay that builds MobileAI's own recipe
 *    (`deploy/Dockerfile`) at `MOBILE_REF` with that agent, and serves the phone app on one origin
 *    beside the application, so a person signs in with the application's own e-mail and password.
 *  - `mobile/run-mobile.ts` — the same, locally, without Docker.
 *  - `mobile/android/agent-config.json` and `mobile/README.md`.
 *  - `.env` and `backend/.env` entries: the two bridge secrets the application and the reporting
 *    platform check, the tenant id, the mobile origin the application must trust. Never replaces a
 *    value already there.
 *
 * Access is the application's, unchanged: the phone's server reads the application and the
 * reporting platform *as the signed-in person* (MobileAI ADR-0014/0015), so the Application
 * Dictionary decides what a record looks like and the access controls decide what is there.
 *
 * Only `node:fs/promises`, `node:path` and Web Crypto — never `node:crypto`: the full-stack browser
 * bundle reaches the pipeline. `mobile` is off in the browser, so none of this runs there.
 */

import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { ParsedModel } from "../../pipeline/generate-application";
import { renderSkills } from "../../manual/skills";
import { buildReportingPack } from "../../reporting/pack";
import { newSecret } from "./vendor-assistant";
import { RUN_MOBILE_SOURCE } from "./mobile-launcher";

/** MobileAI, and the commit a generated project builds. Moved deliberately, with the fixture below. */
export const MOBILE_REPO = "https://github.com/businessappwithai/MobileAI.git";
export const MOBILE_REF = "1c55a346e8718eeab751e876969eb4481703a6c1";

/** Where the phone app is served, locally and by default under compose. */
export const MOBILE_PORT = 4090;
export const MOBILE_ORIGIN = `http://localhost:${MOBILE_PORT}`;

export const MOBILE_OVERLAY = "mobile/docker-compose.mobile.yml";

/**
 * The tools a generated agent may name — MobileAI's `APPWITHAI_TOOL_IDS` and its reporting tools.
 * Held to MobileAI's own list by the fixture both repositories check (`__tests__/fixtures/mobile-agent`).
 */
export const APPLICATION_TOOLS = [
  "appwithai.entities.list",
  "appwithai.dictionary.describe",
  "appwithai.record.search",
  "appwithai.record.get",
  "appwithai.record.actions",
] as const;
export const REPORTING_TOOLS = [
  "reporting.search",
  "reporting.report.run",
  "reporting.chart.data",
  "reporting.dashboard.get",
] as const;

export interface MobileOptions {
  projectName: string;
  backendPort: number;
  frontendPort: number;
  /** The chat assistant is on too: its origin is trusted, and the platform is served under /report. */
  chat: boolean;
}

/** The agent's code: lower-case letters, digits and `-`, as MobileAI's Dockerfile requires. */
export function mobileAgentCode(projectName: string): string {
  const slug = projectName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return slug === "" ? "application" : slug.slice(0, 48).replace(/-+$/, "");
}

/** "hospital-management-system" → "Hospital Management System". */
function displayName(projectName: string): string {
  const words = projectName.replace(/[_-]+/g, " ").trim();
  return words === "" ? "Application" : words.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/** "FeeInvoice" / "fee_invoice" → "fee invoice". */
function phrase(name: string): string {
  return name.replace(/_/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().trim();
}

function plural(words: string): string {
  if (/(s|x|z|ch|sh)$/.test(words)) return `${words}es`;
  if (/[^aeiou]y$/.test(words)) return `${words.slice(0, -1)}ies`;
  return `${words}s`;
}

/** A YAML scalar: JSON's double-quoted string is valid YAML. */
const q = (value: string): string => JSON.stringify(value);

function hasReports(model: ParsedModel, projectName: string): boolean {
  try {
    return buildReportingPack(model, { projectName, databaseName: projectName }).reports.length > 0;
  } catch {
    return false;
  }
}

/**
 * The agent package, as relative path → content. Deterministic: the same model gives the same
 * bytes, which is what lets MobileAI hold a generated package as a fixture.
 */
export function renderMobileAgent(model: ParsedModel, projectName: string): Record<string, string> {
  const code = mobileAgentCode(projectName);
  const name = displayName(projectName);
  const reporting = hasReports(model, projectName);
  const tools = [...APPLICATION_TOOLS, ...(reporting ? REPORTING_TOOLS : [])];
  // appwithai:write: the person saves an edit from a record's form (MobileAI ADR-0017) — through
  // the application, as them, judged by its own rules. No tool writes, and the model never does.
  const grants = ["appwithai:read", "appwithai:write", ...(reporting ? ["reporting:read"] : [])];

  // What a person on a phone asks about: transactional records — the ones with a lifecycle (work
  // waits on them), holding the most references (an admission names a patient, a doctor, a bed;
  // master data such as users and departments names few). Line items live inside their parent.
  const withMachine = new Set(model.workflows.filter((w) => w.states.length > 0).map((w) => w.entity));
  const references = (e: (typeof model.entities)[number]) =>
    e.attributes.filter((a) => a.isForeignKey || /_id$/.test(a.name)).length;
  const ranked = model.entities
    .filter((e) => !e.parentEntity && e.attributes.length > 0)
    .map((e, order) => ({ e, order, machine: withMachine.has(e.name), refs: references(e) }))
    .sort((a, b) => Number(b.machine) - Number(a.machine) || b.refs - a.refs || a.order - b.order)
    .map((r) => r.e);
  const first = ranked[0] ? phrase(ranked[0].name) : undefined;
  const second = ranked[1] && withMachine.has(ranked[1].name) ? phrase(ranked[1].name) : first;
  const suggestions = [
    "What records can I see?",
    ...(first ? [`Show me ${plural(first)}`] : []),
    ...(second ? [`Which ${plural(second)} are waiting for me?`] : []),
    ...(reporting ? ["Which reports can I see?"] : []),
  ];

  const files: Record<string, string> = {};
  files["package.json"] = `${JSON.stringify({ name: `@lap-agents/${code}`, version: "1.0.0", private: true, type: "module" })}\n`;

  files["agent.yaml"] = [
    `# Generated by appwithai --with-mobile from the ${name} model. Configuration only: no secret`,
    "# goes here (MobileAI I-12). The application's address and the bridge secrets are the server's",
    "# environment (mobile/docker-compose.mobile.yml, mobile/run-mobile.ts).",
    "package:",
    `  id: ${q(code)}`,
    '  version: "1.0.0"',
    "",
    "agent:",
    `  code: ${q(code)}`,
    `  name: ${q(name)}`,
    `  description: ${q(`Answers questions about your records in ${name}${reporting ? " and finds its reports" : ""} — read as you, with exactly the access you have there.`)}`,
    `  greeting: ${q(`${name} here — ask me about your records${reporting ? " or reports" : ""}.`)}`,
    "  suggestions:",
    ...suggestions.map((s) => `    - ${q(s)}`),
    "",
    "model:",
    '  name: "qwen3-0.6b"',
    "  temperature: 0.2",
    "  max_output_tokens: 256",
    "",
    "rag:",
    '  profile: "business_application"',
    '  version: "1"',
    "  retrieve_k: 8",
    "  select_k: 3",
    "  min_score: 0.35",
    "  max_chunk_tokens: 220",
    '  strategy: "local_first"',
    "  sources:",
    '    - "application_guide"',
    "",
    "tools:",
    ...tools.map((t) => `  - ${q(t)}`),
    "",
    "grants:",
    ...grants.map((g) => `  - ${q(g)}`),
    "",
    "memory:",
    "  scopes:",
    '    - "user"',
    '    - "conversation"',
    '    - "task"',
    "",
    "channels:",
    '  - "chat"',
    '  - "voice"',
    "",
    "policies:",
    '  version: "1"',
    "  require_sources_for_business_facts: true",
    "  min_confidence: 0.4",
    "",
    "minimum_runtime:",
    '  version: "1.0.0"',
    "",
    "prompts:",
    '  system: "prompts/system.md"',
    "",
  ].join("\n");

  files["policies/policy.yaml"] = [
    "# Read-only (MobileAI ADR-0014 D1): no grant here lets the agent press an action button or",
    "# change a record. Configuration only (I-12).",
    'version: "1"',
    "require_sources_for_business_facts: true",
    "min_confidence: 0.4",
    "min_evidence_score: 0.35",
    "business_fact_intents:",
    ...["record_types", "record_describe", "record_search", "record_open", ...(reporting ? ["report_lookup"] : [])].map(
      (i) => `  - ${q(i)}`
    ),
    "allowed_tools:",
    ...tools.map((t) => `  - ${q(t)}`),
    "grants:",
    ...grants.map((g) => `  - ${q(g)}`),
    "",
  ].join("\n");

  files["prompts/system.md"] = [
    `You are the ${name} assistant on the phone. You help a person work with ${name}${reporting ? " and its reporting platform" : ""}.`,
    "",
    "Everything you can see, you see **as that person**: the application answers with exactly their",
    "own access. If a record or a report is not there, say so — never suggest it exists and is hidden,",
    "and never guess what it would contain.",
    "",
    "- **What is true now** — records, their fields and status, what is waiting for the person" +
      (reporting ? ", the rows of a report" : "") + ". These come only from the live tools.",
    "- **How things work** — what a record type holds, which buttons move a record and who may press",
    "  them. These come from the retrieved guide, quoted with its section.",
    "",
    "Name record types and fields exactly as the application shows them. You can list the actions a",
    "record offers; you cannot press one. Tell the person to press it in the application.",
    "",
    "Style: brief. Give the record's identifier back so the person knows which record you mean.",
    "",
  ].join("\n");

  // Knowledge: the assistant's skills, from the same derivations as the manual. The front matter is
  // for the assistant's loader, not for retrieval; the tool names are the phone's.
  const skills = renderSkills(model, { name: projectName });
  const documents: string[] = [];
  for (const [file, content] of Object.entries(skills).sort(([a], [b]) => a.localeCompare(b))) {
    const body = content
      .replace(/^---\n[\s\S]*?\n---\n+/, "")
      .replace(/`open_record`/g, "`get_record`");
    const target = `rag/knowledge/${file}`;
    files[target] = body.endsWith("\n") ? body : `${body}\n`;
    documents.push(target);
  }
  files["rag/rag.yaml"] = [
    'profile: "business_application"',
    'version: "1"',
    "sources:",
    '  - code: "application_guide"',
    `    name: ${q(`How ${name} works`)}`,
    '    type: "manual"',
    "    documents:",
    ...documents.map((d) => `      - ${q(d)}`),
    "",
  ].join("\n");
  return files;
}

/** The value of `name` in an env file's text, or null. */
const envValue = (text: string, name: string): string | null =>
  new RegExp(`^${name}=(.*)$`, "m").exec(text)?.[1]?.trim() ?? null;

/** The origins the application must trust for a sign-in: its own front end, chat's gateway, the phone. */
export function backendOrigins(options: MobileOptions): string[] {
  return [
    `http://localhost:${options.frontendPort}`,
    `http://frontend:${options.frontendPort}`,
    ...(options.chat ? ["http://localhost:4080"] : []),
    MOBILE_ORIGIN,
  ];
}

export interface MobileSecrets {
  mobileBridge: string;
  chatBridge: string;
  tenantId: string;
}

/**
 * The root `.env` lines `--with-mobile` adds, skipping any name already set. The compose overlay is
 * appended to an existing `COMPOSE_FILE` (chat's) rather than replacing it.
 */
export function mobileEnv(existing: string, options: MobileOptions, secrets: MobileSecrets): string {
  let text = existing;
  const lines: string[] = [];
  const compose = envValue(text, "COMPOSE_FILE");
  if (compose === null) lines.push(`COMPOSE_FILE=docker-compose.yml:${MOBILE_OVERLAY}`);
  else if (!compose.split(":").includes(MOBILE_OVERLAY)) {
    text = text.replace(/^COMPOSE_FILE=.*$/m, `COMPOSE_FILE=${compose}:${MOBILE_OVERLAY}`);
  }
  const add = (name: string, value: string, comment?: string) => {
    if (envValue(text, name) !== null) return;
    if (comment) lines.push(`# ${comment}`);
    lines.push(`${name}=${value}`);
  };
  add("MOBILE_REF", MOBILE_REF, "The MobileAI commit the phone app is built from.");
  add(
    "MOBILE_GIT_TOKEN",
    "",
    "MobileAI is a private repository: a read-only GitHub token (contents: read) to fetch it. Never committed."
  );
  add("MOBILE_BRIDGE_SECRET", secrets.mobileBridge, "Signs the phone server's requests to the application (delegated sign-in).");
  add("CHAT_BRIDGE_SECRET", secrets.chatBridge);
  add("APPWITHAI_TENANT_ID", secrets.tenantId, "This deployment's tenant on the phone server.");
  add("MOBILE_PORT", String(MOBILE_PORT));
  add("MOBILE_BACKEND_CORS_ORIGIN", backendOrigins(options).join(","));
  add("MOBILE_REPORT_URL", options.chat ? "http://report:3000/report" : "http://report:3000");
  if (lines.length === 0) return text;
  const header = text.includes("--with-mobile") ? "" : "# Written by the generator for the phone app (--with-mobile). .env is not committed.\n";
  return `${text}${text && !text.endsWith("\n") ? "\n" : ""}${header}${lines.join("\n")}\n`;
}

/**
 * The backend's own `.env`, for running without Docker: it must trust the phone's origin (Better
 * Auth refuses a sign-in from one it does not know) and hold both bridge secrets.
 */
export function mobileBackendEnv(existing: string, secrets: MobileSecrets): string {
  let text = existing;
  const cors = envValue(text, "CORS_ORIGIN");
  if (cors === null) text += `${text && !text.endsWith("\n") ? "\n" : ""}CORS_ORIGIN=${MOBILE_ORIGIN}\n`;
  else if (!cors.split(",").map((o) => o.trim()).includes(MOBILE_ORIGIN)) {
    text = text.replace(/^CORS_ORIGIN=.*$/m, `CORS_ORIGIN=${cors ? `${cors},` : ""}${MOBILE_ORIGIN}`);
  }
  for (const [name, value] of [
    ["MOBILE_BRIDGE_SECRET", secrets.mobileBridge],
    ["CHAT_BRIDGE_SECRET", secrets.chatBridge],
  ] as const) {
    const held = envValue(text, name);
    // The backend's template writes `MOBILE_BRIDGE_SECRET=` empty: empty is unset, filled in place.
    if (held === "") text = text.replace(new RegExp(`^${name}=.*$`, "m"), `${name}=${value}`);
    else if (held === null) text += `${text.endsWith("\n") ? "" : "\n"}${name}=${value}\n`;
  }
  return text;
}

/** The compose overlay. Service names (backend, report) are the generated compose file's own. */
export function renderMobileCompose(options: MobileOptions, projectName: string): string {
  const code = mobileAgentCode(projectName);
  const build = (target: "api" | "web") => [
    "    build:",
    "      # MobileAI's own recipe, at the pinned commit; this project only supplies its agent.",
    `      context: ${MOBILE_REPO}#\${MOBILE_REF:-${MOBILE_REF}}`,
    "      dockerfile: deploy/Dockerfile",
    `      target: ${target}`,
    "      additional_contexts:",
    "        agent: ./mobile/agent",
    "      args:",
    `        AGENT_CODE: ${code}`,
    "      # The repository is private: BuildKit fetches it with this secret, which never reaches a layer.",
    "      secrets:",
    "        - GIT_AUTH_TOKEN",
  ];
  return [
    `# The phone app for ${displayName(projectName)} (appwithai --with-mobile).`,
    "#",
    "#   docker compose up --build        (.env's COMPOSE_FILE adds this file)",
    "#",
    `# Then open http://localhost:\${MOBILE_PORT:-${MOBILE_PORT}} on a phone, or add it to the home screen,`,
    "# and sign in with your application e-mail and password. Set MOBILE_GIT_TOKEN in .env first.",
    "",
    "services:",
    "  mobile-api:",
    ...build("api"),
    "    restart: unless-stopped",
    "    environment:",
    "      NODE_ENV: production",
    '      PORT: "8787"',
    "      AUTH_MODE: appwithai",
    `      APPWITHAI_APP_URL: http://backend:${options.backendPort}`,
    "      APPWITHAI_REPORT_URL: ${MOBILE_REPORT_URL:-http://report:3000}",
    `      APPWITHAI_PUBLIC_ORIGIN: \${PUBLIC_APP_ORIGIN:-http://localhost:${options.frontendPort}}`,
    '      APPWITHAI_TENANT_ID: "${APPWITHAI_TENANT_ID:?APPWITHAI_TENANT_ID is required (the generator writes one into .env)}"',
    '      MOBILE_BRIDGE_SECRET: "${MOBILE_BRIDGE_SECRET:?MOBILE_BRIDGE_SECRET is required (the generator writes one into .env)}"',
    '      CHAT_BRIDGE_SECRET: "${CHAT_BRIDGE_SECRET:?CHAT_BRIDGE_SECRET is required (the generator writes one into .env)}"',
    `      CORS_ALLOWED_ORIGINS: \${MOBILE_ORIGIN:-${MOBILE_ORIGIN}}`,
    "    expose:",
    '      - "8787"',
    "    depends_on:",
    "      backend:",
    "        condition: service_healthy",
    "",
    "  mobile:",
    ...build("web"),
    "    restart: unless-stopped",
    "    ports:",
    `      - "\${MOBILE_PORT:-${MOBILE_PORT}}:8080"`,
    "    environment:",
    `      APP_BACKEND_URL: http://backend:${options.backendPort}`,
    "      MOBILE_API_URL: http://mobile-api:8787",
    "      AUTH_MODE: appwithai",
    "      APPWITHAI_TENANT_ID: ${APPWITHAI_TENANT_ID}",
    `      APP_NAME: ${q(displayName(projectName))}`,
    `      ENABLED_AGENTS: ${code}`,
    `      DEFAULT_AGENT: ${code}`,
    "    depends_on:",
    "      - mobile-api",
    "",
    "  # The application checks the phone server's delegated sign-in with MOBILE_BRIDGE_SECRET and",
    "  # trusts the phone's origin for its own sign-in; the reporting platform checks CHAT_BRIDGE_SECRET.",
    "  backend:",
    "    environment:",
    "      MOBILE_BRIDGE_SECRET: ${MOBILE_BRIDGE_SECRET:-}",
    "      CHAT_BRIDGE_SECRET: ${CHAT_BRIDGE_SECRET:-}",
    `      CORS_ORIGIN: \${MOBILE_BACKEND_CORS_ORIGIN:-${backendOrigins(options).join(",")}}`,
    "",
    "  report:",
    "    environment:",
    "      CHAT_BRIDGE_SECRET: ${CHAT_BRIDGE_SECRET:-}",
    "",
    "secrets:",
    "  GIT_AUTH_TOKEN:",
    "    environment: MOBILE_GIT_TOKEN",
    "",
  ].join("\n");
}

/** `LAP_AGENT_CONFIG` for building the Android shell against this deployment. Endpoints only. */
export function renderAndroidConfig(projectName: string, tenantId: string): string {
  const code = mobileAgentCode(projectName);
  return `${JSON.stringify(
    {
      AGENT_API_URL: "https://mobile.example.com",
      AUTH_MODE: "appwithai",
      APPWITHAI_TENANT_ID: tenantId,
      APP_NAME: displayName(projectName),
      ENABLED_AGENTS: code,
      DEFAULT_AGENT: code,
      LLM_RUNTIME: "heuristic",
      EMBEDDING_MODEL: "hashing-384-v1",
      EMBEDDING_DIM: "384",
      LOG_LEVEL: "warn",
    },
    null,
    2
  )}\n`;
}

export function renderMobileReadme(options: MobileOptions, projectName: string): string {
  const name = displayName(projectName);
  return `# ${name} on a phone

This application came with a phone app (\`appwithai generate --with-mobile\`). It is MobileAI's
device app with an agent made from this model (\`agent/\`): ask it about your records and reports in
plain words, and it answers with cards drawn from the application's own Application Dictionary.

**It sees what you see.** You sign in on the phone with your ${name} e-mail and password. The phone's
server reads the application${options.chat ? "" : " and its reporting platform"} *as you*, so every
record, field and report it shows is one the application's access controls already let you see. It
lists the buttons you may press on a record but never presses one: changes are made in the application.

## Run it locally

With the application running on :${options.backendPort} (and Node 20+ and pnpm installed):

\`\`\`bash
bun mobile/run-mobile.ts
\`\`\`

It fetches MobileAI at \`MOBILE_REF\` into \`mobile/.checkout\` (git-ignored), adds this agent, builds
it, and serves the phone app on ${MOBILE_ORIGIN}. Restart the backend once after generating so it
reads the secrets the generator wrote into \`backend/.env\`.

## Run it with Docker

\`\`\`bash
docker compose up --build
\`\`\`

\`.env\`'s \`COMPOSE_FILE\` already adds \`mobile/docker-compose.mobile.yml\`: the \`mobile\` service
on port \`MOBILE_PORT\` (${MOBILE_PORT}) and its server, \`mobile-api\`.

## The token

MobileAI is a private repository. Put a read-only GitHub token (fine-grained, *Contents: read* on
businessappwithai/MobileAI) in \`.env\` as \`MOBILE_GIT_TOKEN\`. It is used only to fetch the code — as a
BuildKit secret under compose, as a request header by the launcher — and is never written into an
image, a layer or \`mobile/.checkout/.git/config\`.

## Android

\`android/agent-config.json\` is the shell's \`LAP_AGENT_CONFIG\`. Replace \`AGENT_API_URL\` with the
address the phone app is served on, then build the APK from a MobileAI checkout where the Android SDK
is installed (\`apps/android/README.md\`). The APK has not been built or tried on a device from here.

## What is in .env

| Name | What it is |
|---|---|
| \`MOBILE_REF\` | The MobileAI commit to build. Move it deliberately |
| \`MOBILE_GIT_TOKEN\` | Read-only token for the private repository (empty until you set it) |
| \`MOBILE_BRIDGE_SECRET\` | Signs the phone server's delegated requests to the application; the backend holds the same |
| \`CHAT_BRIDGE_SECRET\` | The same for the reporting platform (and the chat assistant, when it is on) |
| \`APPWITHAI_TENANT_ID\` | This deployment's tenant on the phone server |
| \`MOBILE_BACKEND_CORS_ORIGIN\` | The origins the application trusts for a sign-in, the phone's included |
`;
}

async function exists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

/** Write `mobile/`, and the `.env`, `backend/.env` and `.gitignore` entries that turn it on. */
export async function writeMobile(
  outputDir: string,
  model: ParsedModel,
  options: MobileOptions
): Promise<{ files: number }> {
  const root = path.join(outputDir, "mobile");
  const agentDir = path.join(root, "agent");
  await fs.rm(agentDir, { recursive: true, force: true });

  const envPath = path.join(outputDir, ".env");
  const current = (await exists(envPath)) ? await fs.readFile(envPath, "utf8") : "";
  const backendEnv = path.join(outputDir, "backend", ".env");
  const backendText = (await exists(backendEnv)) ? await fs.readFile(backendEnv, "utf8") : null;
  // One value on both sides: the project's .env first, else what the backend already holds.
  const either = (name: string) => envValue(current, name) || (backendText === null ? "" : envValue(backendText, name) ?? "");
  const secrets: MobileSecrets = {
    mobileBridge: either("MOBILE_BRIDGE_SECRET") || newSecret(),
    chatBridge: either("CHAT_BRIDGE_SECRET") || newSecret(),
    tenantId: envValue(current, "APPWITHAI_TENANT_ID") || globalThis.crypto.randomUUID(),
  };
  const next = mobileEnv(current, options, secrets);
  if (next !== current) await fs.writeFile(envPath, next);

  if (backendText !== null) {
    const updated = mobileBackendEnv(backendText, secrets);
    if (updated !== backendText) await fs.writeFile(backendEnv, updated);
  }

  const files: Record<string, string> = {};
  for (const [file, content] of Object.entries(renderMobileAgent(model, options.projectName))) {
    files[`agent/${file}`] = content;
  }
  files["docker-compose.mobile.yml"] = renderMobileCompose(options, options.projectName);
  files["run-mobile.ts"] = RUN_MOBILE_SOURCE;
  files["android/agent-config.json"] = renderAndroidConfig(options.projectName, secrets.tenantId);
  files["README.md"] = renderMobileReadme(options, options.projectName);
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(root, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content);
  }

  const gitignore = path.join(outputDir, ".gitignore");
  const ignored = (await exists(gitignore)) ? await fs.readFile(gitignore, "utf8") : "";
  if (!/^mobile\/\.checkout\/?$/m.test(ignored)) {
    await fs.writeFile(
      gitignore,
      `${ignored}${ignored && !ignored.endsWith("\n") ? "\n" : ""}\n# The MobileAI checkout run-mobile.ts builds (--with-mobile).\nmobile/.checkout/\n`
    );
  }
  return { files: Object.keys(files).length };
}
