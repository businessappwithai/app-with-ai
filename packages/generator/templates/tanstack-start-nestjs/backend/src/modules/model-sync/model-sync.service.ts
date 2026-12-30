/**
 * Model Sync Service
 *
 * Keeps definition/model.eml.mmd in step with what an administrator changes in
 * the running application, and changes nothing else in it:
 *
 * - a rule or workflow saved, deactivated or deleted rewrites, appends or
 *   removes that one section (./section-merge.ts says which, row by row);
 * - a column, field, window, tab, role or setting rewrites the Application
 *   Dictionary block (./dictionary-block.ts).
 *
 * Every other line — the ERD, `%%report`, `%%dashboard`, `%%section`, hook
 * workflows, the rules nobody touched — stays byte for byte. Syncs run one at
 * a time and write the file whole (a temporary file, then a rename), so two
 * saves at once cannot interleave.
 *
 * Best-effort: a failure to write the file never rolls back the database
 * change, because the database is what the running application reads.
 */

import { Injectable } from "@nestjs/common";
import { type Kysely } from "kysely";
import { InjectDatabase } from "../../database/database.service.decorator";
import { getLogger } from "../../common/logging/logger.service";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import {
  applyDictionaryBlock,
  type DictionarySnapshot,
  stripDictionaryLines,
} from "./dictionary-block";
import {
  mergeRulesAndWorkflows,
  type RemovedRow,
  type RuleRow,
  type WorkflowRow,
} from "./section-merge";

function tidy(block: string): string {
  return block
    .split("\n")
    .map((line) => line.replace(/\s+$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The document before its first rule or workflow section, and the rest. */
function splitAtSections(source: string): { preamble: string; sections: string } {
  const lines = source.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i]!.trim();
    if (!trimmed.startsWith("%%rule ") && !trimmed.startsWith("%%workflow ")) continue;
    let start = i;
    while (start > 0) {
      const previous = lines[start - 1]!.trim();
      if (previous.startsWith("%%meta ") || previous.startsWith("%% =") || previous === "") {
        start -= 1;
        continue;
      }
      if (previous.startsWith("%% ") && lines[start - 2]?.trim().startsWith("%% =")) {
        start -= 1;
        continue;
      }
      break;
    }
    return {
      preamble: tidy(lines.slice(0, start).join("\n")),
      sections: tidy(lines.slice(start).join("\n")),
    };
  }
  return { preamble: tidy(source), sections: "" };
}

/* ── Service ────────────────────────────────────────────────────────────── */

@Injectable()
export class ModelSyncService {
  private readonly modelPath = path.resolve(process.cwd(), "..", "definition", "model.eml.mmd");
  /** The model as generated: what a withdrawn change goes back to. */
  private readonly baselinePath = path.resolve(process.cwd(), "..", "model", "model.eml.mmd");
  private queue: Promise<unknown> = Promise.resolve();
  /** A sync that has not begun yet: it will read whatever is saved before it does. */
  private waiting: Promise<void> | undefined;

  constructor(@InjectDatabase() private readonly db: Kysely<any>) {}

  /** One sync at a time: each reads the file the last one wrote. */
  private serialized<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Write the whole file or none of it. */
  private async write(text: string): Promise<void> {
    const temporary = `${this.modelPath}.${process.pid}.tmp`;
    await fs.writeFile(temporary, text, "utf-8");
    await fs.rename(temporary, this.modelPath);
  }

  /**
   * Write the rules and workflows an administrator changed back into the
   * model, a section at a time. Called after every create, update and delete
   * of a rule or a workflow definition; a delete passes what it deleted,
   * because the database no longer says.
   */
  async sync(options: { removed?: RemovedRow[] } = {}): Promise<void> {
    if (!options.removed && this.waiting) return this.waiting;
    const run = this.serialized(async () => {
      if (this.waiting === run) this.waiting = undefined;
      try {
        const source = await fs.readFile(this.modelPath, "utf-8");
        const baseline = await fs.readFile(this.baselinePath, "utf-8").catch(() => undefined);
        const [rules, workflows] = await Promise.all([this.loadRules(), this.loadWorkflows()]);
        const result = mergeRulesAndWorkflows(source, baseline, {
          rules,
          workflows,
          removed: options.removed,
        });
        for (const entry of result.skipped) {
          getLogger("app").event("app.model_sync.skipped", { entry });
        }
        if (result.text !== source) await this.write(result.text);
        getLogger("app").event("app.model_sync.completed", {
          rules: result.changed.filter((key) => key.startsWith("rule:")).length,
          workflows: result.changed.filter((key) => key.startsWith("workflow:")).length,
        });
      } catch (err: any) {
        getLogger("app").event("app.model_sync.failed", { reason: err?.message ?? String(err) });
      }
    });
    if (!options.removed) this.waiting = run;
    return run;
  }

  /**
   * Write only the Application Dictionary back: every dictionary line in the
   * document is replaced by one block at the end of the preamble, and the rules
   * and workflow sections are left as they are. Called after an administrator's
   * change to a column, field, window, tab, role or setting (ModelSyncInterceptor).
   */
  async syncDictionary(): Promise<void> {
    return this.serialized(async () => {
      try {
        const source = await fs.readFile(this.modelPath, "utf-8");
        const dictionary = await this.loadDictionary();
        const { preamble, sections } = splitAtSections(source);
        const head = applyDictionaryBlock(preamble, dictionary);
        const tail = sections ? tidy(stripDictionaryLines(sections)) : "";
        const updated = `${[head, tail].filter(Boolean).join("\n\n")}\n`;
        if (updated !== source) await this.write(updated);
        getLogger("app").event("app.model_sync.completed", { rules: 0, workflows: 0 });
      } catch (err: any) {
        getLogger("app").event("app.model_sync.failed", { reason: err?.message ?? String(err) });
      }
    });
  }

  /* ── Load the dictionary the model can state ─────────────────────────── */

  private async loadDictionary(): Promise<DictionarySnapshot> {
    const columnRows = await this.db
      .selectFrom("sys_column as c")
      .innerJoin("sys_table as t", "t.sys_table_id", "c.sys_table_id")
      .select([
        "t.table_name as table_name",
        "c.sys_column_id as sys_column_id",
        "c.column_name as column_name",
        "c.default_value as default_value",
        "c.value_min as value_min",
        "c.value_max as value_max",
        "c.field_length as field_length",
        "c.is_updateable as is_updateable",
      ])
      .where("t.table_name", "like", "bus_%")
      .execute();
    // The field on the column's own table's first tab: where the model's
    // screen properties land.
    const fieldRows = await this.db
      .selectFrom("sys_field as f")
      .innerJoin("sys_tab as tb", "tb.sys_tab_id", "f.sys_tab_id")
      .innerJoin("sys_column as c", "c.sys_column_id", "f.sys_column_id")
      .whereRef("tb.sys_table_id", "=", "c.sys_table_id")
      .select([
        "f.sys_column_id as sys_column_id",
        "f.obscure_type as obscure_type",
        "f.is_encrypted as is_encrypted",
        "f.num_lines as num_lines",
        "f.display_length as display_length",
        "f.is_displayed_grid as is_displayed_grid",
        "f.sort_no as sort_no",
        "f.is_heading as is_heading",
        "f.is_field_only as is_field_only",
        "f.is_active as is_active",
        "tb.seq_no as tab_seq",
      ])
      .orderBy("tb.seq_no", "asc")
      .execute();
    const fieldByColumn = new Map<string, Record<string, unknown>>();
    for (const row of fieldRows as Array<Record<string, unknown>>) {
      const key = String(row.sys_column_id);
      if (!fieldByColumn.has(key)) fieldByColumn.set(key, row);
    }
    const tabRows = await this.db
      .selectFrom("sys_tab as tb")
      .innerJoin("sys_table as t", "t.sys_table_id", "tb.sys_table_id")
      .select([
        "t.table_name as table",
        "tb.order_by_clause as order_by_clause",
        "tb.where_clause as where_clause",
        "tb.is_read_only as is_read_only",
        "tb.is_insert_record as is_insert_record",
        "tb.tab_level as tab_level",
      ])
      .where("t.table_name", "like", "bus_%")
      .orderBy("tb.tab_level", "asc")
      .execute();
    const tabs = new Map<string, any>();
    for (const row of tabRows as any[]) if (!tabs.has(row.table)) tabs.set(row.table, row);
    // An entity's own window: a line item is a deeper tab of its parent's.
    const phoneRows = await this.db
      .selectFrom("sys_window as w")
      .innerJoin("sys_tab as tb", "tb.sys_window_id", "w.sys_window_id")
      .innerJoin("sys_table as t", "t.sys_table_id", "tb.sys_table_id")
      .select("t.table_name as table")
      .distinct()
      .where("w.is_mobile", "=", true)
      .where("tb.tab_level", "=", 0)
      .where("t.table_name", "like", "bus_%")
      .execute();
    const roles = await this.db
      .selectFrom("sys_role")
      .select(["role_key", "description", "is_master_role"])
      .where("is_active", "=", true)
      .execute();
    const configRows = await this.db
      .selectFrom("sys_system")
      .select(["config_key", "config_value"])
      .where("config_key", "in", ["CHAT_ENABLED", "CHAT_ONLY_MODE", "AUDIT_READS"])
      .execute();
    return {
      mobile: (phoneRows as Array<{ table: string }>).map((row) => row.table),
      columns: (columnRows as any[]).map((row) => ({
        table: row.table_name,
        column: row.column_name,
        columnRow: row,
        fieldRow: fieldByColumn.get(String(row.sys_column_id)),
      })),
      tabs: [...tabs.values()],
      roles: (roles as any[]).filter((role) => role.role_key),
      config: Object.fromEntries(
        (configRows as any[]).map((row) => [row.config_key, row.config_value]),
      ),
    };
  }

  /* ── What the merge reads ───────────────────────────────────────────── */

  /** Every rule, active or not: a deactivated one is a section to remove. */
  private async loadRules(): Promise<RuleRow[]> {
    return (await this.db
      .selectFrom("sys_rule_definitions" as any)
      .select([
        "rule_name",
        "entity_name",
        "operation",
        "jdm_content",
        "title",
        "is_active",
        "created_by",
        "updated_by",
      ] as any[])
      .orderBy("entity_name" as any, "asc")
      .orderBy("rule_name" as any, "asc")
      .execute()) as RuleRow[];
  }

  /** The designer's workflows. The model's own are locked, and its text already says them. */
  private async loadWorkflows(): Promise<WorkflowRow[]> {
    return (await this.db
      .selectFrom("sys_workflow_definitions" as any)
      .select([
        "name",
        "entity_name",
        "operation",
        "mermaid_code",
        "kind",
        "trigger_type",
        "is_active",
        "source",
      ] as any[])
      .where("source" as any, "=", "designer")
      .orderBy("entity_name" as any, "asc")
      .orderBy("name" as any, "asc")
      .execute()) as WorkflowRow[];
  }
}
