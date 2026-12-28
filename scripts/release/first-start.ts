#!/usr/bin/env bun
/**
 * Makes this copy's own secrets, in `.env` and `backend/.env`: one value per name, the same in both.
 * A value that is already there is never changed, so running it again does nothing.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const FILES = [".env", "backend/.env"];
/** Compose reads these from `.env`; without them it would fall back to published placeholders. */
const NEEDED = [
  "BETTER_AUTH_SECRET",
  "JWT_SECRET",
  "SESSION_SECRET",
  "MCP_STATE_SECRET",
  "REPORT_AUTH_SECRET",
  "REPORT_ENCRYPTION_KEY",
  ...(existsSync("assistant") || existsSync("mobile") ? ["CHAT_BRIDGE_SECRET"] : []),
  ...(existsSync("mobile") ? ["MOBILE_BRIDGE_SECRET"] : []),
];

const read = (file: string): string[] =>
  existsSync(file) ? readFileSync(file, "utf8").replace(/\n+$/, "").split("\n") : [];
const files = new Map(FILES.map((file) => [file, read(file)]));
const valueOf = (name: string): string | undefined => {
  for (const lines of files.values()) {
    const line = lines.find((each) => each.startsWith(`${name}=`) && each.length > name.length + 1);
    if (line) return line.slice(name.length + 1);
  }
  return undefined;
};

let made = 0;
const values = new Map<string, string>();
for (const name of NEEDED) {
  let value = valueOf(name);
  if (!value) {
    value = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
    made += 1;
  }
  values.set(name, value);
}
for (const [file, lines] of files) {
  for (const [name, value] of values) {
    const at = lines.findIndex((line) => line.startsWith(`${name}=`));
    if (at >= 0) lines[at] = `${name}=${value}`;
    else if (file === ".env") lines.push(`${name}=${value}`);
  }
  writeFileSync(file, `${lines.join("\n")}\n`);
}
console.log(
  made
    ? `Made ${made} secrets. Now run: docker compose up --build -d`
    : "Nothing to do: the secrets are already made."
);
