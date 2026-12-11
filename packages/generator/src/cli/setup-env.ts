/**
 * What `appwithai generate --database-url … --run` needs to set an application's
 * database up from the application's own settings rather than from whatever the
 * generator's process happens to carry. Kept apart from the CLI so it can be
 * tested: importing the CLI runs it.
 */

import { promises as fs } from "node:fs";

/**
 * Read a `.env` file's KEY=value lines. Quotes around a value are removed; a
 * missing file is no settings. Enough for the files this generator writes.
 */
export async function readEnvFile(file: string): Promise<Record<string, string>> {
  let text: string;
  try {
    text = await fs.readFile(file, "utf8");
  } catch {
    return {};
  }
  const out: Record<string, string> = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m || !m[1]) continue;
    let value = (m[2] ?? "").trim();
    const quoted = /^(["'])(.*)\1$/.exec(value);
    if (quoted) value = quoted[2] ?? "";
    else value = value.replace(/\s+#.*$/, "");
    out[m[1]] = value;
  }
  return out;
}

/**
 * What `createdb` needs to create the database a PostgreSQL URL names: the
 * database's name, the server and account as flags, and the password in
 * PGPASSWORD (never on the command line). With no usable URL, the given name
 * on the local server, as before.
 */
export function createDbTarget(
  databaseUrl: string | undefined,
  fallbackName: string
): { name: string; args: string[]; env: Record<string, string> } {
  let url: URL;
  try {
    if (!databaseUrl || !/^postgres(ql)?:\/\//i.test(databaseUrl)) throw new Error("no url");
    url = new URL(databaseUrl);
  } catch {
    return { name: fallbackName, args: [], env: {} };
  }
  const name = decodeURIComponent(url.pathname.replace(/^\//, "")) || fallbackName;
  const args: string[] = [];
  if (url.hostname) args.push("--host", url.hostname);
  if (url.port) args.push("--port", url.port);
  if (url.username) args.push("--username", decodeURIComponent(url.username));
  const env: Record<string, string> = {};
  if (url.password) env.PGPASSWORD = decodeURIComponent(url.password);
  return { name, args, env };
}
