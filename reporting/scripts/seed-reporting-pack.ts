#!/usr/bin/env bun
/**
 * Load a generated application into the reporting platform.
 *
 * Runs once, after both databases are up, and leaves the reporting platform
 * holding a working analytics workspace for whatever application was just
 * generated:
 *
 *   1. the generated application's database, registered as a data source with
 *      its connection details encrypted the way the platform expects
 *   2. that database's schema, introspected and cached — which is what the
 *      NL-query pipeline reads as context, and what the data-source screens
 *      list as entities
 *   3. every saved query, report, chart, dashboard and widget in the reporting
 *      pack derived from the model
 *
 * It is idempotent by name: run it twice and the second run updates in place.
 * That matters because it runs on every `docker compose up`, not only the first.
 *
 * ## Why it lives in this repository
 *
 * It was written in `app-and-report-with-ai-tanstack`, where docker-compose
 * stands this platform up beside a generated application, and it was *copied
 * into this tree at image build time* so that it could import through `@/`.
 * That is the right dependency and the wrong direction: the file needs this
 * project's real `getDb`, `encrypt` and `introspectAndCacheSchema` — a seeder
 * with its own encryption or its own schema-cache shape drifts from the reader,
 * and the failure looks like a data source that exists and cannot be opened —
 * and it writes eleven of this schema's tables, so it belongs beside them.
 *
 * It is checked in here now because there is a third caller. A generated
 * application's own `docker-compose.yml` brings this platform up alongside it
 * (`reporting/` in the generated project), and a copy of an 800-line seeder in
 * the code generator's templates would be the third implementation of the same
 * writes. Every caller runs *this* file:
 *
 *   docker run … enterprise-reporting bun scripts/seed-reporting-pack.ts
 *
 * with `REPORTING_PACK` naming the pack and `APP_DATABASE_URL` the application
 * database to register.
 *
 * ## What a pack is
 *
 * A JSON document derived from the model the application was generated from, by
 * `buildReportingPack` in `app-with-ai-tanstack`'s generator
 * (`packages/generator/src/reporting/pack.ts`). Nothing in it is invented:
 * every query comes from something the model declares, and every role mirrors
 * a `%%rbac` role's `read` rules. This file only writes it down.
 */

import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
/*
 * The same bcryptjs the platform's own sign-in uses.
 *
 * `src/lib/auth/better-auth.ts` keeps bcrypt rather than Better Auth's default
 * scrypt, because every password in an existing installation is a bcrypt hash.
 * A seeder that hashed with anything else would write accounts that cannot
 * sign in, and the failure would read as a wrong password.
 */
import bcrypt from "bcryptjs";
import { sql } from "kysely";
import { getDb, waitForDatabaseReady } from "@/lib/db/config";
import { introspectAndCacheSchema } from "@/lib/mastra/schema-store";
import { applyPackDictionary, type PackDictionaryTable } from "@/lib/metadata/dictionary-seed";
import { SyncService } from "@/lib/metadata/sync-service";
import { encrypt } from "@/lib/security/encryption";
import type { DataSource, DatabaseClientType } from "@/types/database";

// --- The pack, as reporting-pack.ts emits it ---------------------------------

interface SavedQuerySpec {
  key: string;
  name: string;
  description: string;
  sql: string;
}
interface ReportSpec {
  key: string;
  name: string;
  description: string;
  queryKey: string;
  columns: { field: string; label: string }[];
  pageSize: number;
  /** The model puts it in the phone app (`mobile: true`). */
  mobile?: boolean;
}
interface ChartSpec {
  key: string;
  name: string;
  description: string;
  queryKey: string;
  chartType: string;
  xField: string;
  yField: string;
  /** The model puts it in the phone app (`mobile: true`). */
  mobile?: boolean;
}
interface DashboardWidgetSpec {
  chartKey?: string;
  reportKey?: string;
  title: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
interface DashboardSpec {
  key: string;
  name: string;
  description: string;
  widgets: DashboardWidgetSpec[];
  /** The model puts it in the phone app (`mobile: true`). */
  mobile?: boolean;
}
interface AccessRoleSpec {
  name: string;
  declaredAs: string;
  description: string;
  isAdmin: boolean;
  email: string;
  /** `bus_` tables this role may read. Empty means every table. */
  tables: string[];
}

interface ReportingPack {
  application: { name: string; description: string; model: string; databaseName: string };
  dataSource: { name: string; description: string; clientType: string };
  queries: SavedQuerySpec[];
  reports: ReportSpec[];
  charts: ChartSpec[];
  dashboards: DashboardSpec[];
  /** Absent in a pack built before roles were derived; treated as none. */
  /** `reportPassword` is what every seeded reporting account signs in with. */
  access?: { roles: AccessRoleSpec[]; scoped: boolean; reportPassword?: string };
  /** What the model says about each table and column. Absent in a pack built before it. */
  dictionary?: { tables: PackDictionaryTable[] };
}

type Db = ReturnType<typeof getDb>;

const CLIENT_TYPES: readonly DatabaseClientType[] = ["pg", "mysql", "mssql", "sqlite3", "oracledb"];

/** The pack's data source driver, refused unless the platform can open it. */
function clientTypeOf(declared: string): DatabaseClientType {
  const match = CLIENT_TYPES.find((type) => type === declared);
  if (!match) {
    throw new Error(
      `The reporting pack names data source client "${declared}"; the platform opens ${CLIENT_TYPES.join(", ")}`
    );
  }
  return match;
}

const PACK_PATH = process.env.REPORTING_PACK ?? "/pack/reporting-pack.json";
const APP_DB_URL = process.env.APP_DATABASE_URL ?? "";
const now = () => new Date().toISOString().slice(0, 19).replace("T", " ");

function log(msg: string): void {
  console.log(`[seed] ${msg}`);
}

// --- Waiting -----------------------------------------------------------------

/**
 * Both databases, before anything else.
 *
 * `depends_on: service_healthy` covers the container, not the schema: the
 * reporting application bootstraps its own tables on first request, so a seeder
 * that starts the moment Postgres answers finds no `users` row to own anything
 * it writes. Hence a wait on the application's health endpoint as well.
 */
async function waitFor(label: string, check: () => Promise<boolean>, seconds = 180): Promise<void> {
  const deadline = Date.now() + seconds * 1000;
  let reported = false;
  while (Date.now() < deadline) {
    try {
      if (await check()) {
        if (reported) log(`${label}: ready`);
        return;
      }
    } catch {
      // Not up yet. Retrying is the whole point.
    }
    if (!reported) {
      log(`${label}: waiting…`);
      reported = true;
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error(`Timed out after ${seconds}s waiting for ${label}`);
}

async function pgReachable(url: string): Promise<boolean> {
  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 3000 });
  try {
    await pool.query("select 1");
    return true;
  } finally {
    await pool.end().catch(() => {});
  }
}

/**
 * The reporting database itself, before anything tries to connect to it.
 *
 * `DATABASE_URL` names a database that something else is expected to have
 * created — in a generated project, `reporting/pg-init/01-reporting-database.sh`,
 * which PostgreSQL runs from `/docker-entrypoint-initdb.d/`. That entrypoint
 * fires exactly once, on the first start of an *empty* data directory. A
 * volume that predates the reporting side therefore never gets one, and
 * nothing later puts it right:
 *
 *   report-1  | error: database "enterprise_config" does not exist
 *
 * from a service on `restart: unless-stopped`, forever, while this seeder
 * spent its three-minute wait on a database no wait could produce and then
 * exited 1. The compose file's own comment said to run `createdb` by hand.
 *
 * So create it. That is a smaller act than what this script already does one
 * line later — `getDb()` bootstraps every table in it and the administrator
 * who owns them — and it is the difference between a stale volume being a
 * hiccup and being a re-install.
 *
 * Two failures are deliberately not fatal. A concurrent creator (42P04) means
 * the database arrived, which is the outcome asked for; and a role without
 * CREATEDB gets one clear line rather than a stack, because the wait below
 * still succeeds if somebody else creates it.
 */
async function ensureReportingDatabase(url: string): Promise<void> {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    // Not a URL this can reason about — leave it to the reachability wait,
    // whose failure names DATABASE_URL.
    return;
  }

  const name = decodeURIComponent(target.pathname.replace(/^\//, ""));
  if (!name) return;

  // `postgres` is the maintenance database every server has, and CREATE
  // DATABASE cannot be issued from inside the database being created.
  const maintenance = new URL(url);
  maintenance.pathname = "/postgres";

  // The server, not the database: this is also what tells the two apart. A
  // server that is not up yet refuses the connection; one that is up answers
  // `3D000` for a database that does not exist, which is a fact rather than
  // something to wait for.
  await waitFor("postgres server", () => pgReachable(maintenance.href));

  const { Pool } = await import("pg");
  const pool = new Pool({
    connectionString: maintenance.href,
    max: 1,
    connectionTimeoutMillis: 3000,
  });
  try {
    const existing = await pool.query("select 1 from pg_database where datname = $1", [name]);
    if ((existing.rowCount ?? 0) > 0) return;

    log(`reporting database "${name}" does not exist — creating it`);
    // No parameter binding in DDL, so the identifier is quoted rather than
    // interpolated: it comes from DATABASE_URL, which is configuration, but
    // an unquoted one would also mangle any name needing quoting.
    await pool.query(`create database "${name.replace(/"/g, '""')}"`);
    log(`reporting database "${name}": created`);
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "42P04") return; // Someone else got there first.
    log(
      `could not create the reporting database "${name}" ` +
        `(${err instanceof Error ? err.message : String(err)}). ` +
        `Create it by hand — createdb ${name} — or grant CREATEDB to this role.`
    );
  } finally {
    await pool.end().catch(() => {});
  }
}

/**
 * The generated application's tables, not merely its database.
 *
 * The application runs its own migrations at start, so an empty database means
 * "not migrated yet" rather than "nothing to report on". Introspecting then
 * would cache a schema with no tables in it, and every report would be built
 * against a data source the platform believes is empty.
 */
async function appSchemaReady(url: string): Promise<boolean> {
  const { Pool } = await import("pg");
  const pool = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 3000 });
  try {
    const r = await pool.query(
      "select count(*)::int as n from information_schema.tables where table_schema='public' and table_name like 'bus\\_%'"
    );
    return (r.rows[0]?.n ?? 0) > 0;
  } finally {
    await pool.end().catch(() => {});
  }
}

// --- Owner -------------------------------------------------------------------

/**
 * Everything seeded here is owned by the bootstrap administrator, which
 * `bootstrapSchema()` creates when no users exist. Rows with no owner are
 * invisible to every screen that filters by ownership.
 */
async function adminUserId(db: Db): Promise<string> {
  // The bootstrap administrator holds the system `admin-role-id` role, which
  // this seeder never grants. That is what identifies it — not "the earliest
  // user": `users.created_at` is text, the bootstrap writes ISO
  // (`2026-10-04T15:54:34Z`) and this seeder writes `2026-10-04 15:54:36`, and
  // a space sorts before `T`. So from the second run on, "earliest" was one of
  // the reporting accounts this seeder had just created; nothing matched on
  // (name, owner), and every `docker compose up` inserted the whole pack again.
  const bootstrapAdmin = await db
    .selectFrom("users")
    .innerJoin("user_roles", "user_roles.user_id", "users.id")
    .select(["users.id", "users.email"])
    .where("user_roles.role_id", "=", "admin-role-id")
    .orderBy(sql`CASE WHEN users.email = 'admin@admin.com' THEN 0 ELSE 1 END`)
    .orderBy("users.id", "asc")
    .executeTakeFirst();
  if (bootstrapAdmin) return bootstrapAdmin.id as string;

  const admin = await db
    .selectFrom("users")
    .select(["id", "email"])
    .orderBy("created_at", "asc")
    .executeTakeFirst();
  if (!admin) {
    throw new Error(
      "No users in the reporting database. The application bootstraps one on first start; the seeder ran too early."
    );
  }
  return admin.id as string;
}

// --- Upserts -----------------------------------------------------------------

async function upsertDataSource(db: Db, pack: ReportingPack, ownerId: string): Promise<DataSource> {
  let url: URL;
  try {
    url = new URL(APP_DB_URL);
  } catch {
    // The message the URL parser gives here names neither the variable nor the
    // value, so it reads as a fault in the pack rather than in configuration.
    throw new Error(
      `APP_DATABASE_URL is not a URL the data source can be built from. ` +
        `Expected postgresql://user:password@host:port/database, got ${APP_DB_URL.replace(/:\/\/[^@]*@/, "://***@")}`
    );
  }
  const config = {
    host: url.hostname,
    port: Number(url.port || 5432),
    database: url.pathname.replace(/^\//, ""),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    ssl: false,
  };

  const stamp = now();
  const existing = await db
    .selectFrom("data_sources")
    .select("id")
    .where("name", "=", pack.dataSource.name)
    .executeTakeFirst();

  const values = {
    name: pack.dataSource.name,
    description: pack.dataSource.description,
    client_type: clientTypeOf(pack.dataSource.clientType),
    // Encrypted with the platform's own routine, so its own decrypt reads it.
    connection_config: encrypt(JSON.stringify(config)),
    is_active: true,
    // The generated application's own API is the only way in: its rules, lifecycle and
    // optimistic locking are enforced there and not by its tables, so this platform never
    // writes to it, whatever `agent_writes` says. Set on every run, so a database registered
    // before the flag existed is marked too.
    is_generated_application: true,
    is_editable: false,
    agent_writes: "none" as const,
    updated_at: stamp,
  };

  if (existing) {
    await db.updateTable("data_sources").set(values).where("id", "=", existing.id).execute();
  } else {
    await db
      .insertInto("data_sources")
      .values({
        id: randomUUID(),
        ...values,
        is_deleted: false,
        deleted_at: null,
        deleted_by: null,
        created_by: ownerId,
        created_at: stamp,
      })
      .execute();
  }

  const row = await db
    .selectFrom("data_sources")
    .selectAll()
    .where("name", "=", pack.dataSource.name)
    .executeTakeFirstOrThrow();
  return row as DataSource;
}

async function upsertQueries(
  db: Db,
  pack: ReportingPack,
  dataSourceId: string,
  ownerId: string
): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  const stamp = now();
  for (const q of pack.queries) {
    const existing = await db
      .selectFrom("saved_queries")
      .select("id")
      .where("name", "=", q.name)
      .where("created_by", "=", ownerId)
      .executeTakeFirst();
    if (existing) {
      await db
        .updateTable("saved_queries")
        .set({
          description: q.description,
          data_source_id: dataSourceId,
          sql_content: q.sql,
          updated_at: stamp,
        })
        .where("id", "=", existing.id)
        .execute();
      ids.set(q.key, existing.id as string);
      continue;
    }
    const id = randomUUID();
    await db
      .insertInto("saved_queries")
      .values({
        id,
        name: q.name,
        description: q.description,
        data_source_id: dataSourceId,
        sql_content: q.sql,
        parameters_schema: null,
        is_validated: false,
        validation_result: null,
        is_deleted: false,
        deleted_at: null,
        deleted_by: null,
        created_by: ownerId,
        created_at: stamp,
        updated_at: stamp,
      })
      .execute();
    ids.set(q.key, id);
  }
  return ids;
}

/**
 * The phone app's switch on a row that is already there. Where it still says what the model said
 * last time, it follows the model; where somebody has set it on the platform, theirs is kept.
 */
function mobileSwitch(declared: boolean | undefined) {
  const says = declared ?? false;
  return {
    is_mobile: sql<boolean>`CASE WHEN is_mobile = is_mobile_declared THEN ${says} ELSE is_mobile END`,
    is_mobile_declared: says,
  };
}

async function upsertReports(
  db: Db,
  pack: ReportingPack,
  queryIds: Map<string, string>,
  ownerId: string
): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  const stamp = now();
  for (const r of pack.reports) {
    const savedQueryId = queryIds.get(r.queryKey);
    if (!savedQueryId) continue;
    const values = {
      description: r.description,
      saved_query_id: savedQueryId,
      column_config: JSON.stringify(r.columns),
      pagination_config: JSON.stringify({ pageSize: r.pageSize, mode: "server" }),
      export_formats: JSON.stringify(["csv", "xlsx", "pdf"]),
      updated_at: stamp,
    };
    const existing = await db
      .selectFrom("report_definitions")
      .select("id")
      .where("name", "=", r.name)
      .where("created_by", "=", ownerId)
      .executeTakeFirst();
    if (existing) {
      await db
        .updateTable("report_definitions")
        .set({ ...values, ...mobileSwitch(r.mobile) })
        .where("id", "=", existing.id)
        .execute();
      ids.set(r.key, existing.id as string);
      continue;
    }
    const id = randomUUID();
    await db
      .insertInto("report_definitions")
      .values({
        id,
        name: r.name,
        ...values,
        filter_config: null,
        sort_config: null,
        filename_template: null,
        color_theme: null,
        is_public: false,
        is_mobile: r.mobile ?? false,
        is_mobile_declared: r.mobile ?? false,
        is_deleted: false,
        deleted_at: null,
        deleted_by: null,
        created_by: ownerId,
        created_at: stamp,
      })
      .execute();
    ids.set(r.key, id);
  }
  return ids;
}

async function upsertCharts(
  db: Db,
  pack: ReportingPack,
  queryIds: Map<string, string>,
  ownerId: string
): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  const stamp = now();
  for (const c of pack.charts) {
    const savedQueryId = queryIds.get(c.queryKey);
    if (!savedQueryId) continue;
    const values = {
      description: c.description,
      saved_query_id: savedQueryId,
      chart_type: c.chartType,
      chart_config: JSON.stringify({
        title: { text: c.name },
        legend: { show: true, position: "bottom" },
        tooltip: { enabled: true },
      }),
      // The reader expects yAxis as a list: a chart may carry several series.
      data_mapping: JSON.stringify({
        xAxis: { field: c.xField, label: c.xField },
        yAxis: [{ field: c.yField, label: c.yField }],
      }),
      updated_at: stamp,
    };
    const existing = await db
      .selectFrom("chart_definitions")
      .select("id")
      .where("name", "=", c.name)
      .where("created_by", "=", ownerId)
      .executeTakeFirst();
    if (existing) {
      await db
        .updateTable("chart_definitions")
        .set({ ...values, ...mobileSwitch(c.mobile) })
        .where("id", "=", existing.id)
        .execute();
      ids.set(c.key, existing.id as string);
      continue;
    }
    const id = randomUUID();
    await db
      .insertInto("chart_definitions")
      .values({
        id,
        name: c.name,
        ...values,
        refresh_interval: null,
        color_theme: null,
        is_public: false,
        is_mobile: c.mobile ?? false,
        is_mobile_declared: c.mobile ?? false,
        is_deleted: false,
        deleted_at: null,
        deleted_by: null,
        created_by: ownerId,
        created_at: stamp,
      })
      .execute();
    ids.set(c.key, id);
  }
  return ids;
}

async function upsertDashboards(
  db: Db,
  pack: ReportingPack,
  chartIds: Map<string, string>,
  reportIds: Map<string, string>,
  ownerId: string
): Promise<number> {
  const stamp = now();
  let widgetCount = 0;

  for (const d of pack.dashboards) {
    // Every widget's id is minted here, before anything is written, because
    // two rows have to agree on it.
    //
    // react-grid-layout matches a layout entry to a rendered tile by the
    // tile's React key, and the dashboard renders `key={widget.id}` — the
    // widget's UUID. A layout keyed by the array index ("0", "1", …) matches
    // no tile at all, and the grid then falls back to its own default of one
    // column by one row for every child: eleven tiles 65px wide stacked in a
    // single column, each title clipped to a few letters. It looks like a CSS
    // problem and is a key mismatch.
    //
    // Widgets whose chart or report did not survive are dropped *before* the
    // layout is built, too. Leaving them in left the layout referring to tiles
    // that are never rendered — harmless to look at, and a gap in the grid
    // where a reader expects a tile.
    const placed = d.widgets
      .map((w) => ({
        w,
        id: randomUUID(),
        chartId: w.chartKey ? (chartIds.get(w.chartKey) ?? null) : null,
        reportId: w.reportKey ? (reportIds.get(w.reportKey) ?? null) : null,
      }))
      .filter((e) => e.chartId !== null || e.reportId !== null);

    const layout = {
      cols: { lg: 12, md: 10, sm: 6, xs: 4 },
      rowHeight: 100,
      layouts: {
        lg: placed.map((e) => ({ i: e.id, x: e.w.x, y: e.w.y, w: e.w.w, h: e.w.h })),
      },
    };

    let dashboardId: string;
    const existing = await db
      .selectFrom("dashboard_layouts")
      .select("id")
      .where("name", "=", d.name)
      .where("created_by", "=", ownerId)
      .executeTakeFirst();

    if (existing) {
      dashboardId = existing.id as string;
      await db
        .updateTable("dashboard_layouts")
        .set({
          description: d.description,
          layout_config: JSON.stringify(layout),
          updated_at: stamp,
          ...mobileSwitch(d.mobile),
        })
        .where("id", "=", dashboardId)
        .execute();
      // Widgets are replaced rather than merged: their positions are derived
      // together, so a half-updated set is a broken layout.
      await db.deleteFrom("dashboard_widgets").where("dashboard_id", "=", dashboardId).execute();
    } else {
      dashboardId = randomUUID();
      await db
        .insertInto("dashboard_layouts")
        .values({
          id: dashboardId,
          name: d.name,
          description: d.description,
          layout_config: JSON.stringify(layout),
          theme_config: null,
          refresh_config: null,
          is_public: false,
          is_mobile: d.mobile ?? false,
          is_mobile_declared: d.mobile ?? false,
          is_deleted: false,
          deleted_at: null,
          deleted_by: null,
          created_by: ownerId,
          created_at: stamp,
          updated_at: stamp,
        })
        .execute();
    }

    for (const e of placed) {
      await db
        .insertInto("dashboard_widgets")
        .values({
          id: e.id,
          dashboard_id: dashboardId,
          widget_type: e.chartId ? "chart" : "report",
          report_id: e.reportId,
          chart_id: e.chartId,
          // The same id the layout entry carries. A widget that disagrees with
          // its own layout entry is the bug this pairing exists to prevent.
          position_config: JSON.stringify({
            i: e.id,
            x: e.w.x,
            y: e.w.y,
            w: e.w.w,
            h: e.w.h,
          }),
          widget_config: JSON.stringify({ title: e.w.title }),
          created_at: stamp,
          updated_at: stamp,
        })
        .execute();
      widgetCount++;
    }
  }
  return widgetCount;
}

// --- Roles -------------------------------------------------------------------

/**
 * The administrator's password, for a demo deployment that documents one.
 *
 * `bootstrapSchema()` gives `admin@admin.com` a random password unless
 * ADMIN_PASSWORD names one of at least eight characters — deliberately, so no
 * installation ships a known administrator password. A generated application's
 * demo does document one (its README lists the reporting administrator beside
 * the nine accounts this seeder creates), and "admin" is shorter than that
 * floor, so the administrator was the one documented account that could not
 * sign in. `SEED_ADMIN_PASSWORD` is the demo's explicit opt-in.
 *
 * Once only. The credential is replaced only while it is still the one
 * bootstrap wrote — `updated_at` equal to `created_at` — so this runs on the
 * first `docker compose up` and never again, and an administrator who changes
 * the password is not reset by the next restart.
 */
async function seedAdministratorPassword(
  db: Db,
  adminId: string,
  password: string
): Promise<string> {
  const credential = await db
    .selectFrom("auth_accounts")
    .select(["id", "created_at", "updated_at"])
    .where("user_id", "=", adminId)
    .where("provider_id", "=", "credential")
    .executeTakeFirst();
  if (!credential) return "skipped (no credential to set)";

  const created = new Date(credential.created_at as unknown as string).getTime();
  const updated = new Date(credential.updated_at as unknown as string).getTime();
  if (Math.abs(updated - created) > 1000) return "kept (changed since first boot)";

  const hash = bcrypt.hashSync(password, 10);
  await db
    .updateTable("auth_accounts")
    .set({ password: hash, updated_at: new Date(Date.now() + 2000) })
    .where("id", "=", credential.id)
    .execute();
  await db.updateTable("users").set({ password_hash: hash }).where("id", "=", adminId).execute();
  return "set";
}

/**
 * Create a reporting account per role the model declared.
 *
 * These are *not* the application's accounts. The two products have separate
 * user tables, in separate databases, behind separate sign-in screens, and a
 * role means a different thing on each side: in the application it decides what
 * a user may do to a record, here it decides which tables their queries and
 * reports may read. The names line up so an administrator can tell which is
 * which; nothing else is shared, and neither password works on the other.
 *
 * The addresses are deliberately different for the same reason — the reporting
 * account for `sales_manager` is `sales.manager@<app>.reports.example.com`,
 * against the application's `sales.manager@<app>.example.com`. Identical
 * addresses would invite a reader to try one password on both.
 *
 * Idempotent by email and by name, like everything else here: it runs on every
 * `docker compose up`, not only the first.
 *
 * Two things are seeded per role, and they are different layers:
 *
 *   - a platform user + role + link, which is what signing in produces;
 *   - a `ds_role` scoped to this data source, with one `ds_entity_permissions`
 *     row per table the role may read. That is the part derived from `%%rbac`.
 */
async function upsertAccess(
  db: Db,
  pack: ReportingPack,
  dataSourceId: string,
  ownerId: string
): Promise<number> {
  const roles = pack.access?.roles ?? [];
  if (roles.length === 0) return 0;

  const stamp = now();
  // The password every seeded account shares, and the one the application's
  // own seeded accounts use. A demo whose nine accounts have nine passwords is
  // a demo nobody signs into twice.
  const passwordHash = bcrypt.hashSync(pack.access?.reportPassword || "admin", 10);
  let seeded = 0;

  for (const role of roles) {
    // ── The platform account ────────────────────────────────────────────────
    //
    // The administrator already exists — `bootstrapSchema()` creates it before
    // anything here runs, and it owns every row this seeder wrote. Creating a
    // second user with that address would fail on the unique index; what it
    // still needs is the data-source role below, which bootstrap knows nothing
    // about.
    let userId: string;
    const existing = await db
      .selectFrom("users")
      .select("id")
      .where("email", "=", role.email)
      .executeTakeFirst();

    if (existing) {
      userId = existing.id as string;
    } else {
      userId = randomUUID().replace(/-/g, "");
      await db
        .insertInto("users")
        .values({
          id: userId,
          email: role.email,
          password_hash: passwordHash,
          display_name: role.name,
          avatar_url: null,
          is_active: true,
          created_at: stamp,
          updated_at: stamp,
        })
        .execute();

      // Better Auth reads the credential from `auth_accounts`, never from
      // `users.password_hash` — see the note in the platform's bootstrap. A
      // user without this row is rejected with a correct password.
      await db
        .insertInto("auth_accounts")
        .values({
          id: `cred_${userId}`.slice(0, 255),
          user_id: userId,
          account_id: userId,
          provider_id: "credential",
          password: passwordHash,
          access_token: null,
          refresh_token: null,
          id_token: null,
          access_token_expires_at: null,
          refresh_token_expires_at: null,
          scope: null,
          created_at: new Date(),
          updated_at: new Date(),
        })
        .onConflict((oc) => oc.column("id").doNothing())
        .execute();
    }

    // ── The platform role ───────────────────────────────────────────────────
    //
    // `nl_query:*` and the report/chart/dashboard resources are what a
    // reporting user does. An administrator keeps whatever bootstrap gave it.
    if (!role.isAdmin) {
      const permissions = JSON.stringify([
        "nl_query:*",
        "report:view",
        "chart:view",
        "dashboard:view",
      ]);
      let roleId: string;
      const existingRole = await db
        .selectFrom("roles")
        .select("id")
        .where("name", "=", role.name)
        .executeTakeFirst();

      if (existingRole) {
        roleId = existingRole.id as string;
        await db
          .updateTable("roles")
          .set({ description: role.description, permissions })
          .where("id", "=", roleId)
          .execute();
      } else {
        roleId = randomUUID().replace(/-/g, "");
        await db
          .insertInto("roles")
          .values({
            id: roleId,
            name: role.name,
            description: role.description,
            permissions,
            created_at: stamp,
          })
          .execute();
      }

      await db
        .insertInto("user_roles")
        .values({ user_id: userId, role_id: roleId, assigned_at: stamp })
        .onConflict((oc) => oc.doNothing())
        .execute();
    }

    // ── The data-source role ────────────────────────────────────────────────
    const existingDsRole = await db
      .selectFrom("ds_roles")
      .select("id")
      .where("data_source_id", "=", dataSourceId)
      .where("name", "=", role.name)
      .executeTakeFirst();

    let dsRoleId: string;
    if (existingDsRole) {
      dsRoleId = existingDsRole.id as string;
      await db
        .updateTable("ds_roles")
        .set({ description: role.description, is_active: true, updated_at: stamp })
        .where("id", "=", dsRoleId)
        .execute();
    } else {
      dsRoleId = randomUUID();
      await db
        .insertInto("ds_roles")
        .values({
          id: dsRoleId,
          data_source_id: dataSourceId,
          name: role.name,
          description: role.description,
          is_active: true,
          created_by: ownerId,
          created_at: stamp,
          updated_at: stamp,
        })
        .execute();
    }

    await db
      .insertInto("ds_user_roles")
      .values({
        data_source_id: dataSourceId,
        user_id: userId,
        ds_role_id: dsRoleId,
        assigned_at: stamp,
      })
      .onConflict((oc) => oc.doNothing())
      .execute();

    // ── What the role may read ──────────────────────────────────────────────
    //
    // Replaced rather than merged: the model is the source of truth for this,
    // so a permission removed from the model has to disappear here too.
    await db
      .deleteFrom("ds_entity_permissions")
      .where("data_source_id", "=", dataSourceId)
      .where("ds_role_id", "=", dsRoleId)
      .execute();

    // An empty list means the whole schema — that is what an administrator
    // gets, and writing a row per table for it would only go stale.
    for (const table of role.tables) {
      await db
        .insertInto("ds_entity_permissions")
        .values({
          id: randomUUID(),
          data_source_id: dataSourceId,
          ds_role_id: dsRoleId,
          entity_name: table,
          entity_type: "table",
          entity_schema: "public",
          // `select` is the vocabulary the type declares and the permissions
          // screen offers, so a seeded row is one an administrator can read and
          // edit in the UI this product already ships. See the note on
          // SELECT_LEVELS in sql-ast-validator.ts for why the enforcement side
          // had to learn it.
          permission_level: "select",
          column_restrictions: null,
          row_filter: null,
          created_by: ownerId,
          created_at: stamp,
          updated_at: stamp,
        })
        .execute();
    }

    seeded++;
  }

  return seeded;
}

// --- Agent accounts ------------------------------------------------------------

/**
 * One agent account per scoped reporting role, for the MCP server (`POST /api/mcp`). Off unless
 * `SEED_AGENT_ACCOUNTS=1`: an agent key is a credential, and a project that did not ask for one
 * should not hold one.
 *
 * A key is shown once and stored only as a hash, so the keys go to `AGENT_KEYS_FILE` (mode 0600),
 * a JSON object of role name to key. A run finds an account by its name, never makes a second, and
 * issues a new key only when the file holds none for it (and revokes nothing: the old key may be
 * in use). An administrator role is never given an agent: `createAgentAccount` refuses it, and the
 * administrator's tools are the person's own.
 */
async function seedAgentAccounts(db: Db, pack: ReportingPack, ownerId: string): Promise<number> {
  if (process.env.SEED_AGENT_ACCOUNTS !== "1") return 0;
  const keysFile = process.env.AGENT_KEYS_FILE;
  if (!keysFile) {
    throw new Error(
      "SEED_AGENT_ACCOUNTS=1 needs AGENT_KEYS_FILE, the file the keys are written to"
    );
  }
  const { createAgentAccount, issueKey } = await import("@/lib/mcp/agent-keys");

  const held: Record<string, string> = existsSync(keysFile)
    ? JSON.parse(readFileSync(keysFile, "utf8"))
    : {};
  let accounts = 0;
  for (const role of (pack.access?.roles ?? []).filter((candidate) => !candidate.isAdmin)) {
    const roleRow = await db
      .selectFrom("roles")
      .select("id")
      .where("name", "=", role.name)
      .executeTakeFirst();
    if (!roleRow) continue;
    const name = `${pack.application.name} · ${role.declaredAs} agent`;
    const existing = await db
      .selectFrom("users")
      .select("id")
      .where("display_name", "=", name)
      .where("kind", "=", "agent")
      .executeTakeFirst();
    if (existing) {
      if (!held[role.name]) {
        const issued = await issueKey(existing.id as string, "seeded", ownerId);
        held[role.name] = issued.key;
        accounts++;
      }
      continue;
    }
    const created = await createAgentAccount({
      name,
      roleIds: [roleRow.id as string],
      keyName: "seeded",
      createdBy: ownerId,
    });
    held[role.name] = created.key;
    accounts++;
  }
  writeFileSync(keysFile, `${JSON.stringify(held, null, 2)}\n`, { mode: 0o600 });
  return accounts;
}

// --- Entry point -------------------------------------------------------------

async function main(): Promise<number> {
  if (!existsSync(PACK_PATH)) {
    console.error(`[seed] No reporting pack at ${PACK_PATH}. Nothing to load.`);
    return 1;
  }
  if (!APP_DB_URL) {
    console.error("[seed] APP_DATABASE_URL is unset — the data source has nowhere to point.");
    return 1;
  }

  const pack: ReportingPack = JSON.parse(readFileSync(PACK_PATH, "utf8"));
  log(`pack: ${pack.application.name} (${pack.application.model})`);

  const reportingUrl = process.env.DATABASE_URL;
  if (!reportingUrl) {
    console.error("[seed] DATABASE_URL is unset — no reporting database to seed.");
    return 1;
  }

  await ensureReportingDatabase(reportingUrl);
  await waitFor("reporting database", () => pgReachable(reportingUrl));
  await waitFor("application database", () => pgReachable(APP_DB_URL));
  await waitFor("application schema (bus_ tables)", () => appSchemaReady(APP_DB_URL), 600);

  // `getDb` returns at once and bootstraps behind it: the tables first, the administrator and the
  // administrator's credential later. Wait for all of it. Waiting for the `users` table alone found
  // no user in it on a slow first start, and the reports were never loaded.
  const db = getDb();
  await waitForDatabaseReady();
  await waitFor("reporting schema", async () => {
    await db.selectFrom("users").select("id").limit(1).execute();
    return true;
  });

  const ownerId = await adminUserId(db);

  const dataSource = await upsertDataSource(db, pack, ownerId);
  log(`data source: ${dataSource.name}`);

  const { schemaInfo } = await introspectAndCacheSchema(dataSource);
  log(`schema cached: ${schemaInfo.tables.length} tables`);

  const queryIds = await upsertQueries(db, pack, dataSource.id, ownerId);
  log(`saved queries: ${queryIds.size}`);

  const reportIds = await upsertReports(db, pack, queryIds, ownerId);
  log(`reports: ${reportIds.size}`);

  const chartIds = await upsertCharts(db, pack, queryIds, ownerId);
  log(`charts: ${chartIds.size}`);

  const widgets = await upsertDashboards(db, pack, chartIds, reportIds, ownerId);
  log(`dashboards: ${pack.dashboards.length} (${widgets} widgets)`);

  const accounts = await upsertAccess(db, pack, dataSource.id, ownerId);
  log(`reporting roles: ${accounts}`);

  const agents = await seedAgentAccounts(db, pack, ownerId);
  if (process.env.SEED_AGENT_ACCOUNTS === "1") log(`agent accounts: ${agents} keys issued`);

  // The entity dictionary: the ingest reads the application's database, then the model's words
  // are laid over it. Without this the platform holds no entity for the application at all, so an
  // agent has nothing to read records from and no description of what a column means.
  const ingest = await SyncService.syncDataSource(dataSource.id, ownerId);
  if (ingest.errors.length > 0) {
    throw new Error(`entity ingest failed: ${ingest.errors.join("; ")}`);
  }
  log(`entities ingested: ${ingest.entitiesCreated} new, ${ingest.entitiesUpdated} refreshed`);
  const dictionary = await applyPackDictionary(db, dataSource.id, pack.dictionary?.tables ?? []);
  log(
    `entity dictionary: ${dictionary.entities} entities offered, ${dictionary.fieldsUpdated} fields, ` +
      `${dictionary.instructionsWritten} instructions` +
      (dictionary.missing.length > 0
        ? `, not found in the database: ${dictionary.missing.join(", ")}`
        : "")
  );

  const adminPassword = process.env.SEED_ADMIN_PASSWORD;
  if (adminPassword) {
    log(`administrator password: ${await seedAdministratorPassword(db, ownerId, adminPassword)}`);
  }

  log("done");
  return 0;
}

main()
  .then((code) => process.exit(code))
  .catch((err) => {
    console.error("[seed] failed:", err instanceof Error ? err.message : err);
    process.exit(1);
  });
