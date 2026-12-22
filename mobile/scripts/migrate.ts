// scripts/migrate.ts — server migration runner + server/mobile parity guard (§III.6).
// `--check-only` runs the parity guard without touching a database, so CI can enforce
// Playbook P-3 step 2 even when Postgres is unavailable.
import type { Client } from "pg";
import { isMainModule } from "./is-main.js";
import { loadConfig } from "@lap/shared-kernel";
import { SYNCED_TABLES } from "../infrastructure/electric/shapes.js";
import {
  MOBILE_MIGRATIONS_DIR, SERVER_MIGRATIONS_DIR, checkParity, columnsIn, loadMigrations,
} from "./migrations.js";

async function apply(dir: string, client: Client): Promise<void> {
  const migrations = await loadMigrations(dir);
  await client.query(
    `CREATE TABLE IF NOT EXISTS _migrations (name text PRIMARY KEY, applied_at timestamptz DEFAULT now())`,
  );
  for (const m of migrations) {
    const done = await client.query("SELECT 1 FROM _migrations WHERE name=$1", [m.name]);
    if (done.rowCount) continue;
    await client.query("BEGIN");
    try {
      await client.query(m.sql);
      await client.query("INSERT INTO _migrations(name) VALUES($1)", [m.name]);
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    }
    console.log("applied", m.name);
  }
}

export async function assertParity(): Promise<void> {
  const server = columnsIn(await loadMigrations(SERVER_MIGRATIONS_DIR));
  const mobile = columnsIn(await loadMigrations(MOBILE_MIGRATIONS_DIR));
  const violations = checkParity(SYNCED_TABLES, server, mobile);
  if (violations.length > 0) {
    for (const v of violations) console.error(`sync parity violation [I-2]: ${v.table}: ${v.problem}`);
    throw new Error(`${violations.length} sync parity violations`);
  }
  console.log(`sync parity OK (${SYNCED_TABLES.length} synced tables)`);
}

async function main(): Promise<void> {
  const checkOnly = process.argv.includes("--check-only");
  await assertParity();
  if (checkOnly) return;

  loadConfig();
  // `pg` is CommonJS: import the default and destructure, and do it lazily so `--check-only`
  // never needs the driver installed.
  const { default: pg } = await import("pg");
  const client: Client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    await apply(SERVER_MIGRATIONS_DIR, client);
  } finally {
    await client.end();
  }
}

if (isMainModule(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
