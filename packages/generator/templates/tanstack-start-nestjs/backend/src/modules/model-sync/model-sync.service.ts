/**
 * Model Sync Service
 *
 * Keeps definition/model.eml.mmd in sync with admin changes to business rules,
 * workflow definitions and state flows, and to the Application Dictionary —
 * field properties, tabs, roles and settings (./dictionary-block.ts). After every CRUD operation the full set
 * of rules and workflows is read from the database, converted to EML sections,
 * and merged into the model file — preserving the ERD, enums, meta and every
 * other directive byte-for-byte.
 *
 * The sync is best-effort: a failure to write the file never rolls back the
 * database change, because the DB is what the running application reads.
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

/* ── Inline EML composer (subset) ───────────────────────────────────────────
 *
 * The full composer lives in common/language/composer.ts, but that file is not
 * shipped with the generated application. We carry the minimum needed to merge
 * sections — splitAtSections, emitRuleSection, emitWorkflowSection, and the
 * merge itself — so the generated backend has zero external dependency.
 */

function tidy(block: string): string {
  return block
    .split("\n")
    .map((line) => line.replace(/\s+$/, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function banner(title: string): string {
  const line = "=".repeat(74);
  return [`%% ${line}`, `%% ${title}`, `%% ${line}`].join("\n");
}

function ensureDiagram(body: string, fallbackKeyword: string): string {
  const trimmed = tidy(body);
  const opensDiagram = /^\s*(erDiagram|flowchart|graph|stateDiagram(-v2)?)\b/m.test(
    trimmed.split("\n").find((l) => l.trim() && !l.trim().startsWith("%%")) ?? "",
  );
  return opensDiagram ? trimmed : `${fallbackKeyword}\n${trimmed}`;
}

interface EmlRuleSection {
  name: string;
  entity: string;
  event: string;
  priority?: number;
  title?: string;
  flowchart: string;
}

interface EmlWorkflowSection {
  name: string;
  entity: string;
  kind: "hook" | "state" | "saga";
  trigger?: "automatic" | "rule";
  operation?: "CREATE" | "UPDATE" | "DELETE" | "ALL";
  status?: string;
  title?: string;
  diagram: string;
}

const RULE_LEAD = "%%rule ";
const WORKFLOW_LEAD = "%%workflow ";

function emitRuleSection(rule: EmlRuleSection): string {
  const directive =
    `${RULE_LEAD}${rule.name} on ${rule.entity} event: ${rule.event}` +
    (typeof rule.priority === "number" ? ` priority: ${rule.priority}` : "");
  return [
    `%%meta name: ${rule.title ?? rule.name}`,
    "%%meta kind: rules",
    directive,
    ensureDiagram(rule.flowchart, "flowchart TD"),
  ].join("\n");
}

function emitWorkflowSection(workflow: EmlWorkflowSection): string {
  const keyword = workflow.kind === "state" ? "stateDiagram-v2" : "flowchart TD";
  const trigger =
    workflow.kind === "saga" && workflow.trigger === "rule" ? " trigger: rule" : "";
  const operation =
    workflow.kind === "saga" && workflow.operation && workflow.operation !== "CREATE"
      ? ` operation: ${workflow.operation}`
      : "";
  const status =
    workflow.kind !== "state" && workflow.status ? ` status: ${workflow.status}` : "";
  return [
    `%%meta name: ${workflow.title ?? workflow.name}`,
    "%%meta kind: workflow",
    `${WORKFLOW_LEAD}${workflow.name} entity: ${workflow.entity} kind: ${workflow.kind}${trigger}${operation}${status}`,
    ensureDiagram(workflow.diagram, keyword),
  ].join("\n");
}

function splitAtSections(source: string): { preamble: string; sections: string } {
  const lines = source.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i]!.trim();
    if (!trimmed.startsWith(RULE_LEAD) && !trimmed.startsWith(WORKFLOW_LEAD)) continue;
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

function mergeSections(
  source: string,
  sections: {
    rules?: EmlRuleSection[];
    workflows?: EmlWorkflowSection[];
    dictionary?: DictionarySnapshot;
  },
): string {
  const split = splitAtSections(source);
  const preamble = sections.dictionary
    ? applyDictionaryBlock(split.preamble, sections.dictionary)
    : split.preamble;
  const blocks: string[] = [preamble];

  if (sections.rules?.length) {
    blocks.push(banner("Business rules"));
    for (const rule of sections.rules) blocks.push(emitRuleSection(rule));
  }

  if (sections.workflows?.length) {
    blocks.push(banner("Workflows"));
    for (const workflow of sections.workflows) blocks.push(emitWorkflowSection(workflow));
  }

  return `${blocks.filter(Boolean).join("\n\n")}\n`;
}

/* ── Service ────────────────────────────────────────────────────────────── */

@Injectable()
export class ModelSyncService {
  private readonly modelPath = path.resolve(
    process.cwd(),
    "..",
    "definition",
    "model.eml.mmd",
  );

  constructor(@InjectDatabase() private readonly db: Kysely<any>) {}

  /**
   * Re-derive the model's rules and workflow sections from the current DB state
   * and write them back into definition/model.eml.mmd.
   *
   * Called after any admin CRUD on rules or workflow definitions.
   */
  async sync(): Promise<void> {
    try {
      const source = await fs.readFile(this.modelPath, "utf-8");
      const [rules, workflows, dictionary] = await Promise.all([
        this.loadRules(),
        this.loadWorkflows(),
        this.loadDictionary().catch(() => undefined),
      ]);
      const updated = mergeSections(source, { rules, workflows, dictionary });
      await fs.writeFile(this.modelPath, updated, "utf-8");
      getLogger("app").event("app.model_sync.completed", {
        rules: rules.length,
        workflows: workflows.length,
      });
    } catch (err: any) {
      getLogger("app").event("app.model_sync.failed", { reason: err?.message ?? String(err) });
    }
  }

  /**
   * Write only the Application Dictionary back: every dictionary line in the
   * document is replaced by one block at the end of the preamble, and the rules
   * and workflow sections are left exactly as they are. Called after an
   * administrator's change to a column, field, tab, role or setting
   * (ModelSyncInterceptor) — such a change says nothing about rules, so it must
   * not rewrite them.
   */
  async syncDictionary(): Promise<void> {
    try {
      const source = await fs.readFile(this.modelPath, "utf-8");
      const dictionary = await this.loadDictionary();
      const { preamble, sections } = splitAtSections(source);
      const head = applyDictionaryBlock(preamble, dictionary);
      const tail = sections ? tidy(stripDictionaryLines(sections)) : "";
      const updated = `${[head, tail].filter(Boolean).join("\n\n")}\n`;
      if (updated !== source) await fs.writeFile(this.modelPath, updated, "utf-8");
      getLogger("app").event("app.model_sync.completed", { rules: 0, workflows: 0 });
    } catch (err: any) {
      getLogger("app").event("app.model_sync.failed", { reason: err?.message ?? String(err) });
    }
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

  /* ── Load rules from sys_rule_definitions ───────────────────────────── */

  private async loadRules(): Promise<EmlRuleSection[]> {
    const rows = await this.db
      .selectFrom("sys_rule_definitions" as any)
      .select([
        "rule_name",
        "entity_name",
        "operation",
        "jdm_content",
        "title",
        "is_active",
      ] as any[])
      .where("is_active" as any, "=", true)
      .orderBy("entity_name" as any, "asc")
      .orderBy("rule_name" as any, "asc")
      .execute() as any[];

    return rows.map((r) => ({
      name: r.rule_name,
      entity: r.entity_name,
      event: this.operationToEvent(r.operation),
      title: r.title ?? undefined,
      flowchart: this.jdmToFlowchart(r.rule_name, r.jdm_content),
    }));
  }

  /**
   * Map a DB operation (CREATE, UPDATE, DELETE, ALL) to the EML event name
   * the %%rule directive expects (beforeCreate, beforeUpdate, etc.).
   */
  private operationToEvent(operation: string): string {
    switch (operation?.toUpperCase()) {
      case "CREATE":
        return "beforeCreate";
      case "UPDATE":
        return "beforeUpdate";
      case "DELETE":
        return "beforeDelete";
      case "ALL":
        return "any";
      default:
        return "beforeCreate";
    }
  }

  /**
   * Convert JDM content (the JSON decision table the rules engine stores)
   * into a flowchart representation for EML. For round-tripping purposes we
   * embed it as a %%jdm-graph directive inside a placeholder flowchart.
   */
  private jdmToFlowchart(ruleName: string, jdmContent: any): string {
    const content =
      typeof jdmContent === "string" ? jdmContent : JSON.stringify(jdmContent);
    return `flowchart TD\n  Start([Start]) --> End([End])\n  %%jdm-graph ${content}`;
  }

  /* ── Load workflows from sys_workflow_definitions ───────────────────── */

  private async loadWorkflows(): Promise<EmlWorkflowSection[]> {
    const rows = await this.db
      .selectFrom("sys_workflow_definitions" as any)
      .select([
        "id",
        "name",
        "entity_name",
        "operation",
        "bpmn_xml",
        "mermaid_code",
        "kind",
        "trigger_type",
        "is_active",
        "description",
      ] as any[])
      .where("is_active" as any, "=", true)
      .orderBy("entity_name" as any, "asc")
      .orderBy("name" as any, "asc")
      .execute() as any[];

    return rows
      .map((r) => this.rowToWorkflowSection(r))
      .filter((w): w is EmlWorkflowSection => w !== null);
  }

  private rowToWorkflowSection(row: any): EmlWorkflowSection | null {
    const kind = row.kind === "state" ? "state" : "saga";

    // State flows use mermaid_code (stateDiagram-v2)
    if (kind === "state") {
      if (!row.mermaid_code) return null;
      return {
        name: this.toIdentifier(row.name),
        entity: row.entity_name,
        kind: "state",
        title: row.name,
        diagram: row.mermaid_code,
      };
    }

    // Automations use mermaid_code; BPMN workflows use a placeholder
    const diagram = row.mermaid_code
      ? row.mermaid_code
      : `flowchart TD\n  Start([Start]) --> End([End])`;

    // Parse operation for status-bound workflows
    const op = row.operation ?? "UPDATE";
    let operation: "CREATE" | "UPDATE" | "DELETE" | "ALL" | undefined;
    let status: string | undefined;

    if (op.startsWith("ENTER:")) {
      operation = "UPDATE";
      status = op.slice(6).toLowerCase();
    } else if (op.startsWith("TRANSITION:")) {
      operation = "UPDATE";
      status = op.slice(11).toLowerCase();
    } else {
      operation = op as any;
    }

    return {
      name: this.toIdentifier(row.name),
      entity: row.entity_name,
      kind: "saga",
      trigger: row.trigger_type === "rule" ? "rule" : "automatic",
      operation,
      status,
      title: row.name,
      diagram,
    };
  }

  private toIdentifier(name: string): string {
    return name
      .trim()
      .replace(/\s+/g, "_")
      .replace(/[^a-zA-Z0-9_]/g, "")
      .replace(/^_+|_+$/g, "");
  }
}
