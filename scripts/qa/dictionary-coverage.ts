/**
 * Dictionary coverage — which Application Dictionary settings a generated
 * application's seed actually varies, and which it writes as one constant.
 *
 *   bun scripts/qa/dictionary-coverage.ts <DATABASE_URL> [--out <file.md>]
 *
 * A column whose seeded rows all carry one value (or none) is a setting the
 * model cannot state: an administrator may change it in the admin screens, and
 * the next regeneration puts the constant back. A column with several values is
 * one the generator derives — from the model, or from the column's type.
 *
 * It reads only. Run it against a freshly generated database, before anyone
 * has edited the dictionary through the application.
 */

import { writeFileSync } from "node:fs";
import pg from "pg";

const TABLES = [
  "sys_table",
  "sys_column",
  "sys_window",
  "sys_tab",
  "sys_field",
  "sys_field_group",
  "sys_reference",
  "sys_ref_list",
  "sys_ref_table",
  "sys_val_rule",
  "sys_role",
  "sys_access_control",
  "sys_system",
];

/** Bookkeeping every row carries; nothing a model would state. */
const BOOKKEEPING = new Set([
  "created_by",
  "updated_by",
  "created_at",
  "updated_at",
  "entity_type",
]);

interface ColumnReport {
  table: string;
  column: string;
  rows: number;
  distinct: number;
  sample: string;
}

async function main(): Promise<void> {
  const url = process.argv[2];
  if (!url) {
    console.error("usage: bun scripts/qa/dictionary-coverage.ts <DATABASE_URL> [--out <file>]");
    process.exit(2);
  }
  const outIndex = process.argv.indexOf("--out");
  const out = outIndex > 0 ? process.argv[outIndex + 1] : undefined;
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  const reports: ColumnReport[] = [];
  try {
    for (const table of TABLES) {
      const exists = await client.query("SELECT to_regclass($1) AS t", [table]);
      if (!exists.rows[0]?.t) continue;
      const cols = await client.query(
        `SELECT column_name FROM information_schema.columns
          WHERE table_name = $1 ORDER BY ordinal_position`,
        [table]
      );
      const count = await client.query(`SELECT count(*)::int AS n FROM ${table}`);
      const rows = count.rows[0]?.n ?? 0;
      for (const { column_name: column } of cols.rows as Array<{ column_name: string }>) {
        if (BOOKKEEPING.has(column) || column === `${table}_id`) continue;
        const stats = await client.query(
          `SELECT count(DISTINCT ${column}::text)::int AS d,
                  min(${column}::text) AS s
             FROM ${table}`
        );
        reports.push({
          table,
          column,
          rows,
          distinct: stats.rows[0]?.d ?? 0,
          sample: String(stats.rows[0]?.s ?? "∅").slice(0, 40),
        });
      }
    }
  } finally {
    await client.end();
  }

  const lines: string[] = [
    "# Dictionary coverage",
    "",
    "Columns marked **constant** carry one value (or none) across every seeded row:",
    "the model has no way to state them.",
    "",
  ];
  for (const table of TABLES) {
    const mine = reports.filter((r) => r.table === table);
    if (mine.length === 0) continue;
    lines.push(`## ${table} (${mine[0]?.rows ?? 0} rows)`, "");
    lines.push("| Column | Distinct | Verdict | Sample |", "|---|---|---|---|");
    for (const r of mine) {
      const verdict = r.distinct <= 1 ? "**constant**" : "varies";
      lines.push(`| ${r.column} | ${r.distinct} | ${verdict} | ${r.sample.replace(/\|/g, "\\|")} |`);
    }
    lines.push("");
  }
  const text = lines.join("\n");
  if (out) writeFileSync(out, text);
  else console.log(text);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
