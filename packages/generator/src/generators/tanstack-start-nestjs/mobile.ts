/**
 * The phone app that comes with every generated application.
 *
 * The app is this repository's `mobile/`, copied into the project as `mobile/platform/`
 * (`vendor-mobile.ts`), or fetched from here at `MOBILE_REF` where there was nothing to copy. What
 * this file writes is what is particular to *this* application:
 *
 *  - `mobile/agent/`  — the agent the phone talks to, derived from the model: its name, its
 *    suggestions, the application's tools, and knowledge pages from the same derivations as the
 *    assistant's skills (`renderSkills`), so "how do I…" questions are answered from the
 *    Application Dictionary, the lifecycle buttons and `%%rbac`. Configuration only: the phone
 *    app's loader refuses anything shaped like a credential (its invariant I-12).
 *  - `mobile/docker-compose.mobile.yml` — the overlay that builds the phone app's own recipe
 *    (`deploy/Dockerfile`) with that agent, and serves it on one origin beside the application, so a
 *    person signs in with the application's own e-mail and password.
 *  - `mobile/run-mobile.ts` — the same, locally, without Docker; `./start.sh` runs it.
 *  - `mobile/android/agent-config.json` and `mobile/README.md`.
 *  - `.env` and `backend/.env` entries: the two bridge secrets the application and the reporting
 *    platform check, the tenant id, the mobile origin the application must trust. Never replaces a
 *    value already there.
 *
 * Access is the application's, unchanged: the phone's server reads and writes the application *as
 * the signed-in person* (mobile/ADR 0014, 0015, 0017, 0018), so the Application Dictionary decides
 * what a record looks like and the access controls decide what is there and what may be done to it.
 *
 * Left out with `--no-mobile`, and from the WebAssembly applications: a browser tab has no server
 * for a phone to reach.
 *
 * Only `node:fs/promises`, `node:path` and Web Crypto — never `node:crypto`: the full-stack browser
 * bundle reaches the pipeline.
 */

import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { ParsedModel } from "../../pipeline/generate-application";
import { renderSkills } from "../../manual/skills";
import { buildReportingPack } from "../../reporting/pack";
import { newSecret } from "./vendor-assistant";
import { RUN_MOBILE_SOURCE } from "./mobile-launcher";
import { MOBILE_REPOSITORY, writeMobilePlatform } from "./vendor-mobile";

/** The branch, tag or commit a project with no copy fetches the phone app at. */
export const MOBILE_REF = "main";

/** Where the phone app is served, locally and by default under compose. */
export const MOBILE_PORT = 4090;
export const MOBILE_ORIGIN = `http://localhost:${MOBILE_PORT}`;

export const MOBILE_OVERLAY = "mobile/docker-compose.mobile.yml";

/**
 * The tools a generated agent may name — `APPWITHAI_TOOL_IDS` in `mobile/packages/tools`. Held to
 * that list by the package `mobile/tests/fixtures/appwithai-generated-agent`, which a test here
 * compares with what this writes and a test there loads.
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

/** The agent's code: lower-case letters, digits and `-`, as the phone app's Dockerfile requires. */
export function mobileAgentCode(projectName: string): string {
  const slug = projectName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug === "" ? "application" : slug.slice(0, 48).replace(/-+$/, "");
}

/** "hospital-management-system" → "Hospital Management System". */
function displayName(projectName: string): string {
  const words = projectName.replace(/[_-]+/g, " ").trim();
  return words === "" ? "Application" : words.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/**
 * "FeeInvoice" / "fee_invoice" → "fee invoice"; "AMLScreening" → "AML screening". An acronym inside
 * a mixed-case name stays one, as the application's own label has it: run together it was offered
 * as "Show me amlscreenings", which names no record type.
 */
function phrase(name: string): string {
  const mixed = /[a-z]/.test(name);
  return name
    .replace(/_/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2")
    .trim()
    .split(/\s+/)
    .map((word) => (mixed && /^[A-Z0-9]{2,}$/.test(word) ? word : word.toLowerCase()))
    .join(" ");
}

/** "FeeInvoice" → "Fee Invoice", as the application's own list names it. */
const title = (name: string): string => phrase(name).replace(/\b[a-z]/g, (c) => c.toUpperCase());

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
 * bytes, which is what lets the phone app hold a generated package as a fixture.
 */
export function renderMobileAgent(model: ParsedModel, projectName: string): Record<string, string> {
  const code = mobileAgentCode(projectName);
  const name = displayName(projectName);
  const reporting = hasReports(model, projectName);
  const tools = [...APPLICATION_TOOLS, ...(reporting ? REPORTING_TOOLS : [])];
  // appwithai:write: the person saves a form or presses a record's button (mobile/ADR 0017, 0018)
  // — through the application, as them, judged by its own rules. No tool writes, and the model
  // never does.
  const grants = ["appwithai:read", "appwithai:write", ...(reporting ? ["reporting:read"] : [])];

  // What a person on a phone asks about: transactional records — the ones with a lifecycle (work
  // waits on them), holding the most references (an admission names a patient, a doctor, a bed;
  // master data such as users and departments names few). Line items live inside their parent.
  const withMachine = new Set(
    model.workflows.filter((w) => w.states.length > 0).map((w) => w.entity)
  );
  const references = (e: (typeof model.entities)[number]) =>
    e.attributes.filter((a) => a.isForeignKey || /_id$/.test(a.name)).length;
  const ranked = model.entities
    .filter((e) => !e.parentEntity && e.attributes.length > 0)
    .map((e, order) => ({ e, order, machine: withMachine.has(e.name), refs: references(e) }))
    .sort((a, b) => Number(b.machine) - Number(a.machine) || b.refs - a.refs || a.order - b.order)
    .map((r) => r.e);
  // The phone offers the first few of these the signed-in person can read: which record types those
  // are is the application's answer at sign-in, never this file's. All of them are ranked: with the
  // first twelve only, an administrator who put six others on the phone was offered none.
  const suggestedRecords = ranked.map((e) => ({
    name: title(e.name),
    plural: plural(phrase(e.name)),
    moves: withMachine.has(e.name),
  }));
  const suggestions = [
    "What records can I see?",
    ...(reporting ? ["Which reports can I see?"] : []),
  ];

  const files: Record<string, string> = {};
  files["package.json"] =
    `${JSON.stringify({ name: `@lap-agents/${code}`, version: "1.0.0", private: true, type: "module" })}\n`;

  files["agent.yaml"] = [
    `# Generated by appwithai from the ${name} model. Configuration only: no secret goes here`,
    "# (mobile/CLAUDE.md, I-12). The application's address and the bridge secrets are the server's",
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
    ...(suggestedRecords.length === 0
      ? []
      : [
          "  # Record types worth asking about first; the phone offers those this person may read.",
          "  suggested_records:",
          ...suggestedRecords.map(
            (r) => `    - { name: ${q(r.name)}, plural: ${q(r.plural)}, moves: ${r.moves} }`
          ),
        ]),
    "",
    "model:",
    '  name: "qwen3-0.6b"',
    "  temperature: 0.2",
    "  max_output_tokens: 256",
    "",
    "rag:",
    '  profile: "business_application"',
    '  version: "1"',
    "  retrieve_k: 40",
    "  select_k: 4",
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
    "# Every tool here only reads. A record changes when the person saves a form or presses a button",
    "# themselves (mobile/ADR 0017, 0018); the agent can do neither. Configuration only (I-12).",
    'version: "1"',
    "require_sources_for_business_facts: true",
    "min_confidence: 0.4",
    "min_evidence_score: 0.35",
    "business_fact_intents:",
    ...[
      "record_types",
      "record_describe",
      "record_search",
      "record_open",
      ...(reporting ? ["report_lookup", "report_open"] : []),
    ].map((i) => `  - ${q(i)}`),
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
      (reporting ? ", the rows of a report" : "") +
      ". These come only from the live tools.",
    "- **How things work** — what a record type holds, which buttons move a record and who may press",
    "  them. These come from the retrieved guide, quoted with its section.",
    "",
    "Name record types and fields exactly as the application shows them. You never change anything:",
    "the person adds a record, edits it or presses its buttons on the record's card, and confirms.",
    "",
    "Style: brief. Give the record's identifier back so the person knows which record you mean.",
    "",
  ].join("\n");

  // Knowledge: the assistant's skills, from the same derivations as the manual, written for a person:
  // the phone quotes them. The front matter is for the assistant's loader, not for retrieval.
  const skills = renderSkills(model, { name: projectName, reader: "person" });
  const documents: string[] = [];
  for (const [file, content] of Object.entries(skills).sort(([a], [b]) => a.localeCompare(b))) {
    const body = content.replace(/^---\n[\s\S]*?\n---\n+/, "");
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

const ENV_HEADER = "# Written by the generator for the phone app (mobile/).";

export interface MobileSecrets {
  mobileBridge: string;
  chatBridge: string;
  tenantId: string;
}

/**
 * The root `.env` lines the phone app needs, skipping any name already set. The compose overlay is
 * appended to an existing `COMPOSE_FILE` (chat's) rather than replacing it.
 */
export function mobileEnv(
  existing: string,
  options: MobileOptions,
  secrets: MobileSecrets
): string {
  let text = existing;
  const lines: string[] = [];
  const compose = envValue(text, "COMPOSE_FILE");
  if (compose === null) lines.push(`COMPOSE_FILE=docker-compose.yml:${MOBILE_OVERLAY}`);
  else if (!compose.split(":").includes(MOBILE_OVERLAY)) {
    text = text.replace(/^COMPOSE_FILE=.*$/m, `COMPOSE_FILE=${compose}:${MOBILE_OVERLAY}`);
  }
  if (envValue(text, "COMPOSE_PATH_SEPARATOR") === null) lines.push("COMPOSE_PATH_SEPARATOR=:");
  const add = (name: string, value: string, comment?: string) => {
    if (envValue(text, name) !== null) return;
    if (comment) lines.push(`# ${comment}`);
    lines.push(`${name}=${value}`);
  };
  add(
    "MOBILE_BRIDGE_SECRET",
    secrets.mobileBridge,
    "Signs the phone server's requests to the application (delegated sign-in)."
  );
  add("CHAT_BRIDGE_SECRET", secrets.chatBridge);
  add("APPWITHAI_TENANT_ID", secrets.tenantId, "This deployment's tenant on the phone server.");
  add("MOBILE_PORT", String(MOBILE_PORT));
  add(
    "MOBILE_PUBLIC_ORIGIN",
    "",
    "The https:// address real phones open the app at. Empty: only this machine (see mobile/README.md)."
  );
  add("MOBILE_BACKEND_CORS_ORIGIN", backendOrigins(options).join(","));
  add("MOBILE_REPORT_URL", options.chat ? "http://report:3000/report" : "http://report:3000");
  if (lines.length === 0) return text;
  const header = text.includes(ENV_HEADER) ? "" : `${ENV_HEADER} .env is not committed.\n`;
  return `${text}${text && !text.endsWith("\n") ? "\n" : ""}${header}${lines.join("\n")}\n`;
}

/**
 * The backend's own `.env`, for running without Docker: it must trust the phone's origin (Better
 * Auth refuses a sign-in from one it does not know) and hold both bridge secrets.
 */
export function mobileBackendEnv(existing: string, secrets: MobileSecrets): string {
  let text = existing;
  const cors = envValue(text, "CORS_ORIGIN");
  if (cors === null)
    text += `${text && !text.endsWith("\n") ? "\n" : ""}CORS_ORIGIN=${MOBILE_ORIGIN}\n`;
  else if (
    !cors
      .split(",")
      .map((o) => o.trim())
      .includes(MOBILE_ORIGIN)
  ) {
    text = text.replace(
      /^CORS_ORIGIN=.*$/m,
      `CORS_ORIGIN=${cors ? `${cors},` : ""}${MOBILE_ORIGIN}`
    );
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

/** Compose's own interpolation: the public address, when there is one, as one more trusted origin. */
const PUBLIC_ORIGIN = "${MOBILE_PUBLIC_ORIGIN:+,${MOBILE_PUBLIC_ORIGIN}}";

/** The compose overlay. Service names (backend, report) are the generated compose file's own. */
export function renderMobileCompose(
  options: MobileOptions,
  projectName: string,
  vendored: boolean
): string {
  const code = mobileAgentCode(projectName);
  const build = (target: "api" | "web") => [
    "    build:",
    "      # The phone app's own recipe; this project only supplies its agent.",
    `      context: ${vendored ? "./mobile/platform" : `${MOBILE_REPOSITORY}#\${MOBILE_REF:-${MOBILE_REF}}:mobile`}`,
    "      dockerfile: deploy/Dockerfile",
    `      target: ${target}`,
    "      additional_contexts:",
    "        agent: ./mobile/agent",
    "      args:",
    `        AGENT_CODE: ${code}`,
  ];
  return [
    `# The phone app for ${displayName(projectName)}.`,
    "#",
    "#   docker compose up --build        (.env's COMPOSE_FILE adds this file)",
    "#",
    `# Then open http://localhost:\${MOBILE_PORT:-${MOBILE_PORT}} on a phone, or add it to the home screen,`,
    "# and sign in with your application e-mail and password. A real phone needs an https:// address:",
    "# put it in .env as MOBILE_PUBLIC_ORIGIN.",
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
    `      CORS_ALLOWED_ORIGINS: \${MOBILE_ORIGIN:-${MOBILE_ORIGIN}}${PUBLIC_ORIGIN}`,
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
    `      CORS_ORIGIN: \${MOBILE_BACKEND_CORS_ORIGIN:-${backendOrigins(options).join(",")}}${PUBLIC_ORIGIN}`,
    "",
    "  report:",
    "    environment:",
    "      CHAT_BRIDGE_SECRET: ${CHAT_BRIDGE_SECRET:-}",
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

export function renderMobileReadme(
  options: MobileOptions,
  projectName: string,
  vendored: boolean
): string {
  const name = displayName(projectName);
  return `# ${name} on a phone

This application comes with a phone app. Ask it about your records and reports in plain words and it
answers with cards drawn from the application's own Application Dictionary; from a card you can edit
the record, add a new one, or press the buttons that move it on.

**It sees and does what you may, and nothing more.** You sign in with your ${name} e-mail and
password. The phone's server calls the application *as you*: its access controls, required fields,
rules, workflows and locks apply exactly as they do in the browser, and a refusal is shown in the
application's own words. Only you can change something, by saving a form or confirming a button; the
assistant that answers questions cannot. Records are not deleted from the phone.

## Run it locally

\`./start.sh\` starts it with the application, on ${MOBILE_ORIGIN}. The first start builds it,
which takes a minute or two; later ones reuse the build until something changes. Its build and its
server run on Bun 1.5.0, like the rest of the project.

- \`MOBILE=off ./start.sh\` starts the application alone.
- \`bun mobile/run-mobile.ts\` runs the phone app alone, beside an application already running.
- The log is \`.mobile.log\`.

## What it shows

Only what has been switched on for it, and of that only what the person's roles allow:

- **Records:** Admin → Windows, the *Mobile app* switch on each window.
- **Reports, charts and dashboards:** the *Mobile app* switch in each of the reporting platform's lists.

A model sets where a switch starts with \`mobile: true\` on its \`%%entity\`, \`%%report\` and
\`%%dashboard\` lines; without that it is off. What an administrator changes afterwards is kept.

Reports appear when the reporting platform is running. \`./start.sh\` and Docker both connect the two;
to use another one, set \`MOBILE_LOCAL_REPORT_URL\` in \`.env\` to its address and give it this project's
\`CHAT_BRIDGE_SECRET\`.

## Run it with Docker

\`\`\`bash
docker compose up --build
\`\`\`

\`.env\`'s \`COMPOSE_FILE\` already adds \`mobile/docker-compose.mobile.yml\`: the \`mobile\` service
on port \`MOBILE_PORT\` (${MOBILE_PORT}) and its server, \`mobile-api\`.

## On a real phone

Serve port ${MOBILE_PORT} over **https** (a reverse proxy or a tunnel), put that address in \`.env\` as
\`MOBILE_PUBLIC_ORIGIN\`, restart, and open it on the phone. Plain http on a network address does not
work: the app seals what it keeps on the phone with a key from the browser's cryptography, which
browsers offer only on https and on localhost.

## Android

\`android/agent-config.json\` is the Android shell's \`LAP_AGENT_CONFIG\`. Replace \`AGENT_API_URL\` with
the https address above, then build the shell where the Android SDK is installed
(${vendored ? "`platform/apps/android/README.md`" : "`mobile/apps/android/README.md` in the app-with-ai repository"}). The generator neither builds nor tests an APK.

## What is here

| Path | What it is |
|---|---|
| \`agent/\` | The agent made from this model: its name, suggestions, tools and knowledge pages |
${vendored ? "| `platform/` | The phone app's source, as the generator that wrote this project has it |\n" : ""}| \`run-mobile.ts\` | The local launcher |
| \`docker-compose.mobile.yml\` | The Docker services |

Generating the application again replaces ${vendored ? "`agent/` and `platform/`" : "`agent/`"}. It never replaces a value in \`.env\`:

| Name | What it is |
|---|---|
| \`MOBILE_BRIDGE_SECRET\` | Signs the phone server's requests to the application; the backend holds the same |
| \`CHAT_BRIDGE_SECRET\` | The same for the reporting platform${options.chat ? " and the chat assistant" : ""} |
| \`APPWITHAI_TENANT_ID\` | This deployment's tenant on the phone server |
| \`MOBILE_PORT\` | The port the phone app is served on |
| \`MOBILE_PUBLIC_ORIGIN\` | The https address real phones use |
| \`MOBILE_BACKEND_CORS_ORIGIN\` | The origins the application trusts for a sign-in under Docker |
${vendored ? "" : "| `MOBILE_REF` | Optional: the app-with-ai branch or commit to fetch the phone app at (`main`) |\n"}`;
}

async function exists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch {
    return false;
  }
}

/**
 * Write `mobile/`, and the `.env` and `backend/.env` entries that turn it on. `source` is the phone
 * app to copy in (`findMobileSource`), or null for a project that fetches it.
 */
export async function writeMobile(
  outputDir: string,
  model: ParsedModel,
  options: MobileOptions,
  source: string | null
): Promise<{ files: number }> {
  const root = path.join(outputDir, "mobile");
  await fs.rm(path.join(root, "agent"), { recursive: true, force: true });
  await fs.rm(path.join(root, "platform"), { recursive: true, force: true });
  const vendored = source !== null;
  const copied = source === null ? 0 : await writeMobilePlatform(outputDir, source);

  const envPath = path.join(outputDir, ".env");
  const current = (await exists(envPath)) ? await fs.readFile(envPath, "utf8") : "";
  const backendEnv = path.join(outputDir, "backend", ".env");
  const backendText = (await exists(backendEnv)) ? await fs.readFile(backendEnv, "utf8") : null;
  // One value on both sides: the project's .env first, else what the backend already holds.
  const either = (name: string) =>
    envValue(current, name) || (backendText === null ? "" : (envValue(backendText, name) ?? ""));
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
  files["docker-compose.mobile.yml"] = renderMobileCompose(options, options.projectName, vendored);
  files["run-mobile.ts"] = RUN_MOBILE_SOURCE;
  files["android/agent-config.json"] = renderAndroidConfig(options.projectName, secrets.tenantId);
  files["README.md"] = renderMobileReadme(options, options.projectName, vendored);
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(root, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content);
  }
  return { files: Object.keys(files).length + copied };
}
