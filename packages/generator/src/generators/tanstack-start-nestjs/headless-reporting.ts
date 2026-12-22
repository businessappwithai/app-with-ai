/**
 * `--with-headless`, as it reaches the bundled Enterprise Reporting platform.
 *
 * The platform's MCP 2026-07-28 server (`POST /api/mcp`, `reporting/docs/architecture/agent-interface.md`
 * §6) arrives with the platform's own source, which `vendor-reporting.ts` copies into every project.
 * What the generator adds under `headless` is configuration only:
 *
 *   - `REPORTING_MCP_ENABLED=1` and `MCP_STATE_SECRET` on the compose `report` service
 *     (`# <headless>` markers in `docker-compose.yml.hbs`, resolved by the full-stack generator)
 *   - the secret itself, written into the project's `.env` once and never replaced, so a second
 *     generation over the same directory leaves every issued `requestState` verifiable
 *
 * The pipeline imports nothing from `node:` beyond `fs/promises` and `path`, and Web Crypto, because
 * the browser bundle reaches it.
 */

import * as fs from "node:fs/promises";
import * as path from "node:path";
import { newSecret } from "./vendor-assistant";

/** What the platform refuses to start the MCP server without (`MIN_SECRET_LENGTH` there). */
export const MCP_STATE_SECRET_MIN_LENGTH = 32;

/** The value of `name` in an env file's text; null when absent. An empty value is "". */
function envValue(text: string, name: string): string | null {
  const match = new RegExp(`^${name}=(.*)$`, "m").exec(text);
  return match ? (match[1] ?? "").trim() : null;
}

/**
 * The root `.env` with `MCP_STATE_SECRET` set. A value already there is kept when it is long enough
 * to be accepted; an absent or short one is replaced in place (a short one would leave the MCP
 * server answering 503, which reads like a broken platform rather than a bad setting).
 */
export function headlessEnv(existing: string, secret: string = newSecret()): string {
  const held = envValue(existing, "MCP_STATE_SECRET");
  if (held !== null && held.length >= MCP_STATE_SECRET_MIN_LENGTH) return existing;
  if (held !== null) {
    return existing.replace(/^MCP_STATE_SECRET=.*$/m, `MCP_STATE_SECRET=${secret}`);
  }
  const lead = existing && !existing.endsWith("\n") ? "\n" : "";
  const header = existing.includes("--with-headless")
    ? ""
    : "# Written by the generator for the application's and the reporting platform's MCP servers (--with-headless).\n" +
      "# Signs the requestState of a multi-round-trip call; keep it stable, and never commit this file.\n";
  return `${existing}${lead}${header}MCP_STATE_SECRET=${secret}\n`;
}

async function readIfPresent(file: string): Promise<string> {
  try {
    return await fs.readFile(file, "utf8");
  } catch {
    return "";
  }
}

/**
 * Write the secret into `<project>/.env`, and the same value into `backend/.env` for the
 * application's own MCP server (`POST /api/mcp`), which a local `./start.sh` reads from there and
 * which answers 503 in production without one. Each server verifies only the states it signed, so
 * the two need not agree; one value is simply one less thing to keep. A long-enough value already
 * in either file is never replaced. Returns whether a file changed.
 */
export async function writeHeadlessReporting(outputDir: string): Promise<{ changed: boolean }> {
  const envPath = path.join(outputDir, ".env");
  const current = await readIfPresent(envPath);
  const next = headlessEnv(current);
  let changed = false;
  if (next !== current) {
    await fs.writeFile(envPath, next);
    changed = true;
  }

  const backendPath = path.join(outputDir, "backend", ".env");
  const backend = await readIfPresent(backendPath);
  const secret = envValue(next, "MCP_STATE_SECRET");
  if (backend && secret) {
    const nextBackend = headlessEnv(backend, secret);
    if (nextBackend !== backend) {
      await fs.writeFile(backendPath, nextBackend);
      changed = true;
    }
  }
  return { changed };
}

/**
 * `# <headless>` … `# </headless>` blocks (any indentation) are kept with the markers stripped when
 * the project is generated with `headless`, and removed otherwise.
 */
export function selectHeadless(content: string, headless: boolean): string {
  return headless
    ? content.replace(/^[ \t]*# <\/?headless>\n/gm, "")
    : content.replace(/^[ \t]*# <headless>\n[\s\S]*?^[ \t]*# <\/headless>\n/gm, "");
}
