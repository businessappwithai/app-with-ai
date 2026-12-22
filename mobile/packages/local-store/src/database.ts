import { PGlite } from "@electric-sql/pglite";
import { live } from "@electric-sql/pglite/live";
import { vector } from "@electric-sql/pglite/vector";
import { AppError } from "@lap/agent-domain";
import { MOBILE_MIGRATIONS, type MobileMigration } from "./migrations.generated.js";

/**
 * The concrete on-device database handle. I-1: this type never escapes `local-store` — the rest
 * of the platform sees `LocalAgentStore` only.
 *
 * Verified against the PINNED PGlite version in Appendix E; extension entry points differ
 * across releases, so the imports above are part of the pin, not incidental.
 */
// Derived from PGlite's own return type so the live namespace stays in sync with the pinned
// version instead of being hand-copied here.
type WithLive = Awaited<ReturnType<typeof PGlite.create<{ extensions: { live: typeof live } }>>>;

export type LocalDatabase = PGlite & { live: WithLive["live"] };

export interface LocalDatabaseOptions {
  /** Override the migration set (integration tests pin a subset). */
  migrations?: readonly MobileMigration[];
  /** Relaxed durability for throwaway databases. */
  relaxedDurability?: boolean;
}

/**
 * `:memory:` is the conventional spelling in tests; PGlite spells it `memory://`.
 *
 * Passing `undefined` as the dataDir argument is NOT equivalent: on the pinned PGlite version
 * `PGlite.create(undefined, opts)` silently skips extension loading and `CREATE EXTENSION vector`
 * then fails with `extension "vector" is not available`. Always pass a string. (ADR-0005)
 */
function normalizeDataDir(dataDir: string): string {
  if (dataDir === ":memory:" || dataDir === "") return "memory://";
  return dataDir;
}

/** Create + migrate the on-device database (§III.9, Part II §26). */
export async function createLocalDatabase(
  dataDir: string,
  options: LocalDatabaseOptions = {},
): Promise<LocalDatabase> {
  const dir = normalizeDataDir(dataDir);
  const db = (await PGlite.create(dir, {
    extensions: { live, vector },
    ...(options.relaxedDurability === true ? { relaxedDurability: true } : {}),
  })) as LocalDatabase;

  await db.exec(`CREATE EXTENSION IF NOT EXISTS vector;`);
  await runMobileMigrations(db, options.migrations ?? MOBILE_MIGRATIONS);
  return db;
}

/**
 * Applies the numbered mobile migration bundle inside a transaction, recording each in
 * `_migrations` so re-opening an existing device database is a no-op (Playbook P-4).
 */
export async function runMobileMigrations(
  db: Pick<PGlite, "exec" | "query">,
  migrations: readonly MobileMigration[] = MOBILE_MIGRATIONS,
): Promise<string[]> {
  await db.exec(
    `CREATE TABLE IF NOT EXISTS _migrations (
       name text PRIMARY KEY,
       applied_at timestamptz NOT NULL DEFAULT now()
     );`,
  );
  const applied: string[] = [];
  for (const m of migrations) {
    const done = await db.query<{ one: number }>("SELECT 1 AS one FROM _migrations WHERE name = $1", [
      m.name,
    ]);
    if (done.rows.length > 0) continue;
    await db.exec("BEGIN");
    try {
      await db.exec(m.sql);
      await db.query("INSERT INTO _migrations(name) VALUES ($1)", [m.name]);
      await db.exec("COMMIT");
      applied.push(m.name);
    } catch (e) {
      await db.exec("ROLLBACK");
      throw AppError.of("internal", `mobile migration failed: ${m.name}`, { cause: e });
    }
  }
  return applied;
}

export { MOBILE_MIGRATIONS };
export type { MobileMigration };
