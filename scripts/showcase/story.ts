/**
 * What every showcase story is loaded with: an empty set of business tables, then the story's
 * records, written directly into the application's database so their dates can lie in the past.
 *
 * The same rows come out on every run, so the screenshots of one language show what those of
 * another do.
 */
import { SQL } from "bun";

export type Value = string | number | boolean | null;
export type Row = Record<string, Value>;

/** A repeatable sequence: the same seed gives the same story. */
export function sequence(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
  return {
    next,
    int: (low: number, high: number) => low + Math.floor(next() * (high - low + 1)),
    pick: <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T,
  };
}

/** The day the English screenshots were taken, which every date in a story is counted from. */
export const STORY_DAY = Date.UTC(2026, 11, 22, 10, 54);

export const day = (offset: number): string =>
  new Date(STORY_DAY + offset * 86_400_000).toISOString().slice(0, 10);

export const moment = (offsetDays: number, offsetMinutes = 0): string =>
  new Date(STORY_DAY + offsetDays * 86_400_000 + offsetMinutes * 60_000).toISOString();

export class Story {
  private readonly sql: SQL;
  private written = 0;

  constructor(databaseUrl: string) {
    this.sql = new SQL(databaseUrl);
  }

  /** Removes the rows the application was generated with, so only the story is on screen. */
  async empty(): Promise<void> {
    const tables = await this.sql`
      select table_name from information_schema.tables
      where table_schema = 'public' and table_name like 'bus\_%'`;
    const names = tables.map((row: { table_name: string }) => `"${row.table_name}"`);
    await this.sql.unsafe(`truncate ${names.join(", ")} cascade`);
    // What earlier screenshots did: its runs, moves and audit entries.
    await this.sql`truncate sys_workflow_runs, sys_record_transitions, audit_log cascade`;
  }

  /** Turns the phone app switch on for these windows, and off for every other. */
  async showOnPhone(windows: readonly string[]): Promise<void> {
    await this.sql`update sys_window set is_mobile = false`;
    for (const name of windows)
      await this.sql`update sys_window set is_mobile = true where name = ${name}`;
  }

  /**
   * Writes one record and returns its id. A list shows the most recently changed first, so
   * records are listed in the order they are written here.
   */
  async add(entity: string, row: Row, lifecycle: "open" | "final" = "final"): Promise<string> {
    const id = crypto.randomUUID();
    const changed = moment(0, -this.written++);
    const full: Row = {
      id,
      doc_status: lifecycle === "final" ? "final" : "active",
      created_at: moment(-268),
      updated_at: changed,
      ...row,
    };
    const columns = Object.keys(full);
    await this.sql.unsafe(
      `insert into "bus_${entity}" (${columns.map((c) => `"${c}"`).join(", ")}) values (${columns
        .map((_, index) => `$${index + 1}`)
        .join(", ")})`,
      columns.map((column) => full[column] ?? null)
    );
    return id;
  }

  async close(): Promise<void> {
    await this.sql.end();
  }
}
