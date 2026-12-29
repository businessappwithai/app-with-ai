#!/usr/bin/env bun
/**
 * EML Language Checker
 * ====================
 * Comprehensive validator for APPWITHAI Modeling Language (.mmd) files.
 * Checks every document against appwithai-language.json and the EML spec.
 *
 * Usage:
 *   bun language/checker.ts <file.mmd> [options]
 *
 * Options:
 *   --strict          Treat warnings as errors (exit 1)
 *   --json            Machine-readable JSON output
 *   --no-color        Disable ANSI colour
 *   --no-hint         Suppress inline hints
 *   --summary         Print summary line only (no per-diagnostic detail)
 *   -h, --help        Show this help
 *
 * Exit codes:
 *   0  clean (no errors; warnings allowed unless --strict)
 *   1  one or more errors (or warnings in --strict mode)
 *   2  bad invocation / file not found
 */

import { type ModelHelp, readHelp } from "./help";
import { MANAGED_REPORT_COLUMNS, reportOutputs } from "./report-aliases";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { EmlAttribute, EmlEntity, EmlModel, EmlRule, EmlWorkflow } from "./cli/src/model";
import { stateToken } from "./composer";
import {
  modelHelpSentences,
  modelLabels,
  readTranslations,
  untranslatedHelp,
  untranslatedLabels,
} from "./translations";
import { parseEml } from "./cli/src/parser";
import { caps } from "./cli/src/util";
import { loadLanguageDefinition, stepNodeTypes } from "./index";
import { parseCron } from "./cron";
import { iconId, iconLabel, isKnownIcon, nearestIcon, suggestIcon } from "./icons";
import { parseLogic } from "./field-logic";
import {
  FIELD_PROPERTY_KEYS,
  fieldPropertySpec,
  normalizeObscure,
  parseFieldPropertyLine,
  readFieldProperty,
} from "./field-properties";
import {
  isSecretConfigKey,
  orderClauseProblems,
  parseConfigLine,
  parseEnumValues,
  parseRoleLine,
  parseTabLine,
  readConfigValue,
  readMobileValue,
  readTabValue,
  ROLE_KEYS,
  splitClauses,
  whereClauseProblems,
} from "./dictionary-directives";
import {
  computeOrder,
  formulaResultKind,
  parseFormula,
  parseRollup,
  rollupProblems,
} from "./field-compute";
import { repairQuotedChecks } from "./quoted-check";
import { parseSectionDirectives, sectionsByEntity, UNPLACED_SECTION } from "./sections";
import { findRetiredMoves } from "./move-facts";
import { hasStatementBreak } from "./statement-break";
import {
  LIFECYCLE_DRAFT,
  normalizeEvent,
  REOPEN_EVENT,
  RESERVED_STATE_NAMES,
  stateFieldOf,
} from "./state-field";

// ---------------------------------------------------------------------------
// Diagnostic types
// ---------------------------------------------------------------------------

export type Severity = "error" | "warning" | "info";

export interface Issue {
  severity: Severity;
  code: string;
  message: string;
  /** Source line number (1-based) when known. */
  line?: number;
  /** Short actionable fix suggestion. */
  hint?: string;
  /** Extra context line to show below the message. */
  context?: string;
}

export interface CheckResult {
  issues: Issue[];
  errors: number;
  warnings: number;
  infos: number;
  ok: boolean; // no errors
}

// ---------------------------------------------------------------------------
// ANSI colour helpers
// ---------------------------------------------------------------------------

/**
 * Colour only when a terminal is on the other end.
 *
 * Guarded rather than assumed because this module is imported by the browser
 * bundle, where `process` does not exist and reading `process.stdout` at module
 * scope would throw before a single check could run.
 */
const useColor =
  typeof process !== "undefined" &&
  !process.env?.NO_COLOR &&
  Boolean(process.stdout?.isTTY) &&
  !hasFlag("--no-color");

const c = {
  reset: (s: string) => (useColor ? `\x1b[0m${s}\x1b[0m` : s),
  dim: (s: string) => (useColor ? `\x1b[2m${s}\x1b[0m` : s),
  bold: (s: string) => (useColor ? `\x1b[1m${s}\x1b[0m` : s),
  red: (s: string) => (useColor ? `\x1b[31m${s}\x1b[0m` : s),
  yellow: (s: string) => (useColor ? `\x1b[33m${s}\x1b[0m` : s),
  green: (s: string) => (useColor ? `\x1b[32m${s}\x1b[0m` : s),
  cyan: (s: string) => (useColor ? `\x1b[36m${s}\x1b[0m` : s),
  magenta: (s: string) => (useColor ? `\x1b[35m${s}\x1b[0m` : s),
  blue: (s: string) => (useColor ? `\x1b[34m${s}\x1b[0m` : s),
};

function sevColor(s: Severity): (str: string) => string {
  return s === "error" ? c.red : s === "warning" ? c.yellow : c.cyan;
}

function sevLabel(s: Severity): string {
  return s === "error" ? "error" : s === "warning" ? "warn " : "info ";
}

// ---------------------------------------------------------------------------
// Argument helpers
// ---------------------------------------------------------------------------

function hasFlag(name: string): boolean {
  return typeof process !== "undefined" && (process.argv?.includes(name) ?? false);
}

// ---------------------------------------------------------------------------
// Source line tracking (for accurate line numbers in checks that re-parse raw)
// ---------------------------------------------------------------------------

/**
 * A report's SQL without the references to `column` that another table's alias
 * qualifies. A header adds up a line column of the same name (`l.claimed_amount`
 * over `bus_claim_line l`), and that reads the line's stored column, not the
 * header's computed one.
 */
function withoutOtherTables(sql: string, table: string, column: string): string {
  const own = new Set<string>();
  const others = new Set<string>();
  const sources =
    /\b(?:FROM|JOIN)\s+((?:bus_)?\w+)(?:\s+(?:AS\s+)?(?!(?:WHERE|JOIN|LEFT|RIGHT|INNER|FULL|CROSS|ON|GROUP|ORDER|LIMIT|HAVING|UNION)\b)([A-Za-z_]\w*))?/gi;
  for (const [, source = "", alias] of sql.matchAll(sources)) {
    const name = source.toLowerCase();
    (name === table || name === `bus_${table}` ? own : others).add(alias ?? source);
  }
  let rest = sql;
  for (const alias of others) {
    if (!own.has(alias)) rest = rest.replace(new RegExp(`\\b${alias}\\.${column}\\b`, "g"), "");
  }
  return rest;
}

/** A move's name that says nothing about what is done (EML429). */
const GENERIC_EVENTS = new Set([
  "advance",
  "next",
  "proceed",
  "step",
  "move",
  "transition",
  "change",
  "update",
]);

/** States that record that something did not come off (EML440, EML442). */
const FAILED_OUTCOMES = new Set([
  "cancelled",
  "canceled",
  "rejected",
  "refused",
  "declined",
  "denied",
  "withdrawn",
  "no_show",
  "void",
  "voided",
  "abandoned",
  "lost",
  "failed",
  "expired",
  "terminated",
]);

/** States in which the work has been done (EML441). */
const FINISHED_STATES = new Set([
  "completed",
  "complete",
  "fulfilled",
  "discharged",
  "finished",
  "delivered",
]);

/** States that say the work never happened (EML441). */
const NEVER_HAPPENED = new Set(["cancelled", "canceled", "no_show", "abandoned"]);

/** States a record is meant to get to (EML442). */
const SUCCESS_STATES = new Set([
  ...FINISHED_STATES,
  "approved",
  "accepted",
  "paid",
  "closed",
  "received",
  "settled",
  "resolved",
  "converted",
  "won",
]);

/** States of a thing waiting to be used, which it goes back to (EML443). */
const FREE_STATES = new Set(["available", "vacant", "free", "idle"]);

/** The fewest words a help text is worked from, by what it explains (EML645-EML648). */
export const HELP_WORDS = { application: 150, window: 100, tab: 60, field: 30 } as const;

class SourceIndex {
  private lines: string[];

  constructor(source: string) {
    this.lines = source.split("\n");
  }

  /** The whole document, as the lines were split. */
  text(): string {
    return this.lines.join("\n");
  }

  /** Find the 1-based line number of the first occurrence of a pattern. */
  findLine(pattern: string | RegExp, startLine = 1): number | undefined {
    for (let i = startLine - 1; i < this.lines.length; i++) {
      const line = this.lines[i]!;
      if (typeof pattern === "string" ? line.includes(pattern) : pattern.test(line)) {
        return i + 1;
      }
    }
    return undefined;
  }

  /** Return the text of a line (1-based). */
  getLine(n: number): string {
    return this.lines[n - 1] ?? "";
  }

  /** Lines containing a token, returning {lineNo, text} pairs. */
  findAll(pattern: string | RegExp): Array<{ lineNo: number; text: string }> {
    const results: Array<{ lineNo: number; text: string }> = [];
    for (let i = 0; i < this.lines.length; i++) {
      const text = this.lines[i]!;
      if (typeof pattern === "string" ? text.includes(pattern) : pattern.test(text)) {
        results.push({ lineNo: i + 1, text });
      }
    }
    return results;
  }
}

// ---------------------------------------------------------------------------
// Foreign key naming
// ---------------------------------------------------------------------------

/**
 * FK column names that carry no suffix but still name a person by role.
 * Mirrors `foreignKeys.personRoleColumns.names` in appwithai-language.json.
 */
/**
 * Column names the generator and the state machines both treat as the record's
 * lifecycle. A `kind: state` workflow tracks one of these (EML500), and the
 * Application Dictionary gives it a List reference only when a %%field binds it
 * to an enum (EML146).
 */
export const LIFECYCLE_COLUMN_NAMES = new Set(["status", "state", "stage"]);

/**
 * Column names every generated table already carries.
 *
 * The key, the optimistic-lock counter, the audit pair and the soft-delete
 * pair are the generator's, in both stacks, whether or not a model mentions
 * them. A model that declares one gets EML103 — see the check for what used to
 * happen when it did.
 */
export const MANAGED_COLUMN_NAMES = new Set([
  "version",
  "created_at",
  "updated_at",
  "created_by",
  "updated_by",
  "deleted_at",
  "deleted_by",
]);

/* -------------------------------------------------------------------------- */
/*  The automation dialect                                                     */
/*                                                                             */
/*  A constrained profile of the saga form, and the shape the automation        */
/*  builder in every running application writes. It differs in three ways: the  */
/*  workflow is named with `%%workflow name:`, the entity comes from `%%hook`,   */
/*  and a step is spread over several lines with its type behind a `type:` key. */
/*                                                                             */
/*  These mirror packages/generator/src/workflows/steps.ts, which does the same  */
/*  translation for the compiler. They are duplicated rather than imported       */
/*  because language/ is bundled standalone into website/html/checker.js and cannot      */
/*  reach into packages/ — the same reason PROP_SPLIT exists three times. If      */
/*  one changes, change the others: a checker and a compiler that disagree       */
/*  about a directive is worse than either being wrong alone.                    */
/* -------------------------------------------------------------------------- */

/** `%%workflow name: <name>` — an automation, whose entity comes from %%hook. */
const AUTOMATION_WORKFLOW = /^%%workflow\s+name:\s*\S/;

/** `%%step <nodeId> type: <StepType> [as: <name>]` — the type line. */
const AUTO_TYPE_DIRECTIVE = /^%%step\s+([A-Za-z_]\w*)\s+type:\s*([A-Za-z]\w*)\s*(.*)$/;

/** `%%step <nodeId> <key>: <value>` — one property of an automation step. */
const AUTO_PROP_DIRECTIVE = /^%%step\s+([A-Za-z_]\w*)\s+([A-Za-z_]\w*):\s*(.*)$/;

/**
 * Rewrite automation property names as the saga names the contracts are written
 * in, so every check downstream sees one vocabulary.
 *
 * Mirrors `sagaPropsFromAutomation` in packages/generator/src/workflows/steps.ts.
 * `{{name}}` is how an automation references an earlier step's result; a saga
 * spells the same thing as a bare `source:`/`targetSource:`, so the braces are
 * unwrapped rather than checked as a literal value.
 */
function sagaPropsFromAutomation(
  type: string,
  props: Record<string, string>
): Record<string, string> {
  const out: Record<string, string> = { ...props };
  /** `{{x}}` -> `x`, anything else -> null. */
  const ref = (value?: string): string | null =>
    value?.trim().match(/^\{\{\s*([^}]+?)\s*\}\}$/)?.[1] ?? null;
  const move = (from: string, to: string) => {
    const value = out[from];
    if (value !== undefined && out[to] === undefined) out[to] = value;
    delete out[from];
  };

  if (type === "Decision") {
    move("ruleTable", "rule");
    move("table", "decisionTable");
    delete out.inputs;
  } else if (type === "CreateEntity") {
    move("values", "fields");
  } else if (type === "UpdateEntity" || type === "DeleteEntity") {
    const target = ref(out.target);
    if (target) {
      out.targetSource = out.targetSource ?? target;
      delete out.target;
    } else move("target", "targetField");

    const value = ref(out.value);
    if (value) {
      out.source = out.source ?? value;
      delete out.value;
    }
  } else if (type === "Formula") {
    move("as", "target");
    const left = ref(out.left);
    if (left) out.source = out.source ?? left;
    else if (out.left !== undefined) out.value = out.value ?? out.left;
    delete out.left;
    move("right", "operand");
  } else if (type === "REST") {
    move("body", "bodyTemplate");
  }

  return out;
}

/** Pages the generated frontend owns, by route name. An entity may not take one. */
const RESERVED_PAGE_NAMES = new Set(["admin", "api", "auth", "dashboard", "index", "login"]);

const PERSON_ROLE_COLUMN_NAMES = new Set([
  "assigned_to",
  "author_id",
  "lab_manager_id",
  "manager_id",
  "owner_id",
  "pi_id",
  "remediation_owner",
  "remediation_owner_id",
  "user_id",
]);

/**
 * Whether an FK column names a person by the role they played rather than by
 * entity — `reported_by_id`, `pi_id`, `assigned_to`. These resolve to the user
 * entity, not to a table derived from the column name: there is no
 * `bus_reported_by`.
 */
export function isPersonRoleColumn(columnName: string): boolean {
  return (
    columnName.endsWith("_by") ||
    columnName.endsWith("_by_id") ||
    PERSON_ROLE_COLUMN_NAMES.has(columnName)
  );
}

/** A literal for use inside a constructed RegExp. */
function escapeRe(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Whether a column name is one the generator can resolve to a table at all.
 *
 * This mirrors isForeignKeyColumnName() in
 * packages/core/src/types/bus-entity.types.ts, which decides TABLE_DIRECT. The
 * language tools build standalone (tsconfig.language.json) and do not import the
 * workspace packages, so the rule is repeated here rather than imported; if one
 * changes, the other has to change with it or the checker starts describing a
 * dictionary the generator does not produce.
 */
export function isForeignKeyColumnName(columnName: string): boolean {
  return columnName.endsWith("_id") || columnName.endsWith("_by");
}

// ---------------------------------------------------------------------------
// Check engine
// ---------------------------------------------------------------------------

/** What a `%%guard` in a saga may ask; the runtimes and the automation builder read the same ten. */
const SAGA_GUARD_OPERATORS = [
  "eq",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
  "contains",
  "startsWith",
  "isEmpty",
  "isNotEmpty",
];

/**
 * The reporting minimums, per declared `%%rbac` role (EML298, EML299).
 *
 * Reporting is mandatory and covers the whole domain: 50 charted `%%report`
 * directives a role can run — one is a report and a chart — and 10 dashboards of
 * its own, each holding at least DASHBOARD_MIN_REPORTS of those reports so that
 * ten one-report dashboards cannot stand in for ten.
 */
const REPORTS_PER_ROLE = 50;
const DASHBOARDS_PER_ROLE = 10;
const DASHBOARD_MIN_REPORTS = 3;

class CheckEngine {
  private issues: Issue[] = [];
  /**
   * `Entity.field=value` for every value a saga's UpdateEntity step writes.
   * Filled by checkStepDirectives and read by EML508, which asks whether every
   * state a saga writes is one its entity's machine draws.
   */
  private sagaWrites = new Set<string>();
  /** Every fixed value a step or a rule writes into a column, for EML518. */
  private fixedWrites: Array<{
    what: string;
    line: number;
    trigger: string;
    entity: string;
    column: string;
    value: string;
  }> = [];
  private src: SourceIndex;
  private def = loadLanguageDefinition();
  private validHookTypes: Set<string>;
  private validCardinalities: Set<string>;
  private validModifiers = new Set(["PK", "FK", "UK", "UNIQUE", "OPTIONAL", "NULL"]);
  private validEntityKeys = new Set([
    "audited",
    "softDelete",
    "prefix",
    "label",
    "icon",
    /* `help` and its synonym `description` are compiled: the parser hangs the
       text on the entity and it becomes sys_table.description, which the
       dictionary and the entity's screen both show. */
    "help",
    "description",
    /* `parent` is compiled too, and it is the one key that changes the shape of
       the application rather than its text: the entity becomes a line item of
       the one it names — no window, no dashboard card, a tab inside its
       parent's window linked on the foreign key it already declared. */
    "parent",
    /* `identifier` names the columns a record is called by — its display value,
       compiled to sys_column.is_identifier. Checked by EML163-EML165. */
    "identifier",
    /* `mobile` switches the record type on in the phone app, compiled to
       sys_window.is_mobile. Checked by EML166 and EML167. */
    "mobile",
    /* `stateless` says a status, state or stage column is not a state the records move
       through, and why. Checked by EML246. */
    "stateless",
  ]);
  private validFieldKeys = new Set([
    "enum",
    "ui",
    "default",
    "min",
    "max",
    "help",
    "format",
    "display",
    "readonly",
    "mandatory",
    /* Computed fields — drawn on the screen, never stored. Checked by
       EML180-EML197; language/field-compute.ts is the one reading. */
    "rollup",
    "calculated",
    /* Field properties — language/field-properties.ts is the one reading;
       checked by EML600-EML607. `unique` is accepted only to be rewritten as
       the %%index it means (EML606). */
    ...FIELD_PROPERTY_KEYS,
    "unique",
  ]);
  private validMetaKeys = new Set([
    "name",
    "kind",
    "version",
    "entity",
    "stack",
    "description",
    "help",
    "languages",
  ]);
  private validWorkflowKinds = new Set(["hook", "state", "saga"]);
  private validTriggerSources = /^(cron:|webhook:|message:)/;
  // role:name1|name2 or role:name1|role:name2 are both valid per spec
  private validRoleExpr = /^role:[A-Za-z][A-Za-z0-9_]*(\|(?:role:)?[A-Za-z][A-Za-z0-9_]*)*$/;
  private identRe = /^[A-Za-z][A-Za-z0-9_]*$/;
  private slugRe = /^[a-z][a-z0-9_]*$/;

  constructor(
    private model: EmlModel,
    source: string
  ) {
    this.src = new SourceIndex(source);
    this.validHookTypes = new Set(this.def.hooks.types.map((h) => h.type));
    this.validCardinalities = new Set(this.def.cardinalities.map.map((c) => c.operator));
  }

  private add(issue: Issue): void {
    this.issues.push(issue);
  }

  private error(
    code: string,
    message: string,
    opts: Partial<Omit<Issue, "severity" | "code" | "message">> = {}
  ): void {
    this.add({ severity: "error", code, message, ...opts });
  }

  /**
   * The enum bound to an entity's lifecycle column — `status`, else `state`, else
   * `stage`, as `state-field.ts` chooses it — by `%%field <E>.<c> enum: <Enum>`.
   */
  private boundLifecycleEnum(entityName: string): string | undefined {
    const entity = this.model.entities.find((e) => e.name === entityName);
    const column = ["status", "state", "stage"].find((c) =>
      entity?.attributes.some((a) => a.name === c)
    );
    if (!column) return undefined;
    for (const { text } of this.src.findAll(/^\s*%%field\s+\w+\.\w+\s+enum\s*:/)) {
      const m = text.trim().match(/^%%field\s+(\w+)\.(\w+)\s+enum\s*:\s*(\w+)/);
      if (m?.[1] === entityName && m[2] === column) return m[3];
    }
    return undefined;
  }

  private warn(
    code: string,
    message: string,
    opts: Partial<Omit<Issue, "severity" | "code" | "message">> = {}
  ): void {
    this.add({ severity: "warning", code, message, ...opts });
  }

  private info(
    code: string,
    message: string,
    opts: Partial<Omit<Issue, "severity" | "code" | "message">> = {}
  ): void {
    this.add({ severity: "info", code, message, ...opts });
  }

  // -------------------------------------------------------------------------
  // Run all checks
  // -------------------------------------------------------------------------

  run(): CheckResult {
    // Surface parse-time diagnostics from the parser
    for (const d of this.model.diagnostics) {
      this.add({
        severity: d.severity === "info" ? "info" : d.severity,
        code: d.code,
        message: d.message,
        line: d.line,
      });
    }

    this.checkDocument();
    this.checkEntities();
    this.checkRelationships();
    this.checkEnums();
    this.checkFieldDirectives();
    this.checkIndexDirectives();
    this.checkEntityDirectives();
    this.checkDisplayValues();
    this.checkCategoryDirectives();
    this.checkLineItems();
    this.checkHelpText();
    this.checkIcons();
    this.checkSectionDirectives();
    this.checkHooks();
    this.checkAutomationTriggers();
    this.checkGuards();
    this.checkRbac();
    this.checkTriggers();
    this.checkWorkflowDirectives();
    this.checkStateFlows();
    this.checkStepDirectives();
    this.checkActionDirectives();
    this.checkGraphCells();
    this.checkTabDirectives();
    this.checkEnumLabels();
    this.checkRoleDirectives();
    this.checkConfigDirectives();
    this.checkTranslations();
    this.checkReportDirectives();
    this.checkDashboardDirectives();
    this.checkReportingCoverage();
    this.checkRuleDirectives();
    this.checkRules();
    this.checkWorkflows();
    this.checkCrossDocument();

    const errors = this.issues.filter((i) => i.severity === "error").length;
    const warnings = this.issues.filter((i) => i.severity === "warning").length;
    const infos = this.issues.filter((i) => i.severity === "info").length;
    return { issues: this.issues, errors, warnings, infos, ok: errors === 0 };
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------

  /** Convert an entity name (PascalCase) to the expected FK column name. */
  private entityToFkName(entityName: string): string {
    const snake = entityName
      .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
      .toLowerCase()
      .replace(/^bus_/, "");
    return `${snake}_id`;
  }

  /** Convert a FK column name back to the candidate parent entity name. */
  private fkToEntityName(fkAttr: string): string {
    if (isPersonRoleColumn(fkAttr)) return this.personEntity();
    const base = fkAttr.slice(0, -3); // strip _id
    return base.replace(/(^|_)([a-z])/g, (_, _sep, ch) => ch.toUpperCase());
  }

  private personEntity(): string {
    const names = new Set(this.model.entities.map((e) => e.name));
    if (names.has("User")) return "User";
    if (names.has("Staff")) return "Staff";
    if (names.has("Employee")) return "Employee";
    return "User";
  }

  // -------------------------------------------------------------------------
  // EML001-EML009: Document-level checks
  // -------------------------------------------------------------------------

  private checkDocument(): void {
    const { meta } = this.model;

    if (!meta.name) {
      this.warn("EML001", "Missing document name.", {
        hint: "Add  %%meta name: <YourModelName>  before the first section.",
      });
    }

    if (meta.kind && !["erd", "rules", "workflow"].includes(meta.kind)) {
      this.warn("EML002", `Unknown %%meta kind: "${meta.kind}".`, {
        hint: "Valid values: erd, rules, workflow",
        line: this.src.findLine(`%%meta kind: ${meta.kind}`),
      });
    }

    if (meta.stack && !["tanstack-start-nestjs", "openui5-odatav4"].includes(meta.stack)) {
      this.warn("EML003", `Unknown %%meta stack: "${meta.stack}".`, {
        hint: "Valid values: tanstack-start-nestjs, openui5-odatav4",
        line: this.src.findLine(`%%meta stack:`),
      });
    }

    // EML005: Unknown or malformed %%meta key.
    //
    // Nothing validated these, so a misspelt key was accepted in silence — and
    // because the value then never reached the model, the failure surfaced
    // later as a missing name or kind, with nothing pointing at the typo that
    // caused it.
    for (const { lineNo, text } of this.src.findAll(/^\s*%%meta\b/)) {
      const m = text.trim().match(/^%%meta\s+([A-Za-z_]\w*)\s*:\s*(.*)$/);
      if (!m) {
        this.error("EML005", `Invalid %%meta syntax: "${text.trim()}"`, {
          line: lineNo,
          hint: "Syntax: %%meta <key>: <value>",
          context: text.trim(),
        });
        continue;
      }
      const [key] = caps(m, 2);
      if (!this.validMetaKeys.has(key)) {
        this.warn("EML005", `Unknown %%meta key "${key}".`, {
          line: lineNo,
          hint: `Known keys: ${[...this.validMetaKeys].join(", ")}.`,
        });
      }
    }

    if (
      this.model.entities.length === 0 &&
      this.model.rules.length === 0 &&
      this.model.workflows.length === 0
    ) {
      this.error("EML004", "Empty document: no entities, rules, or workflows found.", {
        hint: "Add an erDiagram section with at least one entity block.",
      });
    }
  }

  // -------------------------------------------------------------------------
  // EML100-EML119: Entity checks
  // -------------------------------------------------------------------------

  private checkEntities(): void {
    const seenNames = new Map<string, number>(); // name → first occurrence line

    for (const entity of this.model.entities) {
      const entityLine = this.src.findLine(new RegExp(`^\\s*${entity.name}\\s*\\{`));

      // EML100: Entity name must be a valid identifier
      if (!this.identRe.test(entity.name)) {
        this.error(
          "EML100",
          `Invalid entity name "${entity.name}": must match ^[A-Za-z][A-Za-z0-9_]*$.`,
          {
            line: entityLine,
            hint: "Use PascalCase for entity names (e.g. CustomerOrder).",
          }
        );
      }

      // EML101: Unique entity names
      const prev = seenNames.get(entity.name);
      if (prev !== undefined) {
        this.error("EML101", `Duplicate entity declaration "${entity.name}".`, {
          line: entityLine,
          hint: `First declared on line ${prev}. Merge both blocks into one.`,
        });
      } else {
        seenNames.set(entity.name, entityLine ?? 0);
      }

      // EML102: At least one attribute
      if (entity.attributes.length === 0) {
        this.warn("EML102", `Entity "${entity.name}" has no attributes.`, {
          line: entityLine,
          hint: "The generator will auto-add  string id PK  if no id is present.",
        });
      }

      // EML516: an entity named like one of the application's own pages. The generator
      // writes each entity's list page to a route named after it, so `Dashboard` replaces the
      // application's home dashboard (the page that shows every category) with that entity's
      // grid, and `Login`, `Admin`, `Api` and `Auth` replace sign-in, administration and the
      // proxy routes. The application still builds and runs; it just has no way in.
      if (RESERVED_PAGE_NAMES.has(entity.name.toLowerCase())) {
        this.warn(
          "EML516",
          `Entity "${entity.name}" is named like a page of the generated application (/${entity.name.toLowerCase()}), and its list page would replace that page.`,
          {
            line: entityLine,
            hint: `Rename it (for example Institution${entity.name}) and the columns that point at it (institution_${entity.name.toLowerCase()}_id). The reserved names are ${[...RESERVED_PAGE_NAMES].join(", ")}.`,
          }
        );
      }

      this.checkAttributes(entity, entityLine);
    }
  }

  private checkAttributes(entity: EmlEntity, entityLine?: number): void {
    const declaredEntityNames = new Set(this.model.entities.map((e) => e.name));
    const seenAttrNames = new Map<string, number>();
    /* Where each name was last found, so a column declared twice reports two
       different lines. Searching from the entity every time returned the first
       occurrence for both, which sent the reader — and the fixer — to the line
       that was fine and left the duplicate in place. */
    const lastLineByName = new Map<string, number>();
    let pkCount = 0;

    for (const attr of entity.attributes) {
      const searchFrom = lastLineByName.has(attr.name)
        ? (lastLineByName.get(attr.name) as number) + 1
        : entityLine;
      const attrLine =
        this.src.findLine(new RegExp(`\\b${attr.name}\\b`), searchFrom) ??
        this.src.findLine(new RegExp(`\\b${attr.name}\\b`), entityLine);
      if (attrLine !== undefined) lastLineByName.set(attr.name, attrLine);

      // EML110: Attribute name format
      if (!this.identRe.test(attr.name)) {
        this.error(
          "EML110",
          `Invalid attribute name "${entity.name}.${attr.name}": must match ^[A-Za-z][A-Za-z0-9_]*$.`,
          {
            line: attrLine,
            hint: "Use snake_case for attribute names (e.g. first_name, order_id).",
          }
        );
      }

      // EML111: Attribute name style recommendation
      if (
        this.identRe.test(attr.name) &&
        !this.slugRe.test(attr.name) &&
        attr.name !== attr.name.toUpperCase()
      ) {
        this.info("EML111", `Attribute "${entity.name}.${attr.name}" is not snake_case.`, {
          line: attrLine,
          hint: "snake_case is recommended for attribute names per the EML spec.",
        });
      }

      // EML112: Duplicate attribute names
      if (seenAttrNames.has(attr.name)) {
        this.warn("EML112", `Duplicate attribute "${entity.name}.${attr.name}".`, {
          line: attrLine,
          hint: `First occurrence on line ${seenAttrNames.get(attr.name)}. Remove the duplicate.`,
        });
      } else {
        seenAttrNames.set(attr.name, attrLine ?? 0);
      }

      // EML113: Multiple primary keys
      if (attr.isPrimaryKey) {
        pkCount++;
        if (pkCount > 1) {
          this.error(
            "EML113",
            `Entity "${entity.name}" declares more than one PK (found "${attr.name}").`,
            {
              line: attrLine,
              hint: "Each entity may have exactly one primary key. Remove the extra PK modifier.",
            }
          );
        }
      }

      // EML104: the record's own key marked FK. The key names this record and
      // references nothing; marked FK, the generator keeps it as an optional,
      // unique column pointing back at the entity itself, beside the uuid `id` it
      // adds, and every form offers it as a lookup of existing records.
      if (attr.isPrimaryKey && attr.isForeignKey) {
        this.warn(
          "EML104",
          `"${entity.name}.${attr.name}" is the primary key and is also marked FK.`,
          {
            line: attrLine,
            hint: `A key references nothing. Declare  string id PK  — other entities still reach ${entity.name} through ${this.entityToFkName(entity.name)} FK and the relationship line.`,
          }
        );
      }

      // EML126: a required reference to the entity's own table. The first record
      // has nothing to point at, so a required one can never be saved.
      if (
        attr.isForeignKey &&
        !attr.isPrimaryKey &&
        attr.required &&
        (attr.name === this.entityToFkName(entity.name) || attr.name === "parent_id")
      ) {
        this.warn(
          "EML126",
          `"${entity.name}.${attr.name}" is a required reference to ${entity.name} itself, so the first ${entity.name} can never be saved.`,
          {
            line: attrLine,
            hint: `Mark it OPTIONAL — empty at the top of the hierarchy:  string ${attr.name} FK OPTIONAL`,
          }
        );
      }

      // EML114: FK naming convention. The generator derives an FK's target from
      // the column name alone, so a name that does not end in _id resolves to
      // nothing and the column degrades to a plain string — the raw UUID renders
      // in grids and forms with no lookup.
      if (attr.isForeignKey && !attr.name.endsWith("_id")) {
        const isPersonRole = attr.name.endsWith("_by");
        this.warn("EML114", `Foreign key "${entity.name}.${attr.name}" does not end with "_id".`, {
          line: attrLine,
          hint: isPersonRole
            ? `Rename to "${attr.name}_id" — a _by column names a person by role, so it resolves to the user entity. Run  bun language/fixer.ts  to apply this automatically.`
            : `Convention: rename to "${attr.name}_id" so the generator can derive the referenced table. Run  bun language/fixer.ts  to apply this automatically.`,
        });
      }

      // EML119: A column shaped like a reference that nobody marked FK.
      //
      // attributeReferenceId() (packages/core/src/types/bus-entity.types.ts)
      // gives TABLE_DIRECT only when the attribute is BOTH isForeignKey and
      // named _id/_by. Drop the modifier and the Application Dictionary records
      // the column as a plain String: the generated form renders the raw uuid in
      // a text box instead of a lookup on the parent table, and nothing else in
      // the language notices — the column parses, the relationship line can even
      // be there, and the model checks clean.
      //
      // Only fires when the name resolves to an entity this document declares,
      // so an `external_id` or a `tax_id` that points at nothing stays quiet.
      if (!attr.isForeignKey && !attr.isPrimaryKey && isForeignKeyColumnName(attr.name)) {
        const target = this.fkToEntityName(attr.name);
        if (declaredEntityNames.has(target) && attr.name !== entity.primaryKey) {
          this.warn(
            "EML119",
            `Column "${entity.name}.${attr.name}" looks like a reference to "${target}" but is not marked FK.`,
            {
              line: attrLine,
              hint: `Add FK:  ${attr.rawType ?? "string"} ${attr.name} FK. Without it the Application Dictionary records the column as String and the form shows the raw id instead of a "${target}" lookup.`,
            }
          );
        }
      }

      // EML103: A column the generator manages, declared in the model.
      //
      // Every generated table carries `id`, `version`, the audit pair and the
      // soft-delete pair whether or not the model asks for them. Declaring one
      // is redundant, and until the generator learned to drop the duplicate it
      // was fatal: PostgreSQL refuses a CREATE TABLE that names a column twice,
      // so the application failed to open with `column "created_at" specified
      // more than once` — a message that says nothing about which model line
      // caused it.
      if (MANAGED_COLUMN_NAMES.has(attr.name.toLowerCase()) && !attr.isPrimaryKey) {
        this.warn("EML103", `Column "${entity.name}.${attr.name}" is added by the generator.`, {
          line: attrLine,
          hint: `Every table carries ${[...MANAGED_COLUMN_NAMES].join(", ")} already. Delete the line: the generator's own definition is used, and yours is ignored.`,
        });
      }

      // EML115: Unknown raw type (falls back to string)
      const def = this.def;
      const rawBase = attr.rawType?.replace(/\(\d+\)/, "").toLowerCase();
      if (rawBase && rawBase !== "string" && !(rawBase in def.types.map)) {
        this.warn(
          "EML115",
          `Unknown type "${attr.rawType}" on "${entity.name}.${attr.name}"; mapped to "string".`,
          {
            line: attrLine,
            hint: `Valid types: ${def.types.canonical.join(", ")} (plus aliases listed in appwithai-language.json).`,
          }
        );
      }

      // EML116: PK should not be OPTIONAL (check raw source — parser sets required:false for all PKs by design)
      if (attr.isPrimaryKey && attrLine) {
        const rawLine = this.src.getLine(attrLine).toUpperCase();
        if (
          rawLine.includes("OPTIONAL") ||
          rawLine.includes(" NULL ") ||
          rawLine.endsWith(" NULL")
        ) {
          this.error("EML116", `Primary key "${entity.name}.${attr.name}" is marked OPTIONAL.`, {
            line: attrLine,
            hint: "Remove OPTIONAL from the PK attribute — primary keys are always required.",
          });
        }
      }

      // EML118: Unknown attribute modifier.
      //
      // Nothing checked these, and a dropped modifier is silent by
      // construction: the parser reads the tokens it knows and ignores the
      // rest, so `string email UNQIUE` yields a column that is simply not
      // unique. The typo is invisible in the rendered diagram too, because
      // Mermaid draws the token either way.
      //
      // A quoted trailing string is legal Mermaid and is read as the
      // attribute's description, so it is stripped before the tokens are
      // judged.
      if (attrLine !== undefined) {
        const raw = this.src
          .getLine(attrLine)
          .trim()
          .replace(/"[^"]*"\s*$/, "");
        for (const token of raw.split(/\s+/).slice(2)) {
          const upper = token.toUpperCase();
          if (!upper || this.validModifiers.has(upper)) continue;
          this.warn(
            "EML118",
            `Unknown modifier "${token}" on "${entity.name}.${attr.name}" — it will be ignored.`,
            {
              line: attrLine,
              hint: `Known modifiers: ${[...this.validModifiers].join(", ")}. Use a quoted string for a description.`,
              context: raw,
            }
          );
        }
      }
    }

    // EML117: No primary key
    if (pkCount === 0 && entity.attributes.length > 0) {
      this.warn("EML117", `Entity "${entity.name}" has no primary key (PK modifier).`, {
        line: entityLine,
        hint: "Add  string id PK  as the first attribute or mark one existing attribute with PK.",
      });
    }
  }

  // -------------------------------------------------------------------------
  // EML120-EML129: Relationship checks
  // -------------------------------------------------------------------------

  private checkRelationships(): void {
    const entityNames = new Set(this.model.entities.map((e) => e.name));
    const seenRels = new Map<string, number>(); // "A|op|B" → lineNo

    for (const rel of this.model.relationships) {
      const relLine = this.src.findLine(new RegExp(`\\b${rel.source}\\b.+\\b${rel.target}\\b`));

      // EML120: Source entity must exist
      if (!entityNames.has(rel.source)) {
        this.error("EML120", `Relationship references undeclared entity "${rel.source}".`, {
          line: relLine,
          hint: `Add an entity block for "${rel.source}" in the erDiagram section.`,
        });
      }

      // EML121: Target entity must exist
      if (!entityNames.has(rel.target)) {
        this.error("EML121", `Relationship references undeclared entity "${rel.target}".`, {
          line: relLine,
          hint: `Add an entity block for "${rel.target}" in the erDiagram section.`,
        });
      }

      // EML122: Cardinality operator is valid
      if (rel.operator && !this.validCardinalities.has(rel.operator)) {
        this.error(
          "EML122",
          `Unknown cardinality operator "${rel.operator}" between "${rel.source}" and "${rel.target}".`,
          {
            line: relLine,
            hint: `Valid operators: ${[...this.validCardinalities].join("  ")}.`,
          }
        );
      }

      // EML123: Self-referential relationship (info only)
      if (rel.source === rel.target) {
        this.info("EML123", `Self-referential relationship on "${rel.source}".`, {
          line: relLine,
          hint: "Self-references are valid (e.g. Category ||--o{ Category). Ensure parent_id is modelled.",
        });
      }

      // EML124: Duplicate relationship
      const key = `${rel.source}|${rel.operator}|${rel.target}`;
      if (seenRels.has(key)) {
        this.warn(
          "EML124",
          `Duplicate relationship: "${rel.source}" ${rel.operator} "${rel.target}".`,
          {
            line: relLine,
            hint: `First declared on line ${seenRels.get(key)}. Remove the duplicate.`,
          }
        );
      } else {
        seenRels.set(key, relLine ?? 0);
      }

      // EML125: FK attribute exists in many-side entity (FK is named after the ONE-side entity)
      if (
        (rel.cardinality === "manyToOne" || rel.cardinality === "oneToMany") &&
        entityNames.has(rel.source) &&
        entityNames.has(rel.target)
      ) {
        const manySideName = rel.cardinality === "manyToOne" ? rel.source : rel.target;
        const oneSideName = rel.cardinality === "manyToOne" ? rel.target : rel.source;
        const manySide = this.model.entities.find((e) => e.name === manySideName);
        if (manySide && manySide.attributes.length > 0) {
          const expectedFk = this.entityToFkName(oneSideName);
          const fkExists = manySide.attributes.some((a) => a.isForeignKey || a.name === expectedFk);
          if (!fkExists) {
            this.info(
              "EML125",
              `No FK attribute found in "${manySideName}" for relationship to "${oneSideName}".`,
              {
                line: relLine,
                hint: `Add  string ${expectedFk} FK  to "${manySideName}".`,
              }
            );
          }
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // EML130-EML139: Enum checks
  // -------------------------------------------------------------------------

  private checkEnums(): void {
    const seenEnumNames = new Map<string, number>();

    for (const em of this.model.enums) {
      const enumLine = this.src.findLine(new RegExp(`%%enum\\s+${em.name}\\s*:`));

      // EML130: Enum name format
      if (!this.identRe.test(em.name)) {
        this.error(
          "EML130",
          `Invalid enum name "${em.name}": must match ^[A-Za-z][A-Za-z0-9_]*$.`,
          {
            line: enumLine,
            hint: "Use PascalCase for enum names (e.g. OrderStatus).",
          }
        );
      }

      // EML131: Duplicate enum name
      if (seenEnumNames.has(em.name)) {
        this.warn("EML131", `Duplicate enum declaration "%%enum ${em.name}".`, {
          line: enumLine,
          hint: `First declared on line ${seenEnumNames.get(em.name)}. Merge values into one %%enum directive.`,
        });
      } else {
        seenEnumNames.set(em.name, enumLine ?? 0);
      }

      // EML132: Enum must have at least one value
      if (em.values.length === 0) {
        this.error("EML132", `Enum "${em.name}" has no values.`, {
          line: enumLine,
          hint: `Syntax: %%enum ${em.name}: value1, value2, value3`,
        });
      }

      // EML133: Duplicate enum values
      const seenValues = new Set<string>();
      for (const v of em.values) {
        if (seenValues.has(v)) {
          this.warn("EML133", `Duplicate value "${v}" in enum "${em.name}".`, {
            line: enumLine,
            hint: "Remove the duplicate value.",
          });
        }
        seenValues.add(v);
      }

      // EML134: Enum values should be slug-like (warn)
      for (const v of em.values) {
        if (!/^[A-Za-z0-9_-]+$/.test(v)) {
          this.warn("EML134", `Enum "${em.name}" value "${v}" contains special characters.`, {
            line: enumLine,
            hint: "Use alphanumeric, underscore, or hyphen values for safe serialization.",
          });
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // EML140-EML149: %%field directive checks
  // -------------------------------------------------------------------------

  /**
   * `%%field <E>.<c> display: | readonly: | mandatory: <logic>` — Compiere's
   * Display, Read Only and Mandatory Logic. language/field-logic.ts is the one
   * reading of the syntax; the generated form and API evaluate with a copy of it.
   */
  private checkFieldLogic(
    entityName: string,
    attrName: string,
    key: string,
    expression: string,
    lineNo: number
  ): void {
    const parsed = parseLogic(expression);
    if (!parsed.ok) {
      this.error(
        "EML156",
        `%%field ${entityName}.${attrName} ${key}: does not parse — ${parsed.error}`,
        {
          line: lineNo,
          hint: "Write Compiere logic: @column@=value, @column@!value (not equal), >, <, >=, <=, joined by & and | and read left to right. A Yes/No column is Y or N; an empty value is ''.",
          context: expression,
        }
      );
      return;
    }
    const entity = this.model.entities.find((candidate) => candidate.name === entityName);
    if (!entity) return;
    const columns = new Set(entity.attributes.map((attribute) => attribute.name));
    for (const variable of parsed.logic.variables) {
      if (!columns.has(variable)) {
        this.error(
          "EML157",
          `%%field ${entityName}.${attrName} ${key}: reads @${variable}@, which ${entityName} does not declare.`,
          {
            line: lineNo,
            hint: `Field logic reads the record being edited, so it can name only ${entityName}'s own columns: ${[...columns].join(", ")}.`,
          }
        );
      }
    }
    if (key === "display" && parsed.logic.variables.includes(attrName)) {
      this.warn("EML158", `%%field ${entityName}.${attrName} display: depends on its own value.`, {
        line: lineNo,
        hint: "A field hidden by its own value can never be shown again from the form, because nobody can see it to change it. Make it depend on another column.",
      });
    }
  }

  /**
   * EML159 — logic on a column no person edits: the key, or the state field a
   * `kind: state` workflow drives. Neither is ever an input on the form, so a
   * condition on it is never evaluated.
   */
  private checkFieldLogicTargets(entityAttrMap: Map<string, Set<string>>): void {
    const stateFields = this.stateFields();
    for (const { lineNo, text } of this.src.findAll(/^\s*%%field\b/)) {
      const m = text.trim().match(/^%%field\s+(\w+)\.(\w+)\s+(display|readonly|mandatory)\s*:/);
      if (!m) continue;
      const [entityName, attrName, key] = caps(m, 3);
      if (!entityAttrMap.get(entityName)?.has(attrName)) continue;
      const entity = this.model.entities.find((candidate) => candidate.name === entityName);
      const isKey = entity?.primaryKey === attrName;
      const isState = stateFields.get(entityName) === attrName;
      if (!isKey && !isState) continue;
      this.warn(
        "EML159",
        `%%field ${entityName}.${attrName} ${key}: is on ${isKey ? "the primary key" : "the state field"}, which is never an input.`,
        {
          line: lineNo,
          hint: isKey
            ? "The key is on no form. Put the logic on the column a person fills in."
            : "The state field is system-managed: shown read-only in the record header and written only by workflows. Logic may read it (@" +
              attrName +
              "@=…) on other fields, but cannot be placed on it.",
        }
      );
    }
  }

  // -------------------------------------------------------------------------
  // EML180-EML197: computed fields — `%%field <E>.<c> rollup: | calculated:`
  // -------------------------------------------------------------------------

  /**
   * A rollup aggregates a column of the record's child rows; a calculated field
   * is a formula over the record's own fields. Both are drawn by the browser and
   * never stored, so the column has no storage: nothing that needs a value in
   * the database — a key, an index, a required flag, a server-side rule or a
   * report — may rest on it. language/field-compute.ts is the one reading of
   * both expressions; the generated application computes with a copy of it.
   */
  private checkComputedFields(): void {
    type Declared = {
      entity: string;
      column: string;
      kind: "rollup" | "calculated";
      expression: string;
      lineNo: number;
    };
    const declared: Declared[] = [];
    const otherKeys = new Map<string, Set<string>>();
    for (const { lineNo, text } of this.src.findAll(/^\s*%%field\b/)) {
      const m = text.trim().match(/^%%field\s+(\w+)\.(\w+)\s+([A-Za-z_]\w*)\s*:\s*(.+)$/);
      if (!m) continue;
      const [entity, column, key, value] = caps(m, 4);
      if (key === "rollup" || key === "calculated") {
        declared.push({ entity, column, kind: key, expression: value.trim(), lineNo });
      } else {
        const id = `${entity}.${column}`;
        if (!otherKeys.has(id)) otherKeys.set(id, new Set());
        otherKeys.get(id)?.add(key);
      }
    }
    if (!declared.length) return;

    const entityByName = new Map(this.model.entities.map((e) => [e.name, e]));
    const numeric = (a: EmlAttribute | undefined) =>
      !!a && (a.type === "integer" || a.type === "decimal");
    const dated = (a: EmlAttribute | undefined) =>
      !!a && (a.type === "date" || a.type === "datetime");
    const computed = new Map<string, Declared>();

    // EML196: one kind per column.
    for (const d of declared) {
      const id = `${d.entity}.${d.column}`;
      const before = computed.get(id);
      if (before) {
        this.error("EML196", `%%field ${id} is computed twice (${before.kind}: and ${d.kind}:).`, {
          line: d.lineNo,
          hint: "A column is either a rollup of its child rows or a formula over its own record. Keep one line.",
        });
        continue;
      }
      computed.set(id, d);
    }

    const parentOf = new Map<string, string>();
    for (const { text } of this.src.findAll(/^\s*%%entity\b/)) {
      const m = text.trim().match(/^%%entity\s+(\w+)\s+parent\s*:\s*(\w+)\s*$/);
      if (m) parentOf.set(m[1] as string, m[2] as string);
    }

    for (const d of computed.values()) {
      const entity = entityByName.get(d.entity);
      const attr = entity?.attributes.find((a) => a.name === d.column);
      if (!entity || !attr) continue; // EML141 / EML142 already said so
      const where = `%%field ${d.entity}.${d.column} ${d.kind}:`;

      if (d.kind === "rollup") {
        // EML180-EML185: one judgement, shared with the generated API's Column window.
        const parsed = parseRollup(d.expression);
        const named = parsed.ok ? entityByName.get(parsed.rollup.child) : undefined;
        const problems = rollupProblems(
          d.expression,
          d.entity,
          named
            ? {
                lineItem: parsed.ok && parentOf.get(parsed.rollup.child) === d.entity,
                columns: named.attributes.map((a) => ({
                  name: a.name,
                  kind: numeric(a) ? "number" : dated(a) ? "date" : "other",
                  reference: !!a.isForeignKey,
                  computed: computed.get(`${named.name}.${a.name}`)?.kind ?? null,
                  rawType: a.rawType,
                })),
              }
            : null
        );
        for (const problem of problems) {
          this.error(problem.code, `${where} ${problem.message}`, {
            line: d.lineNo,
            ...(problem.hint ? { hint: problem.hint } : {}),
            ...(problem.code === "EML180" ? { context: d.expression } : {}),
          });
        }
        if (!parsed.ok || problems.some((p) => p.code === "EML181")) continue;
        const rollup = parsed.rollup;
        const result =
          rollup.fn === "count" || rollup.fn === "sum" || rollup.fn === "avg" ? "number" : "any";
        if (
          (result === "number" && !numeric(attr)) ||
          (result === "any" && !numeric(attr) && !dated(attr))
        ) {
          this.warn(
            "EML186",
            `${where} answers a ${result === "number" ? "number" : "number or date"}, but ${d.entity}.${d.column} is ${attr.rawType}.`,
            {
              line: d.lineNo,
              hint: "Declare the column as the type the rollup answers (decimal for sum and avg, integer for count), so the screen formats it as one.",
            }
          );
        }
      } else {
        const parsed = parseFormula(d.expression);
        if (!parsed.ok) {
          this.error("EML190", `${where} does not parse — ${parsed.error}`, {
            line: d.lineNo,
            hint: "Write a formula over @column@ values: + - * / and brackets, numbers, 'text', and round, abs, min, max, coalesce, concat, days, if(<logic>, a, b).",
            context: d.expression,
          });
          continue;
        }
        const columns = new Set(entity.attributes.map((a) => a.name));
        for (const variable of parsed.formula.variables) {
          if (!columns.has(variable)) {
            this.error(
              "EML191",
              `${where} reads @${variable}@, which ${d.entity} does not declare.`,
              {
                line: d.lineNo,
                hint: `A calculated field reads its own record: ${[...columns].join(", ")}.`,
              }
            );
          }
        }
        const kind = formulaResultKind(parsed.formula.root);
        const textColumn = attr.type === "string" || attr.type === "text";
        if ((kind === "number" && !numeric(attr)) || (kind === "text" && !textColumn)) {
          this.warn(
            "EML193",
            `${where} answers ${kind === "number" ? "a number" : "text"}, but ${d.entity}.${d.column} is ${attr.rawType}.`,
            {
              line: d.lineNo,
              hint: "Declare the column as the type the formula answers, so the screen formats it as one.",
            }
          );
        }
      }

      // EML195: a column with no storage cannot carry what needs storage.
      const reasons: string[] = [];
      if (attr.isPrimaryKey || entity.primaryKey === d.column)
        reasons.push("it is the primary key");
      if (attr.isForeignKey) reasons.push("it is a foreign key");
      if (attr.required) reasons.push("it is required");
      if (attr.unique) reasons.push("it is unique");
      if (this.stateFields().get(d.entity) === d.column) reasons.push("it is the state field");
      if (this.model.indexes.some((i) => i.entity === d.entity && i.columns.includes(d.column)))
        reasons.push("an %%index names it");
      for (const { text } of this.src.findAll(/^\s*%%entity\b/)) {
        const m = text.trim().match(/^%%entity\s+(\w+)\s+identifier\s*:\s*(.+)$/);
        if (
          m &&
          m[1] === d.entity &&
          (m[2] as string)
            .split(",")
            .map((c) => c.trim())
            .includes(d.column)
        ) {
          reasons.push("it is the record's identifier");
        }
      }
      for (const key of otherKeys.get(`${d.entity}.${d.column}`) ?? []) {
        if (["enum", "default", "mandatory", "readonly", "min", "max", "sort"].includes(key))
          reasons.push(`it has ${key}:`);
      }
      if (reasons.length) {
        this.error(
          "EML195",
          `${where} makes ${d.column} a column with no storage, but ${reasons.join(", ")}.`,
          {
            line: d.lineNo,
            hint: "A computed field is drawn by the screen and never stored or written. Remove what needs a stored value, or compute a different column.",
          }
        );
      }

      // EML197: what the server evaluates cannot read it.
      const pattern = new RegExp(`\\b${d.column}\\b`);
      for (const rule of this.model.rules) {
        if (
          rule.entity === d.entity &&
          pattern.test(rule.raw ?? rule.nodes.map((n) => n.label).join("\n"))
        ) {
          this.error(
            "EML197",
            `%%rule ${rule.name} on ${d.entity} reads ${d.column}, a computed field the server never sees.`,
            {
              line: d.lineNo,
              hint: "Rules run in the API, where a computed field has no value. Test the stored columns it is computed from.",
            }
          );
        }
      }
      for (const report of this.model.reports) {
        if (
          new RegExp(`\\b(bus_)?${entity.tableName}\\b`).test(report.sql) &&
          pattern.test(withoutOtherTables(report.sql, entity.tableName, d.column))
        ) {
          this.error(
            "EML197",
            `%%report ${report.name} reads ${d.column}, a computed field with no database column.`,
            {
              line: d.lineNo,
              hint: "A report runs SQL against the database, where the column does not exist. Aggregate the stored columns in the query instead.",
            }
          );
        }
      }
    }

    // EML197: the same for every other thing the server evaluates.
    const reported = new Set<string>();
    for (const read of this.serverColumnReads()) {
      const entity = this.model.entities.find(
        (e) => e.name.toLowerCase() === read.entity.toLowerCase()
      );
      const d = entity && computed.get(`${entity.name}.${read.column}`);
      if (!d) continue;
      const id = `${read.line}:${d.entity}.${d.column}`;
      if (reported.has(id)) continue;
      reported.add(id);
      this.error(
        "EML197",
        `${read.by} reads ${d.entity}.${d.column}, a computed field the server never sees.`,
        {
          line: read.line,
          hint: "Rules, workflows and tab clauses run in the API or the database, where a computed field has no value. Use the stored columns it is computed from, or make it a stored column.",
        }
      );
    }

    // EML192: formulas that read each other in a circle.
    const byEntity = new Map<string, Declared[]>();
    for (const d of computed.values()) {
      if (!byEntity.has(d.entity)) byEntity.set(d.entity, []);
      byEntity.get(d.entity)?.push(d);
    }
    for (const [entityName, list] of byEntity) {
      const { cycle } = computeOrder(
        list.map((d) => ({
          column_name: d.column,
          computed_kind: d.kind,
          computed_expression: d.expression,
        }))
      );
      if (cycle) {
        const first = list.find((d) => d.column === cycle[0]);
        this.error(
          "EML192",
          `Calculated fields of ${entityName} read each other in a circle: ${cycle.join(" → ")}.`,
          {
            line: first?.lineNo,
            hint: "A formula can read another computed field only if that one does not, in the end, read it back.",
          }
        );
      }
    }
  }

  /**
   * EML198: a total stored on a header whose line items carry the figures. It is a
   * rollup, unless a rule or workflow has to read it — the server never sees a
   * computed field, so a business rule keeps the total stored. A report does not:
   * it adds up the child rows in its own SQL.
   */
  private checkStoredHeaderTotals(): void {
    const totals = /^(?:(?:sub|grand)_?total|total(?:_.+)?|.+_total|balance_due)$/;
    const figures = /(?:^|_)(?:amount|total|price|cost|value)(?:_|$)/;
    const numeric = (a: EmlAttribute) => a.type === "integer" || a.type === "decimal";

    const lines = new Map<string, string[]>();
    for (const { text } of this.src.findAll(/^\s*%%entity\b/)) {
      const m = text.trim().match(/^%%entity\s+(\w+)\s+parent\s*:\s*(\w+)\s*$/);
      if (!m) continue;
      const child = this.model.entities.find((e) => e.name === m[1]);
      if (!child?.attributes.some((a) => numeric(a) && figures.test(a.name))) continue;
      lines.set(m[2] as string, [...(lines.get(m[2] as string) ?? []), child.name]);
    }
    if (!lines.size) return;

    const computed = new Set(
      this.src
        .findAll(/^\s*%%field\s+\w+\.\w+\s+(?:rollup|calculated)\s*:/)
        .map(({ text }) => text.trim().split(/\s+/)[1] as string)
    );
    const read = new Set(
      this.serverColumnReads().map((r) => `${r.entity.toLowerCase()}.${r.column}`)
    );
    // A rule's flowchart is a reader too.
    let ruled = "";
    for (const { text } of this.src.findAll(/\S/)) {
      const line = text.trim();
      if (line.startsWith("%%rule")) {
        ruled = line.match(/^%%rule\s+\S+\s+on\s+(\w+)/)?.[1] ?? "";
      } else if (line.startsWith("%%workflow") || line.startsWith("erDiagram")) {
        ruled = "";
      } else if (ruled && !line.startsWith("%%")) {
        for (const word of line.match(/\b[A-Za-z_]\w*\b/g) ?? []) {
          read.add(`${ruled.toLowerCase()}.${word}`);
        }
      }
    }

    for (const [header, children] of lines) {
      const entity = this.model.entities.find((e) => e.name === header);
      for (const a of entity?.attributes ?? []) {
        if (!numeric(a) || !totals.test(a.name)) continue;
        if (computed.has(`${header}.${a.name}`)) continue;
        if (read.has(`${header.toLowerCase()}.${a.name}`)) continue;
        this.warn(
          "EML198",
          `${header}.${a.name} is a stored total on a header whose line items (${children.join(", ")}) carry the figures.`,
          {
            line: this.attributeLine(header, a.name),
            hint: `Roll it up: %%field ${header}.${a.name} rollup: sum(<Child>.<column>), or calculated: over rollups. It stays stored only when a rule or workflow has to read it.`,
          }
        );
      }
    }
  }

  /** The line of a column inside its entity's erDiagram block. */
  private attributeLine(entity: string, column: string): number | undefined {
    let inside = false;
    for (const { lineNo, text } of this.src.findAll(/\S/)) {
      const line = text.trim();
      if (line === `${entity} {`) inside = true;
      else if (inside && line === "}") return undefined;
      else if (inside && line.split(/\s+/)[1] === column) return lineNo;
    }
    return undefined;
  }

  /**
   * The columns named by what the server evaluates, beyond a rule's flowchart and
   * a report's SQL: `%%action`, rule graphs, saga steps, guards and loops, and a
   * `%%tab`'s order and filter. Prose (`message:`, labels, quoted literals) is not
   * a read.
   */
  private serverColumnReads(): Array<{
    entity: string;
    column: string;
    line: number;
    by: string;
  }> {
    const reads: ReturnType<CheckEngine["serverColumnReads"]> = [];
    const add = (entity: string, text: unknown, line: number, by: string) => {
      if (typeof text !== "string" || !entity) return;
      const bare = text.replace(/'[^']*'|"[^"]*"/g, " ");
      for (const column of bare.match(/\b[A-Za-z_]\w*\b/g) ?? []) {
        reads.push({ entity, column, line, by });
      }
    };
    /* A graph's names, ids and labels are prose; its fields and cells are not. */
    const prose = new Set([
      "id",
      "name",
      "type",
      "description",
      "title",
      "message",
      "position",
      "sourceId",
      "targetId",
      "sourceHandle",
      "targetHandle",
      "hitPolicy",
      "workflowName",
    ]);
    const walk = (value: unknown, entity: string, line: number, by: string): void => {
      if (typeof value === "string") add(entity, value, line, by);
      else if (value && typeof value === "object") {
        for (const [key, child] of Object.entries(value)) {
          if (!prose.has(key)) walk(child, entity, line, by);
        }
      }
    };
    const json = (text: string): unknown => {
      try {
        return JSON.parse(text);
      } catch {
        return undefined; // the directive's own check reports it
      }
    };

    let ruled = "";
    for (const { lineNo, text } of this.src.findAll(
      /^\s*%%(?:rule|meta|workflow|action|jdm-graph|decision-table)\b/
    )) {
      const line = text.trim();
      if (line.startsWith("%%rule")) {
        ruled = line.match(/^%%rule\s+\S+\s+on\s+(\w+)/)?.[1] ?? "";
      } else if (line.startsWith("%%action")) {
        const name = line.split(/\s+/)[1] ?? "";
        const body = line
          .replace(/^%%action\s+\S+\s+\S+/, "")
          .replace(/\bmessage:.*?(?=\s+\w+:\s|$)/, "")
          .replace(/\bworkflow:\s*\S+/, "")
          .replace(/\b(?:when|field|value):/g, " ");
        add(ruled, body, lineNo, `%%action ${name}`);
      } else if (line.startsWith("%%jdm-graph") || line.startsWith("%%decision-table")) {
        walk(json(line.slice(line.indexOf(" ") + 1)), ruled, lineNo, "A rule graph");
      } else {
        ruled = "";
      }
    }

    for (const section of this.sagaSections()) {
      const steps = this.stepEntries(section.steps);
      const published = new Set(steps.flatMap((s) => [s.props.target, s.props.as]));
      for (const { lineNo, nodeId, typeName, props } of steps) {
        const by = `%%step ${nodeId} (${typeName})`;
        const own = section.entity;
        const target = props.entity?.trim() || own;
        const context = (value: unknown) => {
          if (typeof value === "string" && !published.has(value)) add(own, value, lineNo, by);
        };
        add(target, props.field, lineNo, by);
        add(target, props.targetField, lineNo, by);
        context(props.source);
        context(props.operand);
        context(props.targetSource);
        for (const template of [props.url, props.bodyTemplate]) {
          for (const [, name] of (template ?? "").matchAll(/\{\{\s*(\w+)\s*\}\}/g)) context(name);
        }
        const fields = props.fields ? json(props.fields) : undefined;
        if (fields && typeof fields === "object") {
          for (const [column, value] of Object.entries(fields)) {
            add(target, column, lineNo, by);
            context(value);
          }
        }
        const table = props.decisionTable ? json(props.decisionTable) : undefined;
        const inputs = (table as { inputs?: Array<{ field?: string }> } | undefined)?.inputs;
        if (Array.isArray(inputs)) for (const input of inputs) context(input?.field);
      }
    }

    let saga = "";
    for (const { lineNo, text } of this.src.findAll(
      /^\s*%%(?:workflow|rule|meta|guard|loop|tab)\b/
    )) {
      const line = text.trim();
      if (line.startsWith("%%tab")) {
        const tab = parseTabLine(text);
        if (tab && (tab.key === "order" || tab.key === "where")) {
          for (const clause of splitClauses(tab.raw)) {
            add(tab.entity, clause.trim().split(/[\s=]/)[0], lineNo, `%%tab ${tab.key}:`);
          }
        }
      } else if (line.startsWith("%%guard")) {
        const column = line
          .match(/^%%guard\s+(\S+)/)?.[1]
          ?.split(".")
          .pop();
        add(saga, column, lineNo, "%%guard");
      } else if (line.startsWith("%%loop")) {
        add(saga, line.match(/\bwhile:\s*(\w+)/)?.[1], lineNo, "%%loop");
      } else {
        saga = line.match(/^%%workflow\s+\S+\s+entity:\s*(\w+)\s+kind:\s*saga\b/)?.[1] ?? "";
      }
    }
    return reads;
  }

  private checkFieldDirectives(): void {
    const entityNames = new Set(this.model.entities.map((e) => e.name));
    const enumNames = new Set(this.model.enums.map((e) => e.name));
    const entityAttrMap = new Map<string, Set<string>>();
    for (const e of this.model.entities) {
      entityAttrMap.set(e.name, new Set(e.attributes.map((a) => a.name)));
    }

    // Re-scan source for %%field directives (model doesn't expose them directly)
    // Indented or not: the reference models indent their directives to sit
    // inside the block they annotate, and an anchor at column 0 skipped every
    // one of them, so a misspelt key or an undeclared enum went unreported.
    const fieldLines = this.src.findAll(/^\s*%%field\b/);
    for (const { lineNo, text } of fieldLines) {
      const m = text.trim().match(/^%%field\s+(\w+)\.(\w+)\s+([A-Za-z_]\w*)\s*:\s*(.+)$/);
      if (!m) {
        this.error("EML140", `Invalid %%field syntax: "${text.trim()}"`, {
          line: lineNo,
          hint: "Syntax: %%field <Entity>.<attr> <key>: <value>",
          context: text.trim(),
        });
        continue;
      }
      const [entityName, attrName, key, value] = caps(m, 4);

      // EML141: Entity must be declared
      if (!entityNames.has(entityName)) {
        this.error("EML141", `%%field references undeclared entity "${entityName}".`, {
          line: lineNo,
          hint: `Declare "${entityName}" in the erDiagram section first.`,
        });
        continue;
      }

      // EML142: Attribute must exist on entity
      const attrs = entityAttrMap.get(entityName);
      if (attrs && !attrs.has(attrName)) {
        this.error(
          "EML142",
          `%%field references undeclared attribute "${entityName}.${attrName}".`,
          {
            line: lineNo,
            hint: `Add "${attrName}" to the "${entityName}" entity block, or check for a typo.`,
          }
        );
      }

      // EML143: Key must be a known %%field key
      if (!this.validFieldKeys.has(key)) {
        this.warn("EML143", `Unknown %%field key "${key}" on "${entityName}.${attrName}".`, {
          line: lineNo,
          hint: `Known keys: ${[...this.validFieldKeys].join(", ")}.`,
        });
      }

      // EML144: enum: value must reference a declared %%enum
      if (key === "enum" && !enumNames.has(value.trim())) {
        this.error(
          "EML144",
          `%%field "${entityName}.${attrName}" references undeclared enum "${value.trim()}".`,
          {
            line: lineNo,
            hint: `Add  %%enum ${value.trim()}: value1, value2  before the erDiagram block.`,
          }
        );
      }

      // EML515: an enum of words on a column that cannot hold words. The dictionary offers
      // the enum's values as the column's dropdown, and the first one chosen is refused by the
      // database type ("a value was not valid for its column type", 400) — so no record of the
      // entity can be created from the form, or by a suite that picks the declared values.
      if (key === "enum" && enumNames.has(value.trim())) {
        const entity = this.model.entities.find((e) => e.name === entityName);
        const attr = entity?.attributes.find((a) => a.name === attrName);
        const declared = this.model.enums.find((e) => e.name === value.trim());
        const wordsOnly = declared?.values.some((v) => !/^-?\d+(\.\d+)?$/.test(v.trim()));
        if (
          attr &&
          wordsOnly &&
          !["string", "text", "uuid"].includes(String(attr.type).toLowerCase())
        ) {
          this.warn(
            "EML515",
            `Column "${entityName}.${attrName}" is ${attr.rawType} but is bound to enum "${value.trim()}", whose values are words — choosing one is refused (400).`,
            {
              line: lineNo,
              hint: `Declare the column as string, or bind an enum of numbers. If ${attrName} is a ranking, keep it string and let the enum order it.`,
            }
          );
        }
      }

      // EML145: min/max values should be numeric
      if ((key === "min" || key === "max") && Number.isNaN(Number(value.trim()))) {
        this.warn(
          "EML145",
          `%%field "${entityName}.${attrName}" has non-numeric ${key}: "${value.trim()}".`,
          {
            line: lineNo,
            hint: `${key}: should be a number, e.g.  ${key}: 0`,
          }
        );
      }

      // EML156-EML159: display:, readonly: and mandatory: — field logic
      if (key === "display" || key === "readonly" || key === "mandatory") {
        this.checkFieldLogic(entityName, attrName, key, value.trim(), lineNo);
      }
    }

    this.checkFieldLogicTargets(entityAttrMap);
    this.checkComputedFields();
    this.checkStoredHeaderTotals();
    this.checkFieldProperties();

    // EML146: A lifecycle column nobody bound to an enum.
    //
    // A %%enum on its own does nothing to a column. attributeReferenceId() reads
    // attr.enumReferenceId, which the parser sets from the %%field binding —
    // without it the Application Dictionary records String, and the user gets a
    // free-text box on the one column a state machine is not allowed to be
    // surprised by. EML428 covers the machine's side of this; EML146 covers the
    // column, which is where the dropdown is lost.
    const boundFields = new Set(
      this.src
        .findAll(/^\s*%%field\s+\w+\.\w+\s+enum\s*:/)
        .map(({ text }) => {
          const m = text.trim().match(/^%%field\s+(\w+)\.(\w+)/);
          return m ? `${m[1]}.${m[2]}` : "";
        })
        .filter(Boolean)
    );
    // `status` is a lifecycle column wherever it appears. `state` and `stage`
    // are only lifecycle columns when a machine says so — `Address.state` is a
    // county, and warning about it would be noise.
    const entitiesWithMachines = new Set(
      this.model.workflows.filter((w) => w.kind === "state" && w.entity).map((w) => w.entity)
    );
    for (const entity of this.model.entities) {
      for (const attr of entity.attributes) {
        if (!LIFECYCLE_COLUMN_NAMES.has(attr.name)) continue;
        if (attr.name !== "status" && !entitiesWithMachines.has(entity.name)) continue;
        if (boundFields.has(`${entity.name}.${attr.name}`)) continue;
        this.warn("EML146", `Column "${entity.name}.${attr.name}" has no %%field enum binding.`, {
          line: this.src.findLine(new RegExp(`^\\s+\\w+\\s+${attr.name}\\b`)),
          hint: `Declare  %%enum ${entity.name}Status: ...  and bind it with  %%field ${entity.name}.${attr.name} enum: ${entity.name}Status. Unbound, the Application Dictionary records free text and the form accepts values the state machine cannot act on.`,
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // EML150-EML159: %%index directive checks
  // -------------------------------------------------------------------------

  // -------------------------------------------------------------------------
  // EML520: a rule's condition reads a column its entity does not have
  // -------------------------------------------------------------------------

  /** The engine reads an absent column as nothing, so the condition never holds and nobody is told. */
  private checkRuleColumns(): void {
    const words = new Set(["and", "or", "not", "in", "true", "false", "null", "contains"]);
    let entity: EmlEntity | undefined;
    let rule = "";
    for (const { lineNo, text } of this.src.findAll(/^\s*%%(?:rule|action)\b/)) {
      const header = text.match(/^\s*%%rule\s+(\w+)\s+on\s+(\w+)/);
      if (header) {
        rule = header[1] ?? "";
        entity = this.model.entities.find((candidate) => candidate.name === header[2]);
        continue;
      }
      const when = text.match(
        /\bwhen:\s*(.*?)(?=\s+(?:message|field|value|workflow|target):|$)/
      )?.[1];
      if (!entity || !when) continue;
      const known = new Set(entity.attributes.map((attribute) => attribute.name));
      const read = when
        .replace(/"[^"]*"|'[^']*'/g, " ")
        .matchAll(/(?<![\w.])([a-z_]\w*)(?![\w(.]|\s*\()/g);
      const missing = [...new Set([...read].map((match) => match[1] ?? ""))].filter(
        (name) =>
          name.includes("_") &&
          !words.has(name) &&
          !known.has(name) &&
          !MANAGED_COLUMN_NAMES.has(name)
      );
      if (missing.length === 0) continue;
      const owners = this.model.entities.filter((candidate) =>
        missing.every((name) => candidate.attributes.some((attribute) => attribute.name === name))
      );
      this.warn(
        "EML520",
        `Rule "${rule}" on ${entity.name} reads ${missing.join(", ")}, which ${entity.name} does not have: the condition never holds.`,
        {
          line: lineNo,
          hint: owners.length
            ? `Move this line to a rule of its own on ${owners
                .slice(0, 3)
                .map((owner) => owner.name)
                .join(" or ")}, or add the column to ${entity.name}.`
            : `Use one of ${entity.name}'s columns, or add the column to it.`,
        }
      );
    }
  }

  // -------------------------------------------------------------------------
  // EML518: a fixed value a workflow or a rule writes that the column's list does not have
  // -------------------------------------------------------------------------

  /**
   * A workflow writes past the form, so nothing refuses the value: the record shows a word no
   * dropdown offers, no filter finds and no rule is keyed on. Text written in quotes of its own
   * (`"'open'"`) is read as the value inside them.
   */
  private checkFixedWrites(): void {
    const key = (name: string) => name.replace(/^bus_/i, "").replace(/[_-]/g, "").toLowerCase();
    const lists = new Map<string, string[]>();
    for (const { text } of this.src.findAll(/^\s*%%field\s+\w+\.\w+\s+enum\s*:/)) {
      const m = text.trim().match(/^%%field\s+(\w+)\.(\w+)\s+enum\s*:\s*(\w+)/);
      const values = this.model.enums.find((e) => e.name === m?.[3])?.values;
      if (m?.[1] && m[2] && values?.length) lists.set(`${key(m[1])}.${m[2]}`, values);
    }
    // A name an earlier step publishes is a reference, as a column of the record that started
    // the workflow is. A decision publishes what its table's output columns are called.
    const published = new Set<string>();
    for (const { text } of this.src.findAll(/^\s*%%(?:step|jdm-graph)\b/)) {
      for (const match of text.matchAll(/"(?:field|key)"\s*:\s*"(\w+)"/g))
        published.add(match[1] ?? "");
      for (const match of text.matchAll(
        /\b(?:as|target|publish):\s*([\w,\s]+?)(?=\s+\w+:|\s*$)/g
      )) {
        for (const name of (match[1] ?? "").split(",")) published.add(name.trim());
      }
    }
    const writes = [...this.fixedWrites];
    let ruled = "";
    for (const { lineNo, text } of this.src.findAll(/^\s*%%(?:rule|action)\b/)) {
      const rule = text.match(/^\s*%%rule\s+\w+\s+on\s+(\w+)/);
      if (rule?.[1]) ruled = rule[1];
      const set = text.match(
        /^\s*%%action\s+(\w+)\s+transform\b.*\bfield:\s*(\w+)\s+value:\s*(.+?)(?=\s+(?:message|priority):|$)/
      );
      if (!ruled || !set?.[1] || !set[2] || !set[3]) continue;
      writes.push({
        what: `%%action ${set[1]}`,
        line: lineNo,
        trigger: ruled,
        entity: ruled,
        column: set[2],
        value: set[3],
      });
    }
    // EML519: a reference filled from a reference to something else. The id is a real one, of the
    // wrong table: the foreign key refuses the insert, and the workflow fails every time it runs.
    const declared = new Map(this.model.entities.map((e) => [key(e.name), e]));
    const pointsAt = (entity: EmlEntity | undefined, column: string): string | undefined => {
      const attribute = entity?.attributes.find((candidate) => candidate.name === column);
      if (!attribute?.isForeignKey || !column.endsWith("_id")) return undefined;
      return declared.get(key(this.fkToEntityName(column)))?.name;
    };
    for (const { what, line, trigger, entity, column, value } of this.fixedWrites) {
      const target = declared.get(key(entity));
      const wanted = pointsAt(target, column);
      const from = declared.get(key(trigger));
      const given = value === "id" ? from?.name : pointsAt(from, value);
      if (!target || !wanted || !given || wanted === given) continue;
      this.warn(
        "EML519",
        `${what} puts the id of ${/^[AEIOU]/.test(given) ? "an" : "a"} ${given} (${value}) in ${target.name}.${column}, which names ${/^[AEIOU]/.test(wanted) ? "an" : "a"} ${wanted}: the insert is refused every time.`,
        {
          line,
          hint: `Give a column that holds the ${wanted}, or one an earlier step published with as:. If ${trigger} has none, add it, or mark ${target.name}.${column} OPTIONAL and leave it out.`,
        }
      );
    }

    for (const { what, line, trigger, entity, column, value } of writes) {
      const list = lists.get(`${key(entity)}.${column}`);
      const text = value.trim().replace(/^(["'])(.*)\1$/, "$2");
      if (!list || list.includes(text) || text === "null" || text.includes("{{")) continue;
      const columns = this.model.entities.find((e) => key(e.name) === key(trigger))?.attributes;
      if (published.has(text) || columns?.some((attribute) => attribute.name === text)) continue;
      this.warn(
        "EML518",
        `${what} writes "${text}" into ${entity}.${column}, whose list does not have it: ${list.join(", ")}.`,
        {
          line,
          hint: `Write one of the listed values, or add ${text} to the column's %%enum. Nothing refuses it: the record would show a value no dropdown offers and no filter or rule finds.`,
        }
      );
    }
  }

  // -------------------------------------------------------------------------
  // EML600-EML607: field properties (language/field-properties.ts)
  // -------------------------------------------------------------------------

  private checkFieldProperties(): void {
    const NUMERIC = new Set(["integer", "decimal"]);
    const TEXTUAL = new Set(["string", "text"]);
    const enumValues = new Map(this.model.enums.map((e) => [e.name, e.values]));
    const enumOf = new Map<string, string>();
    for (const { text } of this.src.findAll(/^\s*%%field\s+\w+\.\w+\s+enum\s*:/)) {
      const m = text.trim().match(/^%%field\s+(\w+)\.(\w+)\s+enum\s*:\s*(\w+)/);
      if (m?.[1] && m[2] && m[3]) enumOf.set(`${m[1]}.${m[2]}`, m[3]);
    }
    const attrOf = (entity: string, column: string): EmlAttribute | undefined =>
      this.model.entities.find((e) => e.name === entity)?.attributes.find((a) => a.name === column);

    const declared = new Map<string, { lineNo: number; raw: string }>();
    const values = new Map<
      string,
      Map<string, { value: string | number | boolean; lineNo: number }>
    >();

    for (const { lineNo, text } of this.src.findAll(/^\s*%%field\b/)) {
      const uniqueMatch = text.trim().match(/^%%field\s+(\w+)\.(\w+)\s+unique\s*:\s*(\S+)/);
      if (uniqueMatch?.[1] && uniqueMatch[2]) {
        // EML606: unique: is not a field property — the constraint is an index.
        this.warn(
          "EML606",
          `%%field ${uniqueMatch[1]}.${uniqueMatch[2]} unique: is not read; a unique column is a unique index.`,
          {
            line: lineNo,
            hint: `Write  %%index ${uniqueMatch[1]}(${uniqueMatch[2]}) unique  instead (auto-fixed).`,
          }
        );
        continue;
      }
      const parsed = parseFieldPropertyLine(text);
      if (!parsed) continue;
      const { entity, column, key, raw } = parsed;
      const attr = attrOf(entity, column);
      if (!attr) continue; // EML141 / EML142 already said so

      // EML604: the same property declared twice for one column — the later wins.
      const id = `${entity}.${column}.${key}`;
      const earlier = declared.get(id);
      if (earlier) {
        this.warn(
          "EML604",
          `%%field ${entity}.${column} ${key}: is declared twice; the later one (line ${lineNo}) wins.`,
          {
            line: earlier.lineNo,
            hint: "Delete the earlier line (auto-fixed).",
          }
        );
      }
      declared.set(id, { lineNo, raw });

      // min:/max: that do not read are EML145, kept from before this module.
      if (key === "min" || key === "max") {
        const n = Number(raw);
        if (Number.isFinite(n)) this.remember(values, entity, column, key, n, lineNo);
        if (!NUMERIC.has(String(attr.type))) {
          this.warn(
            "EML607",
            `%%field ${entity}.${column} ${key}: applies to a number, and ${column} is ${attr.rawType}.`,
            { line: lineNo, hint: `Remove the line, or declare ${column} as int or decimal.` }
          );
        }
        continue;
      }

      const reading = readFieldProperty(key, raw);
      if (!reading.ok) {
        const code = key === "obscure" ? normalizeObscure(raw) : undefined;
        if (code) {
          // EML603: a mask spelled as words or in the wrong case.
          this.warn("EML603", `%%field ${entity}.${column} obscure: "${raw}" is written ${code}.`, {
            line: lineNo,
            hint: `Write  obscure: ${code}  (auto-fixed).`,
          });
        } else {
          this.error("EML600", `%%field ${entity}.${column}: ${reading.reason}.`, {
            line: lineNo,
            hint: fieldPropertySpec(key)?.effect,
          });
        }
        continue;
      }
      this.remember(values, entity, column, key, reading.value, lineNo);

      // EML605: a property of the screen on the primary key, which no screen shows.
      if (attr.isPrimaryKey && fieldPropertySpec(key)?.layer === "field") {
        this.warn("EML605", `%%field ${entity}.${column} ${key}: sets a field the key never has.`, {
          line: lineNo,
          hint: "The primary key is on no form and in no list. Remove the line.",
        });
      }

      // EML607: a mask, a password input or a line count on a column that holds no text.
      if (
        (key === "obscure" || key === "encrypted" || key === "lines" || key === "length") &&
        !TEXTUAL.has(String(attr.type))
      ) {
        this.warn(
          "EML607",
          `%%field ${entity}.${column} ${key}: applies to text, and ${column} is ${attr.rawType}.`,
          { line: lineNo, hint: `Remove the line, or declare ${column} as string or text.` }
        );
      }
    }

    for (const [col, props] of values) {
      const [entity = "", column = ""] = col.split(".");
      const attr = attrOf(entity, column);
      const min = props.get("min");
      const max = props.get("max");
      // EML601: a range nothing can satisfy.
      if (min && max && Number(min.value) > Number(max.value)) {
        this.warn("EML601", `%%field ${col}: min ${min.value} is above max ${max.value}.`, {
          line: max.lineNo,
          hint: "No value would be accepted. Swap them, or correct one.",
        });
      }
      // EML602: a default the column would refuse.
      const def = props.get("default");
      if (!def || !attr) continue;
      const text = String(def.value);
      if (text.startsWith("@")) continue; // a context variable, e.g. @#Date@
      const bound = enumOf.get(col);
      const allowed = bound ? enumValues.get(bound) : undefined;
      let fault: string | undefined;
      if (allowed && !allowed.includes(text)) {
        fault = `is not one of ${bound}'s values (${allowed.join(", ")})`;
      } else if (NUMERIC.has(String(attr.type))) {
        const n = Number(text);
        if (!Number.isFinite(n)) fault = `is not a number, and ${column} is ${attr.rawType}`;
        else if (min && n < Number(min.value)) fault = `is below min ${min.value}`;
        else if (max && n > Number(max.value)) fault = `is above max ${max.value}`;
      } else if (String(attr.type) === "boolean" && !/^(Y|N|true|false)$/i.test(text)) {
        fault = "is not Y or N";
      }
      if (fault) {
        this.warn("EML602", `%%field ${col} default: "${text}" ${fault}.`, {
          line: def.lineNo,
          hint: "A default the column refuses fails every create that relies on it.",
        });
      }
    }
  }

  private remember(
    values: Map<string, Map<string, { value: string | number | boolean; lineNo: number }>>,
    entity: string,
    column: string,
    key: string,
    value: string | number | boolean,
    lineNo: number
  ): void {
    const id = `${entity}.${column}`;
    const props = values.get(id) ?? new Map();
    props.set(key, { value, lineNo });
    values.set(id, props);
  }

  private checkIndexDirectives(): void {
    const entityNames = new Set(this.model.entities.map((e) => e.name));
    const entityAttrMap = new Map<string, Set<string>>();
    for (const e of this.model.entities) {
      entityAttrMap.set(e.name, new Set(e.attributes.map((a) => a.name)));
    }

    for (const idx of this.model.indexes) {
      const idxLine = this.src.findLine(new RegExp(`%%index\\s+${idx.entity}\\s*\\(`));

      // EML150: Entity must be declared
      if (!entityNames.has(idx.entity)) {
        this.error("EML150", `%%index references undeclared entity "${idx.entity}".`, {
          line: idxLine,
          hint: `Declare "${idx.entity}" in the erDiagram section.`,
        });
        continue;
      }

      // EML151: Columns must exist on entity
      const attrs = entityAttrMap.get(idx.entity);
      for (const col of idx.columns) {
        if (attrs && !attrs.has(col)) {
          this.error(
            "EML151",
            `%%index on "${idx.entity}" references undeclared column "${col}".`,
            {
              line: idxLine,
              hint: `Add "${col}" to the "${idx.entity}" entity, or check for a typo.`,
            }
          );
        }
      }

      // EML152: Index on no columns
      if (idx.columns.length === 0) {
        this.error("EML152", `%%index on "${idx.entity}" has no columns.`, {
          line: idxLine,
          hint: "Syntax: %%index Entity(col1, col2) [unique]",
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // EML160-EML169: %%entity directive checks
  // -------------------------------------------------------------------------

  private checkEntityDirectives(): void {
    const entityNames = new Set(this.model.entities.map((e) => e.name));
    const entityLines = this.src.findAll(/^\s*%%entity\b/);
    const parents = this.declaredParents();

    for (const { lineNo, text } of entityLines) {
      const m = text.trim().match(/^%%entity\s+(\w+)\s+([A-Za-z_]\w*)\s*:\s*(.+)$/);
      if (!m) {
        this.error("EML160", `Invalid %%entity syntax: "${text.trim()}"`, {
          line: lineNo,
          hint: "Syntax: %%entity <EntityName> <key>: <value>",
        });
        continue;
      }
      const [entityName, key] = caps(m, 2);

      // EML161: Entity must be declared
      if (!entityNames.has(entityName)) {
        this.warn("EML161", `%%entity references undeclared entity "${entityName}".`, {
          line: lineNo,
          hint: `Declare "${entityName}" in the erDiagram section, or check the spelling.`,
        });
      }

      // EML162: Key must be a known %%entity key
      if (!this.validEntityKeys.has(key)) {
        this.warn("EML162", `Unknown %%entity key "${key}" on "${entityName}".`, {
          line: lineNo,
          hint: `Known keys: ${[...this.validEntityKeys].join(", ")}.`,
        });
      }

      /* `mobile:` — anything but a yes or a no would be read as neither, and the
         record type would quietly stay off the phone. */
      if (key === "mobile") {
        const raw = (m[3] ?? "").trim();
        if (readMobileValue(raw) === undefined) {
          this.error(
            "EML166",
            `%%entity ${entityName} mobile: "${raw}" is neither true nor false.`,
            {
              line: lineNo,
              hint: "Write `mobile: true` to offer these records in the phone app; leave the line out to keep them off it.",
            }
          );
        } else if (parents.has(entityName)) {
          this.warn(
            "EML167",
            `%%entity ${entityName} mobile: has no effect: ${entityName} is a line item of ${parents.get(entityName)}.`,
            {
              line: lineNo,
              hint: `A line item is shown inside its parent's window and follows its switch. Set \`%%entity ${parents.get(entityName)} mobile:\` instead and remove this line.`,
            }
          );
        }
      }

      /*
       * `parent:` decides where an entity lives, so both halves of it are
       * checked. A parent nobody declared, or a child with no key back to it,
       * leaves the line item with nowhere to be shown — it loses its own
       * window to the directive and gains no tab in exchange, which is an
       * entity that has quietly vanished from the application.
       */
      if (key === "parent") {
        const parentName = (m[3] ?? "").trim();
        const parent = this.model.entities.find((candidate) => candidate.name === parentName);
        const child = this.model.entities.find((candidate) => candidate.name === entityName);

        if (!parent) {
          this.error("EML147", `%%entity ${entityName} parent: "${parentName}" is not declared.`, {
            line: lineNo,
            hint: `Declare "${parentName}" in the erDiagram section, or name the entity that owns ${entityName}.`,
          });
        } else if (parentName === entityName) {
          this.error("EML147", `%%entity ${entityName} cannot be its own parent.`, {
            line: lineNo,
            hint: "A line item belongs to a different entity. Remove the directive if it has no owner.",
          });
        } else if (child) {
          /* One resolver for the link column, shared with EML149, so a parent
             the checker suggests is one it will then accept. Its own snake-caser
             used to drop the acronym rule — `KYCRecord` came out `kycrecord` —
             and a model naming `kyc_record_id`, which is the column the
             generator emits, was told it had no foreign key to its parent. */
          const link = this.linkColumnTo(child, parentName);
          if (!link) {
            this.error(
              "EML148",
              `%%entity ${entityName} parent: ${parentName}, but ${entityName} has no foreign key to it.`,
              {
                line: lineNo,
                hint: `Add \`string ${this.entityToFkName(parentName)} FK\` to ${entityName}. The tab links its rows to the open ${parentName} on that column.`,
              }
            );
          }
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // EML163-EML165: what a record is called — `%%entity <E> identifier:`
  // -------------------------------------------------------------------------

  /**
   * The display value: the columns whose values, joined, are what a record is
   * called wherever something other than the record shows it — a dropdown, a
   * grid cell holding a foreign key, a related-records list. It lands in
   * `sys_column.is_identifier`, and an administrator can change it afterwards in
   * the Column window.
   *
   * A model states it with `%%entity <E> identifier: <column>, <column>`. When it
   * does not, the generator derives it (`identifierColumnNames` in
   * packages/core, `applicationDictionary.displayValue` in the language
   * definition), and for an entity with no column that names it — no name, no
   * person's name, no code — that derivation is a guess: its first two
   * references, its first text column, or a parent and a date. EML165 says
   * which guess it will make, so the author decides rather than the fallback.
   */
  private checkDisplayValues(): void {
    const declared = new Map<string, { columns: string[]; lineNo: number }>();
    for (const { lineNo, text } of this.src.findAll(/^\s*%%entity\s+\w+\s+identifier\s*:/)) {
      const m = text.trim().match(/^%%entity\s+(\w+)\s+identifier\s*:\s*(.*)$/);
      if (!m?.[1]) continue;
      const columns = (m[2] ?? "")
        .split(",")
        .map((column) => column.trim())
        .filter(Boolean);
      declared.set(m[1], { columns, lineNo });
    }
    const boundToEnum = new Set(
      this.src
        .findAll(/^\s*%%field\s+\w+\.\w+\s+enum\s*:/)
        .map(({ text }) => {
          const m = text.trim().match(/^%%field\s+(\w+)\.(\w+)/);
          return m ? `${m[1]}.${m[2]}` : "";
        })
        .filter(Boolean)
    );

    for (const entity of this.model.entities) {
      const statement = declared.get(entity.name);
      if (statement) {
        const byName = new Map(entity.attributes.map((attribute) => [attribute.name, attribute]));
        if (statement.columns.length === 0) {
          this.error("EML163", `%%entity ${entity.name} identifier: names no column.`, {
            line: statement.lineNo,
            hint: `List the columns a ${entity.name} is called by, e.g. \`%%entity ${entity.name} identifier: name\`.`,
          });
          continue;
        }
        for (const column of statement.columns) {
          const attribute = byName.get(column);
          if (!attribute) {
            this.error(
              "EML163",
              `%%entity ${entity.name} identifier: names "${column}", which ${entity.name} does not declare.`,
              {
                line: statement.lineNo,
                hint: `Name one of ${entity.name}'s own columns: ${entity.attributes
                  .filter((a) => !a.isPrimaryKey)
                  .map((a) => a.name)
                  .join(", ")}.`,
              }
            );
          } else if (attribute.isPrimaryKey || column === entity.primaryKey) {
            this.warn(
              "EML164",
              `%%entity ${entity.name} identifier: names the primary key "${column}".`,
              {
                line: statement.lineNo,
                hint: "The key is a uuid, which is exactly what a display value exists to hide. Name the columns a person would quote.",
              }
            );
          }
        }
        const named = statement.columns
          .map((column) => byName.get(column))
          .filter((attribute): attribute is EmlAttribute => !!attribute && !attribute.isPrimaryKey);
        /* A status beside the record it belongs to reads well ("SMP-0042 — consumed");
           a status alone says what a record is doing, not which record it is. */
        if (named.length > 0 && named.every((a) => boundToEnum.has(`${entity.name}.${a.name}`))) {
          this.warn(
            "EML164",
            `%%entity ${entity.name} identifier: names only columns bound to an enum.`,
            {
              line: statement.lineNo,
              hint: "Every row would read the same few words. Add the column, or the parent, that tells one record from another.",
            }
          );
        }
        /* The record's own columns are what a list shows when they are filled; if
           every one is optional, a record with them empty has no name of its own. */
        const own = named.filter((a) => !a.isForeignKey);
        if (own.length > 0 && own.every((a) => !a.required)) {
          this.warn(
            "EML164",
            `%%entity ${entity.name} identifier: names only optional columns of its own (${own
              .map((a) => a.name)
              .join(", ")}).`,
            {
              line: statement.lineNo,
              hint: "A record with them empty has no name of its own. Name a column that is always filled, or make one required.",
            }
          );
        }
        continue;
      }

      const guess = this.derivedDisplayValue(entity, boundToEnum);
      if (!guess) continue;
      this.info(
        "EML165",
        `"${entity.name}" has no column that names it, so its records will be called by ${guess.describe}.`,
        {
          line: this.src.findLine(new RegExp(`^\\s*${entity.name}\\s*\\{`)),
          hint:
            `That is what each ${entity.name} shows in every dropdown and in place of every reference to it. ` +
            `If it is how people tell one ${entity.name} from another, declare it so it stays that way: ` +
            `\`%%entity ${entity.name} identifier: ${guess.columns.join(", ") || "<column>, <column>"}\`. ` +
            `Otherwise name the columns they would quote instead.`,
        }
      );
    }
  }

  /**
   * The generator's display-value derivation, for an entity with nothing that
   * names it. `undefined` when the entity has such a column (a name, a person's
   * two names, a code — no guess to report). Mirrors `identifierColumnNames` in
   * packages/core/src/types/bus-entity.types.ts and
   * `applicationDictionary.displayValue` in the language definition; the
   * language package cannot import the generator, so the three are kept in step
   * by `display-value-check.test.ts`.
   */
  private derivedDisplayValue(
    entity: EmlEntity,
    boundToEnum: Set<string>
  ): { columns: string[]; describe: string } | undefined {
    const byName = new Map(entity.attributes.map((attribute) => [attribute.name, attribute]));
    const has = (name: string) => byName.has(name);
    const isEnum = (name: string) => boundToEnum.has(`${entity.name}.${name}`);
    const primaryKey = entity.primaryKey;
    /* The generator reads `string x_id PK FK` — a key shared with a parent — as a
       unique reference beside its own generated `id`, so such a column is a
       reference here, not the key. */
    const isOwnKey = (attribute: EmlAttribute) =>
      (attribute.isPrimaryKey || attribute.name === primaryKey) && !attribute.isForeignKey;
    const prefixes = [
      primaryKey?.endsWith("_id") ? primaryKey.slice(0, -3) : undefined,
      entity.name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase(),
    ].filter((prefix, i, all): prefix is string => !!prefix && all.indexOf(prefix) === i);
    const prefixed = (...suffixes: string[]) =>
      prefixes.some((prefix) =>
        suffixes.some((suffix) => {
          const attribute = byName.get(`${prefix}_${suffix}`);
          return !!attribute && !attribute.isForeignKey && !isEnum(attribute.name);
        })
      );

    if (["name", "full_name", "display_name", "title", "label", "subject"].some(has))
      return undefined;
    if (prefixed("name", "title", "label")) return undefined;
    if (has("first_name") && has("last_name")) return undefined;
    if (["code", "reference", "number"].some(has)) return undefined;
    if (prefixed("code", "reference", "number")) return undefined;

    const references = entity.attributes.filter(
      (attribute) =>
        !isOwnKey(attribute) && attribute.isForeignKey && isForeignKeyColumnName(attribute.name)
    );
    if (references.length >= 2) {
      const pair = references.slice(0, 2).map((attribute) => attribute.name);
      return { columns: pair, describe: `its first two references, ${pair.join(" and ")}` };
    }
    const readable = entity.attributes.find(
      (attribute) =>
        !isOwnKey(attribute) &&
        !attribute.isForeignKey &&
        !isEnum(attribute.name) &&
        !attribute.name.endsWith("_id") &&
        (attribute.type === "string" || attribute.type === "text")
    );
    if (readable) {
      return { columns: [readable.name], describe: `its first text column, ${readable.name}` };
    }
    const parent = references[0];
    const when = entity.attributes.find(
      (attribute) => attribute.type === "date" || attribute.type === "datetime"
    );
    if (parent && when) {
      return {
        columns: [parent.name, when.name],
        describe: `its parent and a date, ${parent.name} and ${when.name}`,
      };
    }
    return { columns: [], describe: "its id, because it has no column a person could read" };
  }

  // -------------------------------------------------------------------------
  // EML149-EML150: line items, and where the dictionary puts them
  // -------------------------------------------------------------------------

  /**
   * Read `%%entity <Child> parent: <Parent>` off the source.
   *
   * The checker's own model carries no `parentEntity` — `checkEntityDirectives`
   * reads the directive lines directly and so does this — which keeps both
   * halves of the rule reading the same bytes the author wrote.
   */
  private declaredParents(): Map<string, string> {
    const parents = new Map<string, string>();
    for (const { text } of this.src.findAll(/^\s*%%entity\b/)) {
      const m = text.trim().match(/^%%entity\s+(\w+)\s+parent\s*:\s*(\S+)\s*$/);
      if (m?.[1] && m[2]) parents.set(m[1], m[2]);
    }
    return parents;
  }

  /** Every entity named by a `%%category ... entities:` list, with its line. */
  private categorisedEntities(): Map<string, number> {
    const named = new Map<string, number>();
    for (const { lineNo, text } of this.src.findAll(/^\s*%%category\b/)) {
      const m = text.match(/entities\s*:\s*([^;]*)/);
      if (!m?.[1]) continue;
      for (const raw of m[1].split(",")) {
        const name = raw.trim();
        if (name && !named.has(name)) named.set(name, lineNo);
      }
    }
    return named;
  }

  /**
   * The foreign key an entity would link to `parentName` on — the same rule
   * EML148 and `dictionary.generator` use, so a candidate the checker offers is
   * one the directive would actually be able to link.
   */
  private linkColumnTo(entity: EmlEntity, parentName: string): EmlAttribute | undefined {
    const snake = parentName
      .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
      .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
      .toLowerCase();
    return entity.attributes.find(
      (attribute) =>
        attribute.isForeignKey &&
        (attribute.name === `${snake}_id` || attribute.name.startsWith(`${snake}_`))
    );
  }

  /**
   * EML154: a `%%category` the parser will skip entirely.
   *
   * `category.parser.ts` requires a `name:` key and `continue`s without one, so
   * `%%category Sources: DataSource, SchemaEntity` — which reads perfectly well
   * — declares nothing at all. The whole grouping is lost, the entities fall
   * into the default "General" category, and the model checks clean: the
   * directive is a comment Mermaid ignores and a directive the generator
   * ignores too. One published model carried four of them.
   */
  private checkCategoryDirectives(): void {
    for (const { lineNo, text } of this.src.findAll(/^\s*%%category\b/)) {
      const body = text.trim().replace(/^%%\s*category\b\s*/i, "");
      if (!body) continue;

      const keys = body
        .split(";")
        .map((segment) => segment.trim())
        .filter(Boolean)
        .map((segment) => segment.slice(0, segment.indexOf(":")).trim().toLowerCase());

      if (!keys.includes("name")) {
        const shorthand = body.match(/^([^:;]+):\s*(.+)$/);
        this.warn("EML154", "%%category has no `name:` key, so nothing is declared.", {
          line: lineNo,
          hint: shorthand
            ? `Write it as \`%%category name: ${shorthand[1]?.trim()}; entities: ${shorthand[2]?.trim()}\`. Without \`name:\` the parser skips the line and every entity in it falls into the default General category.`
            : "Syntax: %%category name: <Name>; description: …; icon: …; entities: <A>, <B>. `name` is the only required key, and a directive without it is dropped.",
        });
      }
    }
  }

  private checkLineItems(): void {
    const parents = this.declaredParents();
    const categorised = this.categorisedEntities();
    const declared = new Map(this.model.entities.map((e) => [e.name, e]));

    /*
     * EML150: a child named in a %%category.
     *
     * A category is the dashboard's grouping, and `parent:` is the directive
     * that takes a child's dashboard card away. Naming a child in a category
     * therefore asks for a card that the dictionary will not create: the group
     * counts an entity the reader can never open from it. Mechanical, and there
     * is nothing to weigh — the two directives contradict each other.
     */
    for (const [child, parent] of parents) {
      const line = categorised.get(child);
      if (line === undefined || !declared.has(child)) continue;
      this.warn(
        "EML150",
        `"${child}" is a line item of "${parent}" but is named in a %%category.`,
        {
          line,
          hint: `A category lists what the dashboard shows, and a child has no card — it is reached by opening a ${parent}. Remove "${child}" from the entities: list.`,
        }
      );
    }

    /*
     * EML155: a line item of a line item.
     *
     * The dictionary has two levels: a child's tab lives one level inside a
     * top-level entity's window, so a child whose parent is itself a child
     * names a window that does not exist. The generator makes the deeper entity
     * a top-level one — its foreign key stays, but it gains a window and a
     * dashboard card and the parent's detail page does not list it — and this
     * says so, because `parent:` reads like a request and is answered as
     * something else. An `info`, never a warning: the result is well defined and
     * may be exactly what the author wants.
     *
     * It mirrors `flattenNestedLineItems` in the generator's parser and has to
     * stay in step with it: only a `parent:` that takes effect counts (a declared
     * parent and a foreign key to it — the cases EML147 and EML148 report
     * otherwise), and the shallowest are taken first, so in a chain of three the
     * second is reported and the third, whose parent is top-level by then, is not.
     */
    const effective = new Map<string, string>();
    for (const [child, parent] of parents) {
      const entity = declared.get(child);
      if (!entity || parent === child || !declared.has(parent)) continue;
      if (this.linkColumnTo(entity, parent)) effective.set(child, parent);
    }
    const depth = (name: string): number => {
      let levels = 0;
      const seen = new Set<string>();
      for (
        let current = effective.get(name);
        current !== undefined && !seen.has(current);
        current = effective.get(current)
      ) {
        seen.add(current);
        levels++;
      }
      return levels;
    };
    const children = new Map(effective);
    for (const child of [...effective.keys()].sort((a, b) => depth(a) - depth(b))) {
      const parent = effective.get(child) as string;
      const grandparent = children.get(parent);
      if (!grandparent) continue;
      children.delete(child);
      const link = this.linkColumnTo(declared.get(child) as EmlEntity, parent);
      this.info(
        "EML155",
        `"${child}" is a line item of "${parent}", which is itself a line item of "${grandparent}", so "${child}" is generated as a top-level entity.`,
        {
          line: this.src.findLine(new RegExp(`^\\s*%%entity\\s+${child}\\s+parent\\s*:`)),
          hint:
            `A line item's tab sits one level inside a top-level entity's window; there is no third level. ` +
            `"${child}" keeps its foreign key ${link?.name} but gets a window and a dashboard card of its own, and the ${parent} page does not list it. ` +
            `If that is what you want, remove the \`parent:\` directive and the note goes; ` +
            `to list it under "${grandparent}" instead, give it a foreign key to "${grandparent}" and declare \`parent: ${grandparent}\`.`,
        }
      );
    }

    /*
     * EML149: an entity shaped like a line item that never says so.
     *
     * The ERD cannot tell a line item from a reference — `InvoiceLine.invoice_id`
     * and `Invoice.patient_id` are both a foreign key with a relationship behind
     * it — so `parent:` is the only place a model can say which it is, and the
     * cost of never saying it is a dashboard card listing every line ever
     * written and a parent record that does not show its own lines.
     *
     * Nothing here can decide it: whether a list of these records away from
     * their owner is useful to anyone is a question about the business, not
     * about the document. So this is an `info` that names the candidate and the
     * parent it would link to, and the author answers it either way. It is
     * deliberately narrow — the entity's name has to *begin* with a declared
     * entity's name (InvoiceLine/Invoice, OrderItem/Order, TeamMember/Team), or
     * end in one of the line-item nouns, and in both cases it has to carry the
     * foreign key the tab would link on. An entity that merely references
     * another stays quiet.
     */
    const LINE_ITEM_NOUNS = /(Line|LineItem|Item|Detail|Entry|Row)s?$/;

    for (const entity of this.model.entities) {
      if (parents.has(entity.name)) continue;

      // Longest match wins: FinancialPlanAssumption belongs to FinancialPlan,
      // not to whatever shorter entity happens to share its first word.
      let candidate: string | undefined;
      for (const other of declared.keys()) {
        if (other === entity.name || other.length < 3) continue;
        if (!entity.name.startsWith(other) || entity.name.length <= other.length) continue;
        if (!this.linkColumnTo(entity, other)) continue;
        if (!candidate || other.length > candidate.length) candidate = other;
      }

      /*
       * The second shape: the noun says line item even though the parent's name
       * is not a prefix of it — RecommendationItem under InvestmentRecommendation.
       * Only then, and only through a foreign key that resolves to a declared
       * entity, so the candidate offered is one `parent:` could link.
       */
      if (!candidate && LINE_ITEM_NOUNS.test(entity.name)) {
        for (const attribute of entity.attributes) {
          if (!attribute.isForeignKey || attribute.isPrimaryKey) continue;
          if (!isForeignKeyColumnName(attribute.name)) continue;
          if (isPersonRoleColumn(attribute.name)) continue;
          const target = this.fkToEntityName(attribute.name);
          const match = [...declared.keys()].find(
            (name) => name !== entity.name && (name === target || name.endsWith(target))
          );
          if (match && this.linkColumnTo(entity, match)) {
            candidate = match;
            break;
          }
        }
      }

      if (!candidate) continue;

      const link = this.linkColumnTo(entity, candidate);
      this.info(
        "EML149",
        `"${entity.name}" looks like a line item of "${candidate}" but declares no parent.`,
        {
          line: this.src.findLine(new RegExp(`^\\s*${entity.name}\\s*\\{`)),
          hint:
            `If a list of every ${entity.name} away from its ${candidate} is not a screen anyone opens, ` +
            `declare \`%%entity ${entity.name} parent: ${candidate}\` — the dictionary then drops its dashboard ` +
            `card and gives it a tab inside the ${candidate} window, linked on ${link?.name}. ` +
            `If it is a thing in its own right, leave it: a reference is the opposite on all three questions (§3.5.1).`,
        }
      );
    }
  }

  // -------------------------------------------------------------------------
  // EML169, EML179: the icon that depicts an entity
  // -------------------------------------------------------------------------

  private checkIcons(): void {
    const own = new Map<string, string>();
    for (const { text, lineNo } of this.src.findAll(/^\s*%%entity\s+\w+\s/)) {
      const match = /^\s*%%entity\s+(\w+)\s+(?:.*;\s*)?icon:\s*([^;]+)/.exec(text);
      if (!match) continue;
      const [, entity = "", name = ""] = match;
      own.set(entity, name.trim());
      if (!isKnownIcon(name)) this.unknownIcon(`%%entity ${entity}`, name, lineNo, entity);
    }
    for (const { text, lineNo } of this.src.findAll(/^\s*%%category\b/)) {
      const name = /\bicon:\s*([^;]+)/.exec(text)?.[1];
      const category = /\bname:\s*([^;]+)/.exec(text)?.[1]?.trim() ?? "";
      if (name && !isKnownIcon(name))
        this.unknownIcon(`%%category ${category}`, name, lineNo, category);
    }

    const taken = new Set([...own.values()].map(iconId));
    for (const entity of this.model.entities) {
      if (own.has(entity.name)) continue;
      const icon = suggestIcon(entity.name, taken);
      taken.add(icon);
      this.warn("EML169", `Entity "${entity.name}" has no %%entity icon:.`, {
        line:
          this.src.findLine(new RegExp(`^\\s*%%entity\\s+${entity.name}\\s`)) ??
          this.src.findLine(new RegExp(`^\\s*${entity.name}\\s*\\{`)),
        context: `${entity.name}=${iconLabel(icon)}`,
        hint: `Add \`%%entity ${entity.name} icon: ${iconLabel(icon)}\`, or another name from https://lucide.dev/icons that depicts it better. It is what the dashboard card, the window heading and the navigation draw: the first thing that tells a person what this is.`,
      });
    }
  }

  private unknownIcon(where: string, name: string, line: number, subject: string): void {
    const icon = iconLabel(nearestIcon(name) ?? suggestIcon(subject));
    this.warn("EML179", `${where} icon: "${name.trim()}" is not an icon lucide has.`, {
      line,
      context: `${name.trim()}=${icon}`,
      hint: `Nothing would be drawn for it. Write \`${icon}\`, or look one up at https://lucide.dev/icons.`,
    });
  }

  // -------------------------------------------------------------------------
  // EML151-EML153: help text, and the two ways a model has none
  // -------------------------------------------------------------------------

  /** `entity_name` or `column_name` as the words a sentence would use. */
  private nameAsWords(name: string): string {
    return name.replace(/[_.]+/g, " ").trim().toLowerCase();
  }

  /**
   * Whether a piece of help says nothing the reader could not already see.
   *
   * Help is the only explanation a generated application has — it becomes
   * `sys_table.description` and `sys_column.description`, the hint under the
   * control, and the whole of the "what it is for" column of the manual. Text
   * that restates the column's own name fills the field and leaves the reader
   * with nothing, and it does it invisibly: coverage looks complete, the
   * checker used to pass, and the manual reads as a list of labels twice.
   *
   * Three shapes, all of them templates rather than sentences anyone wrote
   * about a business. Deliberately narrow — real help that happens to be short
   * ("The day this offer expires.") is not a restatement and does not fire.
   */
  private restatedHelp(subject: string, text: string): string | undefined {
    const [entity = "", column = ""] = subject.split(".");
    const body = text.trim().replace(/\.+$/, "").trim().toLowerCase();
    const own = this.nameAsWords(column || entity);
    const of = entity.toLowerCase();

    if (/^unique identifier( for \w+)?$/.test(body)) return "restates the key";
    if (new RegExp(`^(the )?${escapeRe(own)}( for ${escapeRe(of)})?$`).test(body)) {
      return "is the name again, in prose";
    }
    if (new RegExp(`^${escapeRe(of)} is an? [\\w -]*(record|entity|table|object)\\b`).test(body)) {
      return "is a template sentence, not a description";
    }
    return undefined;
  }

  /*
   * EML645-EML648: help that is there but too slight to be worked from. A
   * reader of the application has nothing but this text, so a window wants
   * what its records are, when one is made and how it is worked.
   */
  private checkHelpDepth(written: ModelHelp): void {
    const words = (text: string) => text.split(/\s+/).filter(Boolean).length;
    const note = (code: string, message: string, line: number | undefined, hint: string) =>
      this.info(code, message, { line, hint });

    if (this.model.entities.length === 0) return;
    if (!written.application || words(written.application) < HELP_WORDS.application) {
      note(
        "EML645",
        `The application has no %%meta help: of ${HELP_WORDS.application} words or more.`,
        undefined,
        "Add `%%meta help: …` lines: what the business does, who works in the application, how work moves through it."
      );
    }
    for (const entity of this.model.entities) {
      const window = written.entities.get(entity.name);
      if (window && words(window.text) < HELP_WORDS.window) {
        note(
          "EML646",
          `%%entity ${entity.name} help: is under ${HELP_WORDS.window} words.`,
          window.line,
          "Add further `%%entity … help:` lines: what a record is, when one is made and by whom, how it is worked, what depends on it."
        );
      }
      const tab = written.tabs.get(entity.name);
      if (!tab || words(tab.text) < HELP_WORDS.tab) {
        note(
          "EML648",
          `${entity.name} has no %%tab help: of ${HELP_WORDS.tab} words or more.`,
          tab?.line ?? window?.line,
          `Add \`%%tab ${entity.name} help: …\`: what a person does on this tab, in what order, and what to check before saving.`
        );
      }
      const slight = entity.attributes
        .filter((a) => !a.isPrimaryKey && !MANAGED_COLUMN_NAMES.has(a.name.toLowerCase()))
        .filter((a) => {
          const field = written.fields.get(`${entity.name}.${a.name}`);
          return field && words(field.text) < HELP_WORDS.field;
        })
        .map((a) => a.name);
      if (slight.length > 0) {
        note(
          "EML647",
          `${entity.name} has ${slight.length} %%field help: under ${HELP_WORDS.field} words: ${slight.slice(0, 6).join(", ")}${slight.length > 6 ? ", …" : ""}.`,
          window?.line,
          "Say what is expected in the field, why it matters in this business, and what reads it."
        );
      }
    }
  }

  private checkHelpText(): void {
    /* The columns the generator adds itself. A model does not describe them —
       EML103 reports declaring one at all — so they are not counted as missing
       help. `id` is the exception the set already handles: a declared primary
       key is the model's own. */

    const written = readHelp(this.src.text());
    const entityHelp = written.entities;
    const fieldHelp = written.fields;
    this.checkHelpDepth(written);

    for (const entity of this.model.entities) {
      const entityLine = this.src.findLine(new RegExp(`^\\s*${entity.name}\\s*\\{`));

      /*
       * EML152: an entity nobody described.
       *
       * `%%entity <Name> help:` is compiled to `sys_table.description` and is
       * the opening paragraph of that entity's section in the generated manual.
       * Without it the manual opens on a placeholder, and the only moment
       * anybody knew what the entity was for has passed.
       */
      const help = entityHelp.get(entity.name);
      if (!help) {
        this.warn("EML152", `Entity "${entity.name}" has no %%entity help:.`, {
          line: entityLine,
          hint: `Add \`%%entity ${entity.name} help: …\` — what this record is for in the business, when one is created, and what distinguishes it from the entities it sounds like. It becomes sys_table.description and opens the entity's section of the manual.`,
        });
      } else {
        const why = this.restatedHelp(entity.name, help.text);
        if (why) {
          this.warn("EML151", `%%entity ${entity.name} help: ${why}.`, {
            line: help.line,
            hint: `"${help.text.trim().slice(0, 60)}" tells a reader nothing the entity name did not. Say what the business does with these records — the domain knowledge behind the name is the whole reason this line exists.`,
          });
        }
      }

      /*
       * EML153: the columns nobody described, reported once for the entity.
       *
       * One diagnostic per column would bury every other finding on a model
       * that skipped help entirely — which is the common case, because it is
       * the most-skipped part of a model. The columns are named instead.
       */
      const undocumented = entity.attributes
        .filter((attribute) => !MANAGED_COLUMN_NAMES.has(attribute.name.toLowerCase()))
        /* The key is excluded. It is a uuid the generator issues, read-only on
           every form, and "the record's key" is the only thing anyone could
           write about it — which is the restatement EML151 exists to refuse. */
        .filter((attribute) => !attribute.isPrimaryKey)
        .filter((attribute) => !fieldHelp.has(`${entity.name}.${attribute.name}`))
        .map((attribute) => attribute.name);

      if (undocumented.length > 0) {
        const shown = undocumented.slice(0, 6).join(", ");
        const rest = undocumented.length > 6 ? `, and ${undocumented.length - 6} more` : "";
        this.warn(
          "EML153",
          `${entity.name} has ${undocumented.length} column${undocumented.length === 1 ? "" : "s"} with no %%field help:.`,
          {
            line: entityLine,
            hint: `Add \`%%field ${entity.name}.<column> help: …\` for ${shown}${rest}. Each becomes sys_column.description — the hint under the control and the column's row in the manual — and a column without one prints a dash.`,
          }
        );
      }

      for (const attribute of entity.attributes) {
        const field = fieldHelp.get(`${entity.name}.${attribute.name}`);
        if (!field) continue;
        const why = this.restatedHelp(`${entity.name}.${attribute.name}`, field.text);
        if (why) {
          this.warn("EML151", `%%field ${entity.name}.${attribute.name} help: ${why}.`, {
            line: field.line,
            hint: `"${field.text.trim().slice(0, 60)}" repeats the column name. Say why the value matters, what is expected in it, and what happens downstream — a reference column should say what the reference is *for*, not that it is one.`,
          });
        }
      }
    }
  }

  /**
   * Whether a section's help only restates its heading — `Contact`,
   * `Contact details`, `The contact fields.` under a section called Contact.
   */
  private restatedSectionHelp(name: string, text: string): boolean {
    const own = this.nameAsWords(name);
    const body = text
      .trim()
      .replace(/\.+$/, "")
      .trim()
      .toLowerCase()
      .replace(/^(the|all)\s+/, "")
      .replace(/\s+(fields?|information|info|details|data|section|columns?)$/, "")
      .trim();
    return body === own || body === "";
  }

  /**
   * EML170-EML177: `%%section`, the form's layout.
   *
   * Sections are part of the Application Dictionary — the third layer under a
   * column and a field — so three of these codes are dictionary completeness:
   * an entity with no sections (EML170), columns no row places (EML172), and a
   * section with no help (EML177). The rest are errors in the directive itself.
   * The reading of a line is `language/sections.ts`, shared with the generator.
   */
  private checkSectionDirectives(): void {
    const directives = parseSectionDirectives(this.src.text());
    const declared = new Map(this.model.entities.map((entity) => [entity.name, entity]));

    for (const directive of directives) {
      if (directive.missing.length > 0) {
        this.error(
          "EML171",
          `%%section is missing ${directive.missing.map((key) => `\`${key}:\``).join(", ")}.`,
          {
            line: directive.line,
            hint: "Syntax: %%section entity: <Entity>; name: <Label>; help: <what this section is for>; rows: <column>, <column> | <column>. Rows are separated by `|`, the one or two columns of a row by `,`.",
          }
        );
        continue;
      }
      if (directive.entity && !declared.has(directive.entity)) {
        this.error(
          "EML173",
          `%%section names entity "${directive.entity}", which is not declared.`,
          {
            line: directive.line,
            hint: "Use the entity's name exactly as the erDiagram declares it — it is case-sensitive, like every other directive's.",
          }
        );
      }
    }

    const byEntity = sectionsByEntity(directives);
    const stateFieldsByEntity = this.stateFields();

    for (const entity of this.model.entities) {
      const entityLine = this.src.findLine(new RegExp(`^\\s*${entity.name}\\s*\\{`));
      const sections = byEntity.get(entity.name);
      // The state field is shown read-only in the form's header, never in its
      // body, so no row places it and its absence from every row is correct.
      const stateField = stateFieldsByEntity.get(entity.name);
      const columns = entity.attributes.filter(
        (attribute) => !attribute.isPrimaryKey && attribute.name !== stateField
      );

      if (!sections || sections.length === 0) {
        if (columns.length === 0) continue;
        this.warn(
          "EML170",
          `Entity "${entity.name}" declares no %%section, so its form is one flat list.`,
          {
            line: entityLine,
            hint: `Add \`%%section entity: ${entity.name}; name: <Label>; help: …; rows: <a>, <b> | <c>\` lines placing every column but the key — two per row, a row of one for text that needs the width. The sections are the form a person uses all day, and the model is the only place they are decided.`,
          }
        );
        continue;
      }

      const known = new Set(entity.attributes.map((attribute) => attribute.name));
      const key = entity.attributes.find((attribute) => attribute.isPrimaryKey)?.name;
      const placed = new Set<string>();

      for (const section of sections) {
        if (!section.help) {
          this.warn("EML177", `%%section "${entity.name}.${section.name}" has no help:.`, {
            line: section.lines[0],
            hint: "Add `help: …` — what this part of the form is for, and what has to be true before it is complete. It is printed under the section's heading.",
          });
        } else if (this.restatedSectionHelp(section.name, section.help)) {
          this.warn(
            "EML177",
            `%%section "${entity.name}.${section.name}" help: restates its name.`,
            {
              line: section.lines[0],
              hint: `"${section.help.trim().slice(0, 60)}" repeats the heading. Say what the person filling it in is doing there.`,
            }
          );
        }
      }

      for (const directive of directives) {
        if (directive.entity !== entity.name || !directive.rows) continue;
        for (const row of directive.rows) {
          if (row.length > 2) {
            this.error(
              "EML174",
              `%%section row "${row.join(", ")}" of ${entity.name} has ${row.length} columns; a row holds one or two.`,
              {
                line: directive.line,
                hint: "The form is a two-column grid. Split the row with `|` — pair what is filled in together, and give a long column a row of its own.",
              }
            );
          }
          for (const column of row) {
            if (column === key) {
              this.error(
                "EML176",
                `%%section places "${entity.name}.${column}", the primary key.`,
                {
                  line: directive.line,
                  hint: "The key is a generated uuid that no form shows. Leave it out of every row.",
                }
              );
              continue;
            }
            if (!known.has(column)) {
              const near = [...known].find(
                (name) => name.toLowerCase() === column.toLowerCase().replace(/\s+/g, "_")
              );
              this.error(
                "EML176",
                `%%section places "${entity.name}.${column}", which ${entity.name} does not declare.`,
                {
                  line: directive.line,
                  hint: near
                    ? `Did you mean \`${near}\`? Rows name columns exactly as the erDiagram declares them.`
                    : `Rows name columns of ${entity.name} exactly as the erDiagram declares them: ${[...known].filter((name) => name !== key).join(", ")}.`,
                }
              );
              continue;
            }
            if (column === stateField) {
              this.warn(
                "EML178",
                `%%section places "${entity.name}.${column}", the state field, in the form body.`,
                {
                  line: directive.line,
                  hint: `Remove ${column} from the row. The state is shown read-only in the header of ${entity.name}'s form and as a column of its list, and only background workflows change it — a field in the body would offer a change nobody may make.`,
                }
              );
              continue;
            }
            if (placed.has(column)) {
              this.warn("EML175", `"${entity.name}.${column}" is placed in two %%section rows.`, {
                line: directive.line,
                hint: "A field appears once on a form. The first placement is used; remove this one.",
              });
              continue;
            }
            placed.add(column);
          }
        }
      }

      const unplaced = columns
        .map((attribute) => attribute.name)
        .filter((name) => !placed.has(name));
      if (unplaced.length > 0) {
        const last = sections[sections.length - 1];
        this.warn(
          "EML172",
          `${entity.name} leaves ${unplaced.length} column${unplaced.length === 1 ? "" : "s"} out of every %%section: ${unplaced.join(", ")}.`,
          {
            line: last?.lines[last.lines.length - 1],
            hint: `Place ${unplaced.join(", ")} in the row ${unplaced.length === 1 ? "it belongs" : "they belong"} to. Unplaced columns are generated into a collapsed "${UNPLACED_SECTION}" section at the end of the form, which nobody designed.`,
          }
        );
      }
    }
  }

  // -------------------------------------------------------------------------
  // EML200-EML219: %%hook directive checks
  // -------------------------------------------------------------------------

  private checkHooks(): void {
    const entityNames = new Set(this.model.entities.map((e) => e.name));
    const entityAttrMap = new Map<string, Set<string>>();
    for (const e of this.model.entities) {
      entityAttrMap.set(e.name, new Set(e.attributes.map((a) => a.name)));
    }
    const seenHooks = new Map<string, number>(); // "entity|type|handler" → line

    // One handler may work on several states, each in a workflow of its own (`status:`); twice
    // for the same state, or twice on a plain save, is still a duplicate.
    const perState = new Set<string>();
    const places = new Map<string, string[]>();
    for (const hook of this.sectionHooks()) {
      const key = `${hook.entity}|${hook.type}|${hook.handler}`;
      places.set(key, [...(places.get(key) ?? []), hook.status ?? ""]);
    }
    for (const [key, states] of places) {
      if (states.length > 1 && new Set(states).size === states.length) perState.add(key);
    }

    for (const hook of this.model.hooks) {
      const hookLine = this.src.findLine(
        new RegExp(`%%hook\\s+${hook.type}\\s+${hook.handler}\\s+on\\s+${hook.entity}`)
      );

      // EML200: Hook type must be valid
      if (!this.validHookTypes.has(hook.type)) {
        this.error("EML200", `Unknown hook type "${hook.type}" in %%hook.`, {
          line: hookLine,
          hint: `Valid hook types: ${[...this.validHookTypes].join(", ")}.`,
        });
      }

      // EML201: Handler name must be a valid identifier
      if (!this.identRe.test(hook.handler)) {
        this.error("EML201", `Invalid hook handler name "${hook.handler}".`, {
          line: hookLine,
          hint: "Handler names must match ^[A-Za-z_][A-Za-z0-9_]*$ (camelCase recommended).",
        });
      }

      // EML202: Entity must be declared
      if (!entityNames.has(hook.entity)) {
        this.warn(
          "EML202",
          `%%hook "${hook.handler}" references undeclared entity "${hook.entity}".`,
          {
            line: hookLine,
            hint: `Declare "${hook.entity}" in the erDiagram section.`,
          }
        );
      }

      // EML203: Field params must reference declared attributes
      if (hook.fields.length > 0 && entityNames.has(hook.entity)) {
        const attrs = entityAttrMap.get(hook.entity);
        for (const field of hook.fields) {
          if (attrs && !attrs.has(field)) {
            this.warn(
              "EML203",
              `%%hook "${hook.handler}" references undeclared field "${hook.entity}.${field}".`,
              {
                line: hookLine,
                hint: `Add "${field}" to "${hook.entity}", or check for a typo.`,
              }
            );
          }
        }
      }

      // EML204: Duplicate hooks (same entity + type + handler)
      const hookKey = `${hook.entity}|${hook.type}|${hook.handler}`;
      if (perState.has(hookKey)) {
        continue;
      } else if (seenHooks.has(hookKey)) {
        this.warn("EML204", `Duplicate hook: "${hook.type} ${hook.handler} on ${hook.entity}".`, {
          line: hookLine,
          hint: `Already declared on line ${seenHooks.get(hookKey)}. Remove the duplicate.`,
        });
      } else {
        seenHooks.set(hookKey, hookLine ?? 0);
      }
    }
  }

  // -------------------------------------------------------------------------
  // -------------------------------------------------------------------------
  // EML210-EML219: %%rbac directive checks
  //
  // These matter more than most: a %%rbac rule that does not compile is not a
  // rule that does nothing, it is an access restriction the author believes is
  // in place and is not. Every one of these is an error rather than a warning
  // for that reason.
  // -------------------------------------------------------------------------

  /**
   * Entity → its state field, for every entity a `kind: state` workflow drives.
   * See language/state-field.ts: that column is system-managed.
   */
  private stateFields(): Map<string, string> {
    const fields = new Map<string, string>();
    for (const wf of this.model.workflows) {
      if (wf.kind !== "state" || !wf.entity) continue;
      const entity = this.model.entities.find((candidate) => candidate.name === wf.entity);
      const field = entity && stateFieldOf(entity.attributes.map((attribute) => attribute.name));
      if (field) fields.set(wf.entity, field);
    }
    return fields;
  }

  /** The states an entity's machines end (`x --> [*]`) — its Final states. */
  private finalStates(entity: string): string[] {
    return this.model.workflows
      .filter((wf) => wf.entity === entity && wf.kind === "state")
      .flatMap((wf) => wf.transitions.filter((t) => t.to === "[*]").map((t) => t.from));
  }

  private checkRbac(): void {
    const entityNames = new Set(this.model.entities.map((e) => e.name));
    const crudOps = new Set([
      "create",
      "insert",
      "add",
      "read",
      "view",
      "select",
      "list",
      "update",
      "edit",
      "write",
      "modify",
      "delete",
      "remove",
      "destroy",
      "*",
      "all",
      "any",
    ]);

    /** The moves an entity's state machines draw — `[*]` edges are not moves. */
    const movesOf = (entity: string) => {
      const moves: Array<{ workflow: string; from: string; to: string; event?: string }> = [];
      for (const wf of this.model.workflows) {
        if (wf.entity !== entity || wf.kind !== "state") continue;
        for (const t of wf.transitions) {
          if (t.from === "[*]" || t.to === "[*]") continue;
          moves.push({ workflow: wf.name, from: t.from, to: t.to, event: t.event });
        }
      }
      return moves;
    };
    /** `entity:from->to` for every move some `%%rbac` line names — EML511 reports the rest. */
    const guarded = new Set<string>();

    for (const { lineNo, text } of this.src.findAll(/^\s*%%rbac\b/)) {
      const m = text
        .trim()
        .match(/^%%rbac\s+(\S+)\s+on\s+([A-Za-z_]\w*)\.([A-Za-z_*][\w-]*(?:->[A-Za-z_]\w*)?)\s*$/);
      if (!m) {
        this.error("EML210", `Invalid %%rbac syntax: "${text.trim()}"`, {
          line: lineNo,
          hint: "Syntax: %%rbac <roleExpr> on <Entity>.<op>   e.g.  %%rbac role:admin on Order.delete",
          context: text.trim(),
        });
        continue;
      }

      const [roleExpr, entity, target] = caps(m, 3);

      // EML211: the role expression must name at least one role.
      const roles = roleExpr
        .split("|")
        .map((part) =>
          part
            .trim()
            .replace(/^role:/i, "")
            .trim()
        )
        .filter(Boolean);
      if (roles.length === 0) {
        this.error("EML211", `%%rbac on ${entity}.${target} names no role.`, {
          line: lineNo,
          hint: "A rule with no roles can never be satisfied, so it locks the operation for everyone.",
        });
        continue;
      }
      if (!this.validRoleExpr.test(roleExpr) && !/^[A-Za-z][\w|:]*$/.test(roleExpr)) {
        this.warn("EML212", `%%rbac role expression "${roleExpr}" may be malformed.`, {
          line: lineNo,
          hint: "Format: role:<name> or role:<a>|<b> or role:<a>|role:<b>",
        });
      }

      // EML213: the entity must exist.
      if (!entityNames.has(entity)) {
        this.error("EML213", `%%rbac references undeclared entity "${entity}".`, {
          line: lineNo,
          hint: `Declare "${entity}" in the erDiagram section, or check the spelling.`,
        });
        continue;
      }

      // EML214: the target must be a CRUD operation, a move the entity's state
      // machine draws (by its event, or `from->to` for an edge with no label), or
      // `reopen` (Final back to Draft). A move named here is the button only these
      // roles see; the line is seeded into sys_access_grant.
      const lower = target.toLowerCase();
      if (crudOps.has(lower)) continue;

      // The same reading as compileRbac: an edge the model labels wins (its own
      // `reopen` included), and a Final state back to Draft is the lifecycle's reopen.
      const moves = movesOf(entity);
      const arrow = /^(\w+)->(\w+)$/.exec(target);
      const named = arrow
        ? moves.filter((move) => move.from === arrow[1] && move.to === arrow[2])
        : moves.filter(
            (move) => move.event && normalizeEvent(move.event) === normalizeEvent(target)
          );
      if (named.length > 0) {
        for (const move of named) guarded.add(`${entity}:${move.from}->${move.to}`);
        continue;
      }
      const finals = this.finalStates(entity);
      if (arrow && finals.includes(arrow[1]!) && arrow[2]!.toLowerCase() === LIFECYCLE_DRAFT)
        continue;
      if (!arrow && normalizeEvent(target) === REOPEN_EVENT && finals.length > 0) continue;

      const offered = [
        ...new Set(
          moves.map((move) =>
            move.event ? normalizeEvent(move.event) : `${move.from}->${move.to}`
          )
        ),
      ];
      this.error(
        "EML214",
        `%%rbac on ${entity}.${target} names neither a CRUD operation nor a move of ${entity}.`,
        {
          line: lineNo,
          hint: offered.length
            ? `Use one of create, read, update, delete, * — or a move of ${entity}: ${offered.join(", ")}, ${REOPEN_EVENT}.`
            : `Use one of create, read, update, delete, * — ${entity} declares no state machine to move along.`,
        }
      );
    }

    // EML511: a move no %%rbac line names is open to anyone who may update the
    // entity, and the administrator. That is a sound default, so this is a note:
    // it says which buttons every editor will see, so the choice is a visible one.
    for (const wf of this.model.workflows) {
      if (wf.kind !== "state" || !wf.entity || !entityNames.has(wf.entity)) continue;
      const open = movesOf(wf.entity).filter(
        (move) => move.workflow === wf.name && !guarded.has(`${wf.entity}:${move.from}->${move.to}`)
      );
      if (open.length === 0) continue;
      const names = open.map((move) =>
        move.event ? normalizeEvent(move.event) : `${move.from}->${move.to}`
      );
      this.info(
        "EML511",
        `${open.length} move${open.length === 1 ? "" : "s"} of "${wf.name}" ${open.length === 1 ? "is" : "are"} open to anyone who may update ${wf.entity}: ${[...new Set(names)].join(", ")}.`,
        {
          line: this.src.findLine(new RegExp(`^%%workflow\\s+${wf.name}\\b`)),
          hint: `To limit a button to the roles that own it, add  %%rbac role:<role> on ${wf.entity}.<move>  — the move is its event, or from->to for an edge with no label.`,
        }
      );
    }
  }

  /**
   * EML308: a report names its own columns. A result column carrying the name of
   * a column of an entity the report reads is that entity's definition shown as
   * a report, and a change to the entity silently changes the report.
   */
  private checkReportAliases(
    name: string,
    subject: string | undefined,
    sql: string,
    line: number | undefined
  ): void {
    const read = this.model.entities.filter(
      (e) => new RegExp(`\\bbus_${e.tableName}\\b`, "i").test(sql) || e.name === subject
    );
    if (read.length === 0) return;
    const columns = new Set<string>(MANAGED_REPORT_COLUMNS);
    for (const entity of read) {
      for (const attribute of entity.attributes) columns.add(attribute.name.toLowerCase());
    }
    const reused = reportOutputs(sql)
      .map((o) => o.name)
      .filter((o) => o === "*" || columns.has(o));
    if (reused.length === 0) return;
    this.warn(
      "EML308",
      `%%report "${name}" returns ${reused.map((o) => `"${o}"`).join(", ")} under ${reused.length === 1 ? "an entity's column name" : "entity column names"}.`,
      {
        line,
        hint: 'Give every column of a report its own name: "status AS claim_status". Point x: and y: at those names, and never SELECT *.',
      }
    );
  }

  // EML290-EML299: %%report directive checks
  // -------------------------------------------------------------------------
  //
  // A %%report is the one directive whose payload is executed verbatim against
  // a database this checker cannot see, so what it can check is the shape: that
  // the query exists, that it selects something, that a chart names the columns
  // it plots, and that the entity it claims to be about is one the model
  // declares. Everything past that is the database's answer, not the language's.

  // -------------------------------------------------------------------------
  // EML620-EML624: %%tab and %%entity label: (language/dictionary-directives.ts)
  // -------------------------------------------------------------------------

  // EML690-EML693: %%translate, and the languages %%meta declares.
  private checkTranslations(): void {
    const translations = readTranslations(this.src.text());
    for (const problem of translations.problems) {
      const code = problem.code === "EML690" ? "EML690" : "EML691";
      this.warn(code, problem.message, { line: problem.line });
    }
    if (translations.languages.length === 0) return;
    const required = modelLabels(this.src.text(), this.model);
    const help = modelHelpSentences(this.src.text(), this.model);
    for (const language of translations.languages) {
      const unsaid = untranslatedHelp(language, help, translations);
      if (unsaid.length > 0) {
        const shown = unsaid.slice(0, 10).map((sentence) => `"${sentence}"`);
        const rest = unsaid.length - shown.length;
        this.warn(
          "EML693",
          `${unsaid.length} help sentence(s) have no translation into "${language}": ${shown.join(" ")}${rest > 0 ? ` and ${rest} more.` : ""}`,
          {
            hint: `Add one line for each:  %%translate ${language} help: <English sentence> => <translation>`,
          }
        );
      }
      const missing = untranslatedLabels(language, required, translations);
      if (missing.length === 0) continue;
      this.warn(
        "EML692",
        `${missing.length} label(s) have no translation into "${language}": ${missing.join("; ")}.`,
        { hint: `Add one line for each:  %%translate ${language}: <English label> = <translation>` }
      );
    }
  }

  private checkTabDirectives(): void {
    const columnsOf = new Map(
      this.model.entities.map((e) => [
        e.name,
        new Set([
          ...e.attributes.map((a) => a.name),
          // Managed columns every table carries, which a list may order by.
          "created_at",
          "updated_at",
          "created_by",
          "updated_by",
          "doc_status",
        ]),
      ])
    );
    for (const { lineNo, text } of this.src.findAll(/^\s*%%tab\b/)) {
      const parsed = parseTabLine(text);
      if (!parsed) {
        this.error("EML621", `Invalid %%tab syntax: "${text.trim()}"`, {
          line: lineNo,
          hint: "Syntax: %%tab <Entity> <order|where|readOnly|insert>: <value>",
        });
        continue;
      }
      const columns = columnsOf.get(parsed.entity);
      if (!columns) {
        this.error("EML620", `%%tab names undeclared entity "${parsed.entity}".`, {
          line: lineNo,
          hint: `Declare "${parsed.entity}" in the erDiagram, or check the spelling.`,
        });
        continue;
      }
      const reading = readTabValue(parsed.key, parsed.raw);
      if (!reading.ok) {
        this.error("EML621", `%%tab ${parsed.entity}: ${reading.reason}.`, { line: lineNo });
        continue;
      }
      if (parsed.key === "order" || parsed.key === "where") {
        const problems =
          parsed.key === "order"
            ? orderClauseProblems(parsed.raw, columns)
            : whereClauseProblems(parsed.raw, columns);
        const onlyFirst = problems.filter((p) => p.startsWith("only the first term"));
        const faults = problems.filter((p) => !p.startsWith("only the first term"));
        if (faults.length > 0) {
          this.error("EML622", `%%tab ${parsed.entity} ${parsed.key}: ${faults.join("; ")}.`, {
            line: lineNo,
            hint:
              parsed.key === "order"
                ? "order: is `column [ASC|DESC]`, naming a column of the entity."
                : "where: is `column=operator:value`, comma-separated; operators: equals, notEquals, contains, startsWith, endsWith, gt, gte, lt, lte, isNull, isNotNull.",
          });
        } else if (onlyFirst.length > 0 && splitClauses(parsed.raw).length > 1) {
          this.warn(
            "EML623",
            `%%tab ${parsed.entity} order: only its first term orders the list.`,
            {
              line: lineNo,
              hint: "A list is ordered by one column; keep the one that matters.",
            }
          );
        }
      }
    }

    // EML625: a locked tab on an entity other entities point at. Their records
    // need a parent written through the API, which the lock refuses.
    const locked = new Map<string, number>();
    for (const { lineNo, text } of this.src.findAll(/^\s*%%tab\b/)) {
      const parsed = parseTabLine(text);
      if (!parsed) continue;
      const v = parsed.raw.toLowerCase();
      const locks =
        (parsed.key === "readOnly" && /^(true|yes|y)$/.test(v)) ||
        (parsed.key === "insert" && /^(false|no|n)$/.test(v));
      if (locks) locked.set(parsed.entity, lineNo);
    }
    for (const [name, lineNo] of locked) {
      const children = this.model.relationships
        .filter((r) => r.source === name && r.target !== name)
        .map((r) => r.target);
      if (children.length > 0) {
        this.warn(
          "EML625",
          `%%tab ${name} is locked, and ${[...new Set(children)].join(", ")} reference it.`,
          {
            line: lineNo,
            hint: `No ${name} can be created through the application, so a record that must point at one can only use those already seeded or imported. Lock a tab only on an entity nothing else needs a new one of.`,
          }
        );
      }
    }

    // EML624: a label the seed would mangle.
    for (const { lineNo, text } of this.src.findAll(/^\s*%%entity\s+\w+\s+label\s*:/)) {
      const label = text.replace(/^\s*%%entity\s+\w+\s+label\s*:/, "").trim();
      if (!label || /['"<>&`\\]/.test(label)) {
        this.warn(
          "EML624",
          `%%entity label: "${label}" is empty or holds a quote, an angle bracket, an ampersand or a backslash.`,
          {
            line: lineNo,
            hint: "A label is the words on a window and a tab; write them plainly.",
          }
        );
      }
    }
  }

  // -------------------------------------------------------------------------
  // EML640: %%enum labels
  // -------------------------------------------------------------------------

  private checkEnumLabels(): void {
    for (const { lineNo, text } of this.src.findAll(/^\s*%%enum\s+\w+\s*:/)) {
      const raw = text.replace(/^\s*%%enum\s+\w+\s*:/, "");
      if (!raw.includes("=")) continue;
      const values = parseEnumValues(raw);
      const seen = new Map<string, string>();
      for (const v of values) {
        const label = (v.label ?? v.value).toLowerCase();
        const other = seen.get(label);
        if (other !== undefined && other !== v.value) {
          this.warn(
            "EML640",
            `%%enum values "${other}" and "${v.value}" are both shown as "${v.label ?? v.value}".`,
            {
              line: lineNo,
              hint: "Two values a person cannot tell apart in the dropdown are one choice too many. Give each its own label.",
            }
          );
        }
        seen.set(label, v.value);
      }
    }
  }

  // -------------------------------------------------------------------------
  // EML641-EML643: %%role
  // -------------------------------------------------------------------------

  private checkRoleDirectives(): void {
    const declared = new Set<string>();
    for (const { text } of this.src.findAll(/^\s*%%rbac\b/)) {
      const m = text.trim().match(/^%%rbac\s+(\S+)/);
      for (const part of (m?.[1] ?? "").split("|")) {
        const name = part
          .replace(/^role:/, "")
          .trim()
          .toLowerCase();
        if (name) declared.add(name);
      }
    }
    for (const { lineNo, text } of this.src.findAll(/^\s*%%role\b/)) {
      const parsed = parseRoleLine(text);
      if (!parsed || !(ROLE_KEYS as readonly string[]).includes(parsed.key)) {
        this.error("EML642", `Invalid %%role line: "${text.trim()}"`, {
          line: lineNo,
          hint: "Syntax: %%role <role> help: <sentence>   |   %%role <role> master: true|false",
        });
        continue;
      }
      if (parsed.key === "help" && !parsed.raw) {
        this.error("EML642", `%%role ${parsed.role} help: needs a sentence.`, { line: lineNo });
        continue;
      }
      if (parsed.key === "master" && !/^(true|false|yes|no|y|n)$/i.test(parsed.raw)) {
        this.error(
          "EML642",
          `%%role ${parsed.role} master: takes true or false, not "${parsed.raw}".`,
          {
            line: lineNo,
          }
        );
        continue;
      }
      if (!declared.has(parsed.role.toLowerCase())) {
        this.warn("EML641", `%%role ${parsed.role} describes a role no %%rbac line names.`, {
          line: lineNo,
          hint: "Roles are created by %%rbac; %%role only describes them. Name the role on an %%rbac line, or check the spelling.",
        });
      }
      if (parsed.key === "master" && /^(true|yes|y)$/i.test(parsed.raw)) {
        this.info(
          "EML643",
          `%%role ${parsed.role} master: true — every account holding it bypasses every %%rbac restriction.`,
          {
            line: lineNo,
            hint: "That is the administrator's power. Keep it for a role that genuinely needs it.",
          }
        );
      }
    }
  }

  // -------------------------------------------------------------------------
  // EML660-EML662: %%config
  // -------------------------------------------------------------------------

  private checkConfigDirectives(): void {
    const seen = new Map<string, number>();
    for (const { lineNo, text } of this.src.findAll(/^\s*%%config\b/)) {
      const parsed = parseConfigLine(text);
      if (!parsed) {
        this.error("EML660", `Invalid %%config syntax: "${text.trim()}"`, {
          line: lineNo,
          hint: "Syntax: %%config <SETTING>: <value>",
        });
        continue;
      }
      if (isSecretConfigKey(parsed.key)) {
        this.error(
          "EML661",
          `%%config ${parsed.key} names a secret; a model is committed, shared and published.`,
          {
            line: lineNo,
            hint: "Set it in the deployment's environment or in Admin → System Config. The line is removed (auto-fixed).",
          }
        );
        continue;
      }
      const reading = readConfigValue(parsed.key, parsed.raw);
      if (!reading.ok) {
        this.error("EML660", `%%config: ${reading.reason}.`, { line: lineNo });
        continue;
      }
      const earlier = seen.get(parsed.key);
      if (earlier !== undefined) {
        this.warn(
          "EML662",
          `%%config ${parsed.key} is set twice; the later one (line ${lineNo}) wins.`,
          {
            line: earlier,
            hint: "Delete the earlier line (auto-fixed).",
          }
        );
      }
      seen.set(parsed.key, lineNo);
    }
  }

  private checkReportDirectives(): void {
    const entityNames = new Set(this.model.entities.map((e) => e.name));
    const seen = new Map<string, number>();
    // The platform upserts a query, report and chart by title, so two reports with one title collapse into
    // one row and the reporting pack is refused. The name is the key and is checked below; the title is
    // what a person reads, and it is what the platform keys on.
    const byTitle = new Map<string, string>();

    // A malformed line — no sql:, no name, an unknown chart type — is reported
    // by the parser as EML290/EML291/EML296, with its line. Re-scanning the raw
    // text here would report each of those twice, which reads as two faults in
    // one line. What is left is everything that needs the parsed model.

    for (const report of this.model.reports) {
      const lineNo = this.src.findLine(new RegExp(`%%report\\s+${report.name}\\b`));

      // EML292: a duplicate name silently replaces the earlier report when the
      // pack is keyed, so the author loses one and is never told which.
      const previous = seen.get(report.name);
      if (previous !== undefined) {
        this.error("EML292", `%%report "${report.name}" is declared more than once.`, {
          line: lineNo,
          hint: "Report names are keys. Give the second one its own name.",
        });
      }
      seen.set(report.name, lineNo ?? 0);

      const titleKey = report.title.trim().toLowerCase();
      const sameTitle = byTitle.get(titleKey);
      if (sameTitle !== undefined && sameTitle !== report.name) {
        this.error(
          "EML292",
          `%%report "${report.name}" has the same title as "${sameTitle}" ("${report.title}").`,
          {
            line: lineNo,
            hint: "The reporting platform keeps one report per title, so these would collapse into one. Retitle one of them.",
          }
        );
      } else if (sameTitle === undefined) {
        byTitle.set(titleKey, report.name);
      }

      // EML293: the query must actually select something.
      if (!/^\s*(select|with)\b/i.test(report.sql)) {
        this.error("EML293", `%%report "${report.name}" does not begin with SELECT or WITH.`, {
          line: lineNo,
          hint: "A report reads. Anything that writes belongs in a rule or a hook, not in a report the platform will run on a schedule.",
        });
      } else if (hasStatementBreak(report.sql)) {
        this.error("EML293", `%%report "${report.name}" holds more than one SQL statement.`, {
          line: lineNo,
          hint: "Keep the one SELECT. A second statement after a semicolon would run too, so the generator leaves the report out.",
        });
      }

      // EML294: a chart has to say what it plots.
      if (report.chart && (!report.x || !report.y)) {
        this.error(
          "EML294",
          `%%report "${report.name}" declares chart: ${report.chart} but not both x: and y:.`,
          {
            line: lineNo,
            hint: "A chart needs the two result columns it draws: x: <column> y: <column>. Drop chart: to keep it as a table.",
          }
        );
      }

      this.checkReportAliases(report.name, report.entity, report.sql, lineNo);
      this.checkMobileValue("report", report.name, report.mobile, lineNo);

      // EML295: an entity that does not exist is almost always a typo, and it
      // silently drops the report out of that entity's group.
      if (report.entity && !entityNames.has(report.entity)) {
        this.warn(
          "EML295",
          `%%report "${report.name}" names entity "${report.entity}", which this model does not declare.`,
          {
            line: lineNo,
            hint: "entity: is used to group the report with its entity. Correct the name, or drop the key if the report spans several.",
          }
        );
      }
    }
  }

  // -------------------------------------------------------------------------
  // EML297-EML299: %%dashboard directives, and the per-role reporting minimums
  // -------------------------------------------------------------------------
  //
  // Reporting is mandatory and covers the whole domain: every declared role gets
  // at least REPORTS_PER_ROLE charted `%%report` directives it can run, and at
  // least DASHBOARDS_PER_ROLE dashboards of its own. The shape of a `%%dashboard`
  // is an error (EML297); falling short of a minimum is a warning (EML298,
  // EML299) that the audit treats as a gap, like the dictionary-completeness
  // codes, because the generator would still accept the model and the role would
  // simply be left unable to ask anything about its own work.

  /** Role name as `%%rbac` and the generator compare it: case, spaces and hyphens ignored. */
  private static roleKey(role: string): string {
    return role
      .trim()
      .toLowerCase()
      .replace(/[\s-]+/g, "_");
  }

  /**
   * `KYCRecord` -> `kyc_record`; the generator's `tableNameFor`, which the pack's SQL must name.
   *
   * An underscore goes before a capital that follows a lower-case letter or digit,
   * and before the last capital of an acronym run (the one that starts the next
   * word). Written as a scan rather than as the generator's two regexes: the
   * second of those backtracks, and this runs once per entity per check.
   */
  private static tableOf(entity: string): string {
    const isUpper = (ch: string | undefined) => ch !== undefined && ch >= "A" && ch <= "Z";
    const isLower = (ch: string | undefined) => ch !== undefined && ch >= "a" && ch <= "z";
    const isDigit = (ch: string | undefined) => ch !== undefined && ch >= "0" && ch <= "9";
    let out = "";
    for (let i = 0; i < entity.length; i++) {
      const ch = entity[i];
      const prev = entity[i - 1];
      const next = entity[i + 1];
      if (
        isUpper(ch) &&
        i > 0 &&
        (isLower(prev) || isDigit(prev) || (isUpper(prev) && isLower(next)))
      ) {
        out += "_";
      }
      out += ch;
    }
    return "bus_" + out.replace(/[\s-]+/g, "_").toLowerCase();
  }

  /**
   * Who may read what, as `%%rbac` declares it: every role the model names, and
   * for each entity the roles its `read` (or `*`) lines admit. An entity with no
   * such line is open to every role; a role called administrator reads all, and is
   * exempt from the minimums because it inherits every other role's reports.
   */
  private rbacReaders(): { roles: Map<string, string>; readers: Map<string, Set<string>> } {
    const roles = new Map<string, string>();
    const readers = new Map<string, Set<string>>();
    for (const { text } of this.src.findAll(/^\s*%%rbac\b/)) {
      const m = text
        .trim()
        .match(/^%%rbac\s+(\S+)\s+on\s+([A-Za-z_]\w*)\.([A-Za-z_*][\w-]*(?:->[A-Za-z_]\w*)?)\s*$/);
      if (!m) continue;
      const [roleExpr, entity, target] = caps(m, 3);
      const named = roleExpr
        .split("|")
        .map((part) =>
          part
            .trim()
            .replace(/^role:/i, "")
            .trim()
        )
        .filter(Boolean);
      for (const role of named) roles.set(CheckEngine.roleKey(role), role);
      if (["read", "*", "all", "any"].includes(target.toLowerCase())) {
        const set = readers.get(entity) ?? new Set<string>();
        for (const role of named) set.add(CheckEngine.roleKey(role));
        readers.set(entity, set);
      }
    }
    return { roles, readers };
  }

  private checkDashboardDirectives(): void {
    const { roles } = this.rbacReaders();
    const reportNames = new Set(this.model.reports.map((r) => r.name));
    const seen = new Set<string>();
    // The platform upserts a dashboard by its title, so two with one title collapse into one row and the
    // reporting pack is refused. A name is a key and is checked below; the title is what a person reads.
    const byTitle = new Map<string, string>();

    for (const dashboard of this.model.dashboards) {
      const lineNo = this.src.findLine(new RegExp(`%%dashboard\\s+${dashboard.name}\\b`));
      const at = lineNo === undefined ? {} : { line: lineNo };

      if (seen.has(dashboard.name)) {
        this.error("EML297", `%%dashboard "${dashboard.name}" is declared more than once.`, {
          ...at,
          hint: "Dashboard names are keys, as report names are. Give the second one its own name.",
        });
      }
      seen.add(dashboard.name);

      const titleKey = dashboard.title.trim().toLowerCase();
      const sameTitle = byTitle.get(titleKey);
      if (sameTitle !== undefined && sameTitle !== dashboard.name) {
        this.error(
          "EML297",
          `%%dashboard "${dashboard.name}" has the same title as "${sameTitle}" ("${dashboard.title}").`,
          {
            ...at,
            hint: "The reporting platform keeps one dashboard per title, so these would collapse into one. Retitle one of them.",
          }
        );
      } else if (sameTitle === undefined) {
        byTitle.set(titleKey, dashboard.name);
      }

      if (dashboard.reports.length === 0) {
        this.error("EML297", `%%dashboard "${dashboard.name}" names no reports.`, {
          ...at,
          hint: "Add reports: <report-name>, <report-name>, … — the %%report directives it shows.",
        });
      }
      for (const name of dashboard.reports) {
        if (!reportNames.has(name)) {
          this.error(
            "EML297",
            `%%dashboard "${dashboard.name}" lists "${name}", which is not a %%report.`,
            {
              ...at,
              hint: "Correct the name, or declare the %%report before listing it.",
            }
          );
        }
      }

      this.checkMobileValue("dashboard", dashboard.name, dashboard.mobile, lineNo);

      // EML168: a tile whose report is not on the phone is left off the phone's
      // copy of the dashboard, so an author who switched on only the dashboard
      // would find it empty there.
      if (dashboard.mobile !== undefined && readMobileValue(dashboard.mobile) === true) {
        const hidden = dashboard.reports.filter((name) => {
          const report = this.model.reports.find((r) => r.name === name);
          return report !== undefined && readMobileValue(report.mobile ?? "") !== true;
        });
        if (hidden.length > 0) {
          this.warn(
            "EML168",
            `%%dashboard "${dashboard.name}" is in the phone app, but ${hidden.length} of its ${dashboard.reports.length} reports are not: ${hidden.join(", ")}.`,
            {
              ...at,
              hint: "The phone leaves those tiles off. Add `mobile: true` to each %%report it should show there, or drop it from the dashboard.",
            }
          );
        }
      }

      if (!dashboard.role) {
        this.error("EML297", `%%dashboard "${dashboard.name}" names no role.`, {
          ...at,
          hint: "Add role: <role> — a role declared by a %%rbac line. A dashboard belongs to the role that opens it.",
        });
      } else if (roles.size > 0 && !roles.has(CheckEngine.roleKey(dashboard.role))) {
        this.error(
          "EML297",
          `%%dashboard "${dashboard.name}" is for role "${dashboard.role}", which no %%rbac line names.`,
          {
            ...at,
            hint: `Declared roles: ${[...roles.values()].join(", ")}.`,
          }
        );
      }
    }
  }

  /** EML166 for a `mobile:` on a %%report or a %%dashboard. */
  private checkMobileValue(
    kind: "report" | "dashboard",
    name: string,
    raw: string | undefined,
    line: number | undefined
  ): void {
    if (raw === undefined || readMobileValue(raw) !== undefined) return;
    this.error("EML166", `%%${kind} "${name}" mobile: "${raw}" is neither true nor false.`, {
      ...(line === undefined ? {} : { line }),
      hint: "Write `mobile: true` to offer it in the phone app; leave the key out to keep it off.",
    });
  }

  private checkReportingCoverage(): void {
    const { roles, readers } = this.rbacReaders();
    if (roles.size === 0) return;

    const entityOfTable = new Map<string, string>();
    for (const e of this.model.entities) entityOfTable.set(CheckEngine.tableOf(e.name), e.name);

    /** Can this role run this report: does every table its SQL names admit the role? */
    const canRun = (roleKey: string, sql: string): boolean => {
      if (roleKey === "administrator") return true;
      for (const table of sql.toLowerCase().match(/\bbus_[a-z0-9_]+/g) ?? []) {
        const entity = entityOfTable.get(table);
        if (!entity) continue; // a table no entity declares is not narrowed by %%rbac
        const allowed = readers.get(entity);
        if (allowed && allowed.size > 0 && !allowed.has(roleKey)) return false;
      }
      return true;
    };

    for (const [roleKey, role] of roles) {
      // The built-in administrator runs every report and opens every dashboard the
      // other roles have, so it inherits their sets rather than owing one of its own.
      if (roleKey === "administrator") continue;
      const charted = this.model.reports.filter((r) => r.chart && canRun(roleKey, r.sql)).length;
      if (charted < REPORTS_PER_ROLE) {
        this.warn(
          "EML298",
          `Role "${role}" can run ${charted} charted %%report directives; the minimum is ${REPORTS_PER_ROLE} reports and ${REPORTS_PER_ROLE} charts per role.`,
          {
            hint: `Write ${REPORTS_PER_ROLE - charted} more %%report … chart: … lines over tables ${role} may read — distinct business questions across the whole domain, not variants of one query (reporting section 7.2).`,
          }
        );
      }
      const dashboards = this.model.dashboards.filter(
        (d) =>
          d.role &&
          CheckEngine.roleKey(d.role) === roleKey &&
          d.reports.length >= DASHBOARD_MIN_REPORTS
      ).length;
      if (dashboards < DASHBOARDS_PER_ROLE) {
        this.warn(
          "EML299",
          `Role "${role}" has ${dashboards} dashboards of at least ${DASHBOARD_MIN_REPORTS} reports; the minimum is ${DASHBOARDS_PER_ROLE} per role.`,
          {
            hint: `Add ${DASHBOARDS_PER_ROLE - dashboards} more %%dashboard <name> title: <T> role: ${role} reports: <report>, <report>, <report> lines — one per job ${role} does (reporting section 7.2).`,
          }
        );
      }
    }
  }

  // -------------------------------------------------------------------------
  // EML220-EML229: %%guard directive checks
  // -------------------------------------------------------------------------

  private checkGuards(): void {
    const entityNames = new Set(this.model.entities.map((e) => e.name));

    for (const guard of this.model.guards) {
      const guardLine = this.src.findLine(
        new RegExp(`%%guard.+on\\s+${guard.entity}\\.${guard.op}`)
      );

      // EML223: %%guard written in the retired RBAC shape.
      //
      // %%guard meant "restrict this operation to these roles" until the keyword
      // was needed for automation conditions; the restriction sense is %%rbac
      // now, and the automation reader skips a guard shaped like the old one
      // rather than reading `role:admin` as a field name. So this line is not a
      // malformed guard — it is an access rule that does nothing, in a document
      // whose author believes the operation is restricted. Reported instead of
      // EML220/EML222, which would describe it as a guard with a spelling
      // problem.
      const guardText = guardLine ? this.src.getLine(guardLine).trim() : "";
      if (/^%%guard\s+role\s*:/.test(guardText)) {
        this.warn(
          "EML223",
          `%%guard on "${guard.entity}.${guard.op}" is written as an access rule, which %%guard no longer means.`,
          {
            line: guardLine,
            hint: `Rewrite it as  %%rbac ${guardText.replace(/^%%guard\s+/, "")}. As a %%guard it is skipped, so the operation is open to any authenticated caller.`,
          }
        );
        continue;
      }

      // EML220: Role expression syntax
      const roleExprMatch = guardText.match(/^%%guard\s+(\S+)\s+on/);
      const roleExpr = roleExprMatch ? caps(roleExprMatch, 2)[0] : "";
      if (roleExpr && !this.validRoleExpr.test(roleExpr)) {
        this.warn("EML220", `%%guard role expression "${roleExpr}" may be malformed.`, {
          line: guardLine,
          hint: "Format: role:<name> or role:<name>|role:<name>  (e.g. role:admin|role:manager)",
        });
      }

      // EML221: Entity must be declared
      if (!entityNames.has(guard.entity)) {
        this.warn("EML221", `%%guard references undeclared entity "${guard.entity}".`, {
          line: guardLine,
          hint: `Declare "${guard.entity}" in the erDiagram section.`,
        });
      }

      // EML222: No roles declared
      if (guard.roles.length === 0) {
        this.warn("EML222", `%%guard on "${guard.entity}.${guard.op}" has no roles.`, {
          line: guardLine,
          hint: "Add at least one role, e.g. %%guard role:admin on Entity.op",
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // EML230-EML239: %%trigger directive checks
  // -------------------------------------------------------------------------

  private checkTriggers(): void {
    const entityNames = new Set(this.model.entities.map((e) => e.name));
    const webhookNames = new Set<string>();

    for (const trigger of this.model.triggers) {
      const triggerLine =
        this.src.findLine(
          new RegExp(`^\\s*%%trigger.+->\\s*${trigger.handler}\\s+on\\s+${trigger.entity}\\b`)
        ) ?? this.src.findLine(new RegExp(`%%trigger.+on\\s+${trigger.entity}`));

      // EML230: Source format
      if (!this.validTriggerSources.test(trigger.source)) {
        this.error("EML230", `%%trigger source "${trigger.source}" is not a valid format.`, {
          line: triggerLine,
          hint: "Valid formats: cron:<expr>  webhook:<name>  message:<topic>",
        });
      }

      // EML231: a schedule has five fields; EML680: and each one reads
      if (trigger.source.startsWith("cron:")) {
        const expr = trigger.source.slice(5).trim();
        const parts = expr.split(/\s+/).filter(Boolean);
        if (parts.length !== 5) {
          this.warn(
            "EML231",
            `%%trigger cron expression "${expr}" has ${parts.length} field(s); the scheduler reads 5.`,
            {
              line: triggerLine,
              hint:
                "Standard cron: minute hour day-of-month month day-of-week  (e.g. 0 9 * * *). " +
                "A sixth (seconds) field is not run: the scheduler wakes once a minute.",
            }
          );
        } else {
          const parsed = parseCron(expr);
          if (!parsed.ok) {
            this.error(
              "EML680",
              `%%trigger cron expression "${expr}" does not read: ${parsed.error}.`,
              {
                line: triggerLine,
                hint:
                  "Each field is *, a number, a range a-b, a step */n or a-b/n, or a comma list " +
                  "of those. Minute 0-59, hour 0-23, day 1-31, month 1-12 or jan-dec, " +
                  "weekday 0-7 or sun-sat.",
              }
            );
          }
        }
      }

      // EML681: one webhook name, one handler — the name is the URL
      if (trigger.source.startsWith("webhook:")) {
        const name = trigger.source.slice(8).trim();
        if (!/^[a-z][a-z0-9-]*$/.test(name)) {
          this.error("EML681", `%%trigger webhook name "${name}" cannot be a URL segment.`, {
            line: triggerLine,
            hint: "Write it in lower case: letters, digits and hyphens (webhook:payment-received).",
          });
        } else if (webhookNames.has(name)) {
          this.error(
            "EML681",
            `%%trigger webhook "${name}" is declared twice; it is one address, POST /api/hooks/${name}.`,
            {
              line: triggerLine,
              hint: `Keep one line for webhook:${name}, or give the second its own name.`,
            }
          );
        }
        webhookNames.add(name);
      }

      // EML682: a message trigger is described, not run
      if (trigger.source.startsWith("message:")) {
        this.info(
          "EML682",
          `%%trigger ${trigger.source} -> ${trigger.handler} is not run: the generated application subscribes to no message broker.`,
          {
            line: triggerLine,
            hint:
              "cron: and webhook: triggers are compiled. A message: trigger documents the intent; " +
              "deliver the message to a webhook: trigger to run it.",
          }
        );
      }

      // EML232: Entity must be declared
      if (!entityNames.has(trigger.entity)) {
        this.warn("EML232", `%%trigger references undeclared entity "${trigger.entity}".`, {
          line: triggerLine,
          hint: `Declare "${trigger.entity}" in the erDiagram section.`,
        });
      }

      // EML233: Handler name validity
      if (!this.identRe.test(trigger.handler)) {
        this.error("EML233", `%%trigger handler "${trigger.handler}" is not a valid identifier.`, {
          line: triggerLine,
          hint: "Handler names must match ^[A-Za-z][A-Za-z0-9_]*$ (camelCase recommended).",
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // EML240-EML249: %%workflow directive checks
  // -------------------------------------------------------------------------

  /**
   * Validate the two-token `%%hook <event> on <Entity>` — an automation's
   * trigger.
   *
   * The parser leaves this form alone (it names no handler, so it is not a
   * handler binding and never joins `model.hooks`), which means nothing checked
   * it at all. An automation whose trigger names an event the services never
   * fire is an automation that silently never runs, so it is worth two checks
   * of its own rather than the silence it had.
   */
  private checkAutomationTriggers(): void {
    const entityNames = new Set(this.model.entities.map((e) => e.name));

    for (const { lineNo, text } of this.src.findAll(/^\s*%%hook\b/)) {
      const m = text.trim().match(/^%%hook\s+(\w+)\s+on\s+(\w+)\s*$/);
      if (!m) continue; // the three-token handler form; checkHooks has it
      const [event, entity] = caps(m, 2);

      // EML205: the event has to be one the generated services actually fire.
      if (!this.validHookTypes.has(event)) {
        this.error("EML205", `Automation trigger uses unknown event "${event}".`, {
          line: lineNo,
          hint: `Valid events: ${[...this.validHookTypes].join(", ")}.`,
        });
      }

      // EML206: the entity has to exist, or the automation binds to nothing.
      if (!entityNames.has(entity)) {
        this.warn("EML206", `Automation trigger references undeclared entity "${entity}".`, {
          line: lineNo,
          hint: `Declare "${entity}" in the erDiagram section.`,
        });
      }
    }
  }

  private checkWorkflowDirectives(): void {
    const entityNames = new Set(this.model.entities.map((e) => e.name));
    const workflowLines = this.src.findAll(/^%%workflow\b/);

    for (const { lineNo, text } of workflowLines) {
      // `%%workflow name: <name>` — the automation form. It carries only the
      // name and takes its entity from the accompanying `%%hook` line, which is
      // why there is nothing else on it to check here. This is what
      // `serializeAutomation()` writes for every automation built in a running
      // application; reading it as the positional form and reporting EML240 is
      // what stopped any of them validating.
      if (AUTOMATION_WORKFLOW.test(text.trim())) continue;

      const m = text.trim().match(/^%%workflow\s+(\w+)\s+entity:\s*(\w+)\s+kind:\s*(\w+)/);
      if (!m) {
        this.error("EML240", `Invalid %%workflow syntax: "${text.trim()}"`, {
          line: lineNo,
          hint: "Syntax: %%workflow <name> entity: <Entity> kind: <hook|state|saga>, or %%workflow name: <name> for an automation",
        });
        continue;
      }
      const [name, entityName, kind] = caps(m, 3);

      // EML241: Kind must be valid
      if (!this.validWorkflowKinds.has(kind)) {
        this.error("EML241", `%%workflow "${name}" has unknown kind "${kind}".`, {
          line: lineNo,
          hint: "Valid kinds: hook, state, saga",
        });
      }

      // EML242: Entity must be declared
      if (!entityNames.has(entityName)) {
        this.warn("EML242", `%%workflow "${name}" references undeclared entity "${entityName}".`, {
          line: lineNo,
          hint: `Declare "${entityName}" in the erDiagram section.`,
        });
      }

      this.checkWorkflowStatus(text.trim(), lineNo, name, entityName, kind);
    }
  }

  /**
   * EML243-EML245: `status: <state>` binds a hook or saga workflow to a move.
   * It runs in the second transaction of the button press that moves the record
   * into that state, so the state has to exist, the workflow has to be one an
   * update can start, and some arrow has to lead into it.
   */
  private checkWorkflowStatus(
    text: string,
    lineNo: number,
    name: string,
    entityName: string,
    kind: string
  ): void {
    const raw = text.match(/\bstatus:\s*(\S+)/)?.[1];
    if (raw === undefined) return;
    const status = stateToken(raw);

    const machines = this.model.workflows.filter(
      (wf) => wf.entity === entityName && wf.kind === "state"
    );
    const edges = machines.flatMap((wf) => wf.transitions);
    const states = new Set(edges.flatMap((t) => [t.from, t.to]).filter((state) => state !== "[*]"));
    const known = [...states].map((state) => [stateToken(state), state] as const);

    // EML248: nothing here has a state, so the workflow belongs to the entity itself. With a
    // state column and no machine the flow is what is missing, and that is EML243's answer.
    const entity = this.model.entities.find((e) => e.name === entityName);
    if (machines.length === 0 && entity && !this.stateColumnOf(entity)) {
      this.error(
        "EML248",
        `%%workflow "${name}" is bound to status "${raw}", but ${entityName} has no state flow and no status, state or stage column.`,
        {
          line: lineNo,
          hint: `Remove  status: ${raw} . A workflow on an entity with no state flow is attached to the entity directly.`,
          context: text,
        }
      );
      return;
    }

    // EML243: the state must be one the entity's status machine draws.
    if (machines.length === 0 || !known.some(([token]) => token === status)) {
      this.error(
        "EML243",
        machines.length === 0
          ? `%%workflow "${name}" is bound to status "${raw}", but ${entityName} has no status machine.`
          : `%%workflow "${name}" is bound to status "${raw}", which ${entityName}'s status machine does not draw.`,
        {
          line: lineNo,
          hint:
            machines.length === 0
              ? `An entity with no status machine has Draft and Final only, and its workflows already run on the way to Final. Remove "status:", or draw a kind: state workflow for ${entityName}.`
              : `States drawn: ${known.map(([, state]) => state).join(", ")}.`,
          context: text,
        }
      );
      return;
    }

    // EML244: only a workflow an update starts can be bound to a move.
    const updateStarted =
      kind === "hook"
        ? this.sectionHooks()
            .filter((hook) => hook.workflow === name)
            .every((hook) => /update/i.test(hook.type))
        : kind === "saga" &&
          /\boperation:\s*UPDATE\b/i.test(text) &&
          !/\btrigger:\s*rule\b/.test(text);
    if (!updateStarted) {
      this.error(
        "EML244",
        `%%workflow "${name}" is bound to status "${raw}" but is not started by an update.`,
        {
          line: lineNo,
          hint:
            kind === "saga"
              ? "A status-bound saga needs  trigger: automatic operation: UPDATE  — a move is an update."
              : "A status-bound hook workflow may carry beforeUpdate and afterUpdate hooks only.",
          context: text,
        }
      );
    }

    // EML245: a state nothing leads into is a move that is never made.
    const entered = edges.some((t) => t.from !== "[*]" && stateToken(t.to) === status);
    if (!entered) {
      this.warn(
        "EML245",
        `%%workflow "${name}" is bound to status "${raw}", which no button moves a record into.`,
        {
          line: lineNo,
          hint: `Only an arrow  <state> --> ${raw}  makes a move; the first state is entered by creating the record.`,
          context: text,
        }
      );
    }
  }

  // -------------------------------------------------------------------------
  // EML246, EML247: every state flow is defined, and every workflow hangs on a state
  // -------------------------------------------------------------------------

  private stateColumnOf(entity: EmlEntity): string | undefined {
    return ["status", "state", "stage"].find((name) =>
      entity.attributes.some((attribute) => attribute.name === name)
    );
  }

  /**
   * EML246: an entity keeps a state and draws no flow, so its records have no buttons and
   * anybody who may edit one types the state. EML247: a workflow on an entity that has a flow
   * names none of its states (§5.2.1 of the protocol).
   */
  private checkStateFlows(): void {
    const flows = new Map(
      this.model.workflows
        .filter((wf) => wf.kind === "state" && wf.entity)
        .map((wf) => [wf.entity as string, wf] as const)
    );

    // `%%entity <E> stateless: <why>`: the column is not a state its records move through —
    // the state of an address, the stage a snapshot copied from another record.
    const stateless = new Map<string, { lineNo: number; why: string }>();
    for (const { lineNo, text } of this.src.findAll(/^\s*%%entity\s+\w+\s+stateless\s*:/)) {
      const m = text.trim().match(/^%%entity\s+(\w+)\s+stateless\s*:\s*(.*)$/);
      if (!m) continue;
      const [entityName, why] = caps(m, 2);
      if (why.trim().split(/\s+/).length >= 3) stateless.set(entityName, { lineNo, why });
    }

    for (const entity of this.model.entities) {
      const column = this.stateColumnOf(entity);
      const declared = stateless.get(entity.name);
      if (declared && (flows.has(entity.name) || !column)) {
        this.warn(
          "EML246",
          flows.has(entity.name)
            ? `"${entity.name}" is declared stateless and has a state flow.`
            : `"${entity.name}" is declared stateless and has no status, state or stage column.`,
          { line: declared.lineNo, hint: `Remove the line  %%entity ${entity.name} stateless: …` }
        );
        continue;
      }
      if (!column || declared || flows.has(entity.name)) continue;
      this.warn(
        "EML246",
        `"${entity.name}" keeps a ${column} and no state flow is defined for it.`,
        {
          line: this.src.findLine(new RegExp(`^\\s*${entity.name}\\s*\\{`)),
          hint:
            `Work out how a ${entity.name} really passes through its states and what is done in each, then draw it: ` +
            `%%workflow ${entity.name}Lifecycle entity: ${entity.name} kind: state . ` +
            `Only if its records never move from one value to another, say why in three words or more: ` +
            `%%entity ${entity.name} stateless: <why> .`,
        }
      );
    }

    // A workflow a schedule or a webhook starts is not started by the record's own move.
    const startedFromOutside = new Set(
      this.src
        .findAll(/^\s*%%trigger\b/)
        .map(({ text }) => text.match(/->\s*(\w+)/)?.[1])
        .filter((handler) => handler !== undefined)
    );
    const ruleEvents = this.eventsStarting();
    const sectionHooks = this.sectionHooks();
    const bound = new Set(
      sectionHooks.filter((hook) => hook.status).map((hook) => `${hook.entity}.${hook.handler}`)
    );

    for (const { lineNo, text } of this.src.findAll(/^%%workflow\b/)) {
      const m = text.trim().match(/^%%workflow\s+(\w+)\s+entity:\s*(\w+)\s+kind:\s*(hook|saga)\b/);
      if (!m || /\bstatus:/.test(text)) continue;
      const [name, entityName, kind] = caps(m, 3);
      const flow = flows.get(entityName);
      if (!flow || startedFromOutside.has(name)) continue;

      // Creating the record is how it enters the first state, and a delete enters none. A hook
      // that runs before a write guards it, whatever the state; one that keeps a column in step
      // with what was typed belongs to the save, and so does one a state also runs.
      const entity = this.entityByName(entityName);
      const stateColumn = entity ? this.stateColumnOf(entity) : undefined;
      const loose =
        kind === "hook"
          ? sectionHooks.some(
              (hook) =>
                hook.workflow === name &&
                hook.entity === entityName &&
                hook.type === "afterUpdate" &&
                (hook.fields.length === 0 || hook.fields.includes(stateColumn ?? "")) &&
                !bound.has(`${hook.entity}.${hook.handler}`)
            )
          : /\btrigger:\s*rule\b/.test(text)
            ? !(ruleEvents.get(name)?.every((event) => /create/i.test(event)) ?? false)
            : !/\boperation:\s*(CREATE|DELETE)\b/i.test(text);
      if (!loose) continue;

      const entered = new Set(
        flow.transitions.filter((t) => t.from !== "[*]" && t.to !== "[*]").map((t) => t.to)
      );
      this.warn(
        "EML247",
        `%%workflow "${name}" runs on ${entityName}, which has a state flow, and names none of its states.`,
        {
          line: lineNo,
          hint:
            (kind === "saga"
              ? "Bind it to the state whose work it does: trigger: automatic operation: UPDATE status: <state> . " +
                "What else has to hold becomes a %%guard line in it, and the %%action that started it goes. "
              : "Move its afterUpdate hooks to a workflow bound to the state whose work they do: kind: hook status: <state> . ") +
            `States a move enters: ${[...entered].join(", ")}. Work of the first state runs on operation: CREATE.`,
          context: text.trim(),
        }
      );
    }

    this.checkSagaGuards();
  }

  private entityByName(name: string): EmlEntity | undefined {
    return this.model.entities.find((entity) => entity.name === name);
  }

  /** The events of the rules whose `%%action` starts each workflow, by workflow. */
  private eventsStarting(): Map<string, string[]> {
    const events = new Map<string, string[]>();
    let event = "";
    for (const { text } of this.src.findAll(/^\s*%%(?:rule|action|workflow)\b/)) {
      const line = text.trim();
      if (line.startsWith("%%rule")) event = line.match(/\bevent:\s*(\w+)/)?.[1] ?? "any";
      else if (line.startsWith("%%workflow")) event = "any";
      const started = line.startsWith("%%action")
        ? line.match(/\bworkflow:\s*(\S+)/)?.[1]
        : undefined;
      if (started) events.set(started, [...(events.get(started) ?? []), event]);
    }
    return events;
  }

  /** Every `%%hook` with the workflow section it is written in and the state that section names. */
  private sectionHooks(): Array<{
    workflow: string;
    status?: string;
    type: string;
    handler: string;
    entity: string;
    fields: string[];
  }> {
    const hooks: ReturnType<CheckEngine["sectionHooks"]> = [];
    let workflow = "";
    let status: string | undefined;
    for (const { text } of this.src.findAll(/^\s*%%(?:workflow|rule|meta|hook)\b/)) {
      const line = text.trim();
      if (!line.startsWith("%%hook")) {
        const m = line.match(/^%%workflow\s+(\w+)\s+entity:/);
        workflow = m?.[1] ?? "";
        const state = m && line.match(/\bkind:\s*hook\b.*\bstatus:\s*(\S+)/)?.[1];
        status = state ? stateToken(state) : undefined;
        continue;
      }
      const m = line.match(/^%%hook\s+(\w+)\s+(\w+)\s+on\s+(\w+)\s*(\[.*\])?/);
      if (!m) continue;
      const [type, handler, entity] = caps(m, 3);
      const fields = [...(m[4] ?? "").matchAll(/field:\s*(\w+)/g)].map((field) => field[1] ?? "");
      hooks.push({ workflow, status, type, handler, entity, fields });
    }
    return hooks;
  }

  /** EML249: a `%%guard` in a saga that can never be read: its column, operator or value. */
  private checkSagaGuards(): void {
    let saga: { name: string; entity: string } | undefined;
    for (const { lineNo, text } of this.src.findAll(/^\s*%%(?:workflow|rule|meta|guard)\b/)) {
      const line = text.trim();
      if (!line.startsWith("%%guard")) {
        const m = line.match(/^%%workflow\s+(\w+)\s+entity:\s*(\w+)\s+kind:\s*saga\b/);
        saga = m ? { name: m[1]!, entity: m[2]! } : undefined;
        continue;
      }
      if (!saga || /^%%guard\s+role\s*:/.test(line)) continue;
      const [, field = "", operator = "", value = ""] =
        line.match(/^%%guard\s+(\S+)\s*(\S*)\s*(.*)$/) ?? [];
      const column = field.split(".").pop() ?? "";
      const entity = this.entityByName(saga.entity);
      const alone = operator === "isEmpty" || operator === "isNotEmpty";
      let problem = "";
      if (entity && !entity.attributes.some((attribute) => attribute.name === column)) {
        problem = `${saga.entity} has no column "${column}"`;
      } else if (!SAGA_GUARD_OPERATORS.includes(operator)) {
        problem = `"${operator}" is not one of ${SAGA_GUARD_OPERATORS.join(", ")}`;
      } else if (!alone) {
        try {
          JSON.parse(value);
        } catch {
          problem = `its value ${value || "is missing and"} is not JSON (text goes in double quotes)`;
        }
      }
      if (!problem) continue;
      this.error("EML249", `%%guard in workflow "${saga.name}" cannot be read: ${problem}.`, {
        line: lineNo,
        hint: 'Write  %%guard <column> <operator> <value> , such as  %%guard total_amount gt 5000  or  %%guard priority eq "critical" .',
        context: line,
      });
    }
  }

  // -------------------------------------------------------------------------
  // EML280-EML289: %%action directive checks (rule actions)
  // -------------------------------------------------------------------------

  /**
   * Validate the side-effecting actions a rules section declares.
   *
   * An action the engine cannot execute is dropped silently at evaluation time,
   * so a rule appears to be wired up and does nothing. These checks move that
   * to the model — particularly the workflow name, which is the join between a
   * rule and the saga it is supposed to start.
   */
  private checkActionDirectives(): void {
    const actionTypes = new Map(
      (this.def.ruleNodes.actions?.types ?? []).map((action) => [action.name, action])
    );
    const workflowNames = new Set(this.model.workflows.map((wf) => wf.name));

    for (const { lineNo, text } of this.src.findAll(/^\s*%%action\b/)) {
      const match = text.trim().match(/^%%action\s+([A-Za-z_][\w-]*)\s+([A-Za-z][\w-]*)\s*(.*)$/);
      if (!match) {
        this.error("EML280", `Invalid %%action syntax: "${text.trim()}"`, {
          line: lineNo,
          hint: "Syntax: %%action <name> <actionType> when: <expr> <key>: <value> ...",
        });
        continue;
      }

      const [, name, typeName, rest] = match as unknown as [string, string, string, string];
      const contract = actionTypes.get(typeName);

      // EML281: an unknown action type is dropped by the engine.
      if (!contract) {
        this.error("EML281", `%%action "${name}" has unknown type "${typeName}".`, {
          line: lineNo,
          hint: `Valid action types: ${[...actionTypes.keys()].join(", ")}.`,
        });
        continue;
      }

      const props = this.parseStepProps(rest ?? "");
      const has = (key: string) => (props[key] ?? "").trim().length > 0;

      // EML282: no condition means the action fires on every write, which is
      // almost never what someone writing a conditional rule intended.
      if (!has("when")) {
        this.warn("EML282", `%%action "${name}" has no "when" — it fires on every write.`, {
          line: lineNo,
          hint: 'Add a condition, e.g. when: severity == "critical". Use when: true to say "always" on purpose.',
        });
      }

      // EML283: properties the action cannot run without.
      const missing = contract.required.filter((key) => !has(key));
      if (missing.length > 0) {
        this.error(
          "EML283",
          `%%action "${name}" (${typeName}) is missing: ${missing.join(", ")}.`,
          {
            line: lineNo,
            hint: `${typeName} requires ${contract.required.join(", ")}.`,
          }
        );
      }

      // EML284: the workflow a trigger-workflow names has to exist, or the run
      // logs "No active workflow named …" and nothing happens.
      const workflow = props.workflow?.trim();
      if (typeName === "trigger-workflow" && workflow && !workflowNames.has(workflow)) {
        this.warn(
          "EML284",
          `%%action "${name}" triggers workflow "${workflow}", which this document does not declare.`,
          {
            line: lineNo,
            hint: `Declare it with %%workflow ${workflow} entity: <Entity> kind: saga trigger: rule, or correct the name.`,
          }
        );
      }

      // EML287: a condition naming a column that does not exist.
      //
      // A rule is evaluated against the record being written and nothing else,
      // so an identifier in `when:` is a column of that record or it is
      // undefined. Every column an EML ERD declares is snake_case — 1385 of
      // them across the reference models, not one camelCase — so a camelCase
      // identifier here is never a column, and the comparison it sits in is
      // against `undefined`.
      //
      // That fails in both directions and neither is visible:
      //
      //   when: isCritical == true          → undefined == true is false, so
      //                                       the rule never fires. It is
      //                                       seeded, listed in the admin
      //                                       screen, drawn by the viewer, and
      //                                       inert.
      //   when: encounterId == null         → undefined == null is TRUE, so the
      //                                       rule fires on every write and the
      //                                       entity cannot be created at all,
      //                                       whatever the payload carries.
      //
      // The second one shipped. A published model had `%%action requireEpisode
      // validation-error when: encounterId == null and admissionId == null` on
      // Invoice, whose columns are `encounter_id` and `admission_id`: every
      // POST /api/bus/bus_invoice answered 400 with the rule's own message,
      // and supplying `encounterId` instead reached the database as a column
      // that does not exist. Two of that model's entities could not be created
      // through the API, and nothing in the language reported it.
      const condition = props.when?.trim();
      if (condition) {
        const camel = [
          ...new Set(
            (condition.match(/\b[a-z][A-Za-z0-9]*\b/g) ?? []).filter((identifier) =>
              /[a-z][A-Z]/.test(identifier)
            )
          ),
        ];
        if (camel.length > 0) {
          const snake = (identifier: string) =>
            identifier.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
          const tested = camel.map((c) => `"${c}"`).join(", ");
          const meant = camel.map(snake).join(", ");
          this.error("EML287", `%%action "${name}" tests ${tested}, which no column is named.`, {
            line: lineNo,
            hint:
              `A rule reads the record being written, and every column is snake_case. ` +
              `Write ${meant}. A camelCase name is undefined at evaluation: the rule ` +
              `never fires, or — against == null — fires on every write and the entity ` +
              `cannot be created.`,
          });
        }
      }

      // EML285: an unknown key is ignored, so the action runs without it.
      const known = new Set(["when", ...contract.required, ...(contract.optional ?? [])]);
      for (const key of Object.keys(props)) {
        if (!known.has(key)) {
          this.warn("EML285", `%%action "${name}" has unknown property "${key}".`, {
            line: lineNo,
            hint: `${typeName} understands: ${[...known].sort().join(", ")}.`,
          });
        }
      }
    }

    // EML286: a saga declared trigger: rule that no action ever names never
    // runs at all — the definition is seeded and nothing reaches it.
    const triggered = new Set(
      this.src
        .findAll(/^\s*%%action\b/)
        .map(({ text }) => text.match(/\bworkflow:\s*(\S+)/)?.[1])
        .filter((name): name is string => !!name)
    );
    // A rule drawn in the graph editor names its process inside the graph's JSON
    // (`%%jdm-graph`) or a table's cells (`%%decision-table`), not on an %%action
    // line — so a mention there counts as naming it.
    const drawnRules = this.src
      .findAll(/^\s*%%(?:jdm-graph|decision-table)\s/)
      .map(({ text }) => text);
    for (const { lineNo, text } of this.src.findAll(/^%%workflow\b/)) {
      const m = text.match(/^%%workflow\s+(\w+)[^\n]*kind:\s*saga/);
      if (!m || !/\btrigger:\s*rule\b/.test(text)) continue;
      if (triggered.has(m[1]!)) continue;
      if (drawnRules.some((line) => new RegExp(`\\b${m[1]}\\b`).test(line))) continue;
      this.warn("EML286", `Saga "${m[1]}" is rule-triggered but no %%action names it.`, {
        line: lineNo,
        hint: `Add %%action <name> trigger-workflow when: <condition> workflow: ${m[1]} to a %%rule section, or change it to trigger: automatic.`,
      });
    }
  }

  /** EML288: a `%%jdm-graph` cell that holds its column's check as a piece of text. */
  private checkGraphCells(): void {
    for (const { lineNo, text } of this.src.findAll(/^\s*%%jdm-graph\s/)) {
      for (const { table, field, check } of repairQuotedChecks(text).found) {
        this.error(
          "EML288",
          `"${table}" holds the check \`${check}\` on ${field} as quoted text, so its row never fires.`,
          {
            line: lineNo,
            hint: `Remove the quotes around the cell: ${check}. The fixer does this.`,
          }
        );
      }
    }
  }

  // -------------------------------------------------------------------------
  // EML260-EML279: %%step directive checks (saga workflows)
  // -------------------------------------------------------------------------

  /** The rules that hold something the engine can run: conditions in a drawing are only text. */
  private rulesThatDecide(): Set<string> {
    const found = new Set<string>();
    let rule = "";
    for (const { text } of this.src.findAll(/^\s*%%(?:rule|action|jdm-graph|decision-table)\b/)) {
      const named = text.match(/^\s*%%rule\s+(\w+)/)?.[1];
      if (named) rule = named;
      else if (rule) found.add(rule);
    }
    return found;
  }

  /**
   * Validate the executable steps of every `kind: saga` workflow.
   *
   * A step the executor cannot run is skipped at runtime with a log line, which
   * is a bad place to discover that a workflow has quietly been doing nothing.
   * These checks move that discovery to the model.
   *
   * The vocabulary comes from `workflowConstructs.stepNodes` in
   * appwithai-language.json, so a new step type is declared in one place.
   */
  private checkStepDirectives(): void {
    const stepTypes = new Map(stepNodeTypes().map((step) => [step.name, step]));
    const entitySpellings = this.entitySpellings();
    // Rules a Decision step may name. Also picks up `%%rule` lines the model
    // parser did not turn into a rule, so a naming slip is not reported twice.
    const ruleNames = new Set<string>([
      ...this.model.rules.map((rule) => rule.name),
      ...this.src
        .findAll(/^%%rule\b/)
        .map(({ text }) => text.match(/^%%rule\s+(\w+)/)?.[1])
        .filter((name): name is string => !!name),
    ]);
    const deciding = this.rulesThatDecide();

    for (const section of this.sagaSections()) {
      // Variables a step can read: whatever an earlier step published, plus the
      // columns of the record that triggered the saga — those are in scope from
      // the first step, because the executor puts the triggering row there.
      //
      // Seeding them is what stops EML264 firing on a perfectly good model:
      // `%%workflow … entity: Admission` reaching `targetSource: bed_id` is
      // reading its own trigger's column, which the diagnostic's own hint
      // already excused in prose while the check itself still reported it.
      const published = new Set<string>();
      const trigger = this.model.entities.find(
        (candidate) => candidate.name.toLowerCase() === section.entity.toLowerCase()
      );
      for (const attribute of trigger?.attributes ?? []) published.add(attribute.name);

      const bound = new Set<string>();

      for (const { lineNo, nodeId, typeName, props, automation } of this.stepEntries(
        section.steps
      )) {
        const contract = stepTypes.get(typeName);

        // EML261: the step type has to be one the executor knows.
        if (!contract) {
          this.error("EML261", `%%step on node ${nodeId} has unknown type "${typeName}".`, {
            line: lineNo,
            hint: `Valid step types: ${[...stepTypes.keys()].join(", ")}.`,
          });
          continue;
        }

        // EML270: the compiler keeps the first binding, so the second is dead
        // text that reads as though it were doing something.
        //
        // Only the positional form can trip this. The automation dialect spreads
        // one step over several lines that share a node id on purpose, and those
        // are already folded into a single entry by stepEntries().
        if (!automation && bound.has(nodeId)) {
          this.error("EML270", `Node "${nodeId}" has more than one %%step.`, {
            line: lineNo,
            hint: "Only the first binding runs. Give the second step its own node.",
          });
          continue;
        }
        bound.add(nodeId);

        // EML263: a step bound to a node that is not on the canvas runs at the
        // end, detached from the order the author drew — almost never intended.
        if (!section.nodeIds.has(nodeId)) {
          this.warn("EML263", `%%step binds node "${nodeId}", which is not in the flowchart.`, {
            line: lineNo,
            hint: `Add a node "${nodeId}" to the flowchart, or bind the step to an existing one.`,
          });
        }

        const has = (key: string) => (props[key] ?? "").trim().length > 0;

        if (typeName === "UpdateEntity" && has("field") && has("value")) {
          const target = (props.entity ?? section.entity).trim();
          this.sagaWrites.add(`${target}.${props.field!.trim()}=${props.value!.trim()}`);
          if (!has("source")) {
            this.fixedWrites.push({
              what: `%%step ${nodeId}`,
              line: lineNo,
              trigger: section.entity,
              entity: target,
              column: props.field!.trim(),
              value: props.value!.trim(),
            });
          }
        }

        // EML262: properties the step cannot run without.
        const missing: string[] = [];
        for (const key of contract.required ?? []) {
          if (!has(key)) missing.push(key);
        }
        for (const group of contract.oneOf ?? []) {
          if (!group.some((key) => has(key))) missing.push(`one of ${group.join(" / ")}`);
        }
        if (typeName === "Formula" && has("operation")) {
          const extra = contract.perOperation?.[props.operation!.trim()]?.required ?? [];
          for (const key of extra) {
            if (!has(key)) missing.push(key);
          }
        }
        if (missing.length > 0) {
          this.error(
            "EML262",
            `%%step ${nodeId} (${typeName}) is missing: ${missing.join(", ")}.`,
            {
              line: lineNo,
              hint: `${typeName} requires ${(contract.required ?? []).join(", ") || "no fixed properties"}. See spec/03-workflows.md.`,
            }
          );
        }

        // EML268: a misspelt key is silently ignored by the executor, so the
        // step runs without the property the author thought they had set.
        // `in` is not part of any step's contract because it belongs to none of
        // them: it is loop membership, which the saga compiler reads off every
        // step type alike (steps.ts reads `step.props.in` before it looks at the
        // type at all). Leaving it out of the contracts made a correctly
        // authored %%loop unauthorable — every member step drew EML268, and the
        // hint listed the properties it could use without mentioning the one it
        // was already using correctly.
        const known = new Set([
          ...(contract.required ?? []),
          ...(contract.optional ?? []),
          ...(contract.oneOf ?? []).flat(),
          ...(typeName === "Formula" ? ["source", "operand", "value"] : []),
          "in",
          // `as` names a step's result so later steps can read it, and the
          // builder writes it on every step type that produces one — not just
          // the Formula whose `as` the translation above renames to `target`.
          // So it is known wherever the automation dialect declared the step,
          // for the same reason `in` is: it belongs to the dialect, not to any
          // one contract.
          ...(automation ? ["as"] : []),
        ]);
        for (const key of Object.keys(props)) {
          if (!known.has(key)) {
            this.warn("EML268", `%%step ${nodeId} (${typeName}) has unknown property "${key}".`, {
              line: lineNo,
              hint: `${typeName} understands: ${[...known].sort().join(", ")}.`,
            });
          }
        }

        // EML266: the target entity has to exist.
        const entityProp = props.entity?.trim();
        if (entityProp && !entitySpellings.has(entityProp.toLowerCase())) {
          this.warn(
            "EML266",
            `%%step ${nodeId} targets entity "${entityProp}", which the model does not declare.`,
            {
              line: lineNo,
              hint: "Use the entity name from the erDiagram, or its bus_ table name.",
            }
          );
        }

        // EML267: an unparseable field map means the whole step is skipped.
        if (typeName === "CreateEntity" && has("fields")) {
          try {
            const parsed = JSON.parse(props.fields!);
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
              throw new Error("not an object");
            }
            if (Object.keys(parsed).length === 0) {
              this.error("EML267", `%%step ${nodeId} (CreateEntity) sets no fields.`, {
                line: lineNo,
                hint: 'Give at least one column, e.g. fields: {"status":"open"}.',
              });
            }
          } catch {
            this.error("EML267", `%%step ${nodeId} (CreateEntity) has an invalid "fields" map.`, {
              line: lineNo,
              hint: '`fields` must be a JSON object and the last key on the line, e.g. fields: {"status":"open"}.',
            });
          }
        }

        // EML514: a CreateEntity step inserts exactly the columns it names, and nothing
        // fills a required column it leaves out but the state its flow starts in — the insert
        // is refused (NOT NULL), the process fails and with it the press or save that ran it.
        if (typeName === "CreateEntity" && has("fields") && entityProp) {
          let named: Set<string> | undefined;
          try {
            const parsed = JSON.parse(props.fields!);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
              named = new Set(Object.keys(parsed).map((key) => key.trim()));
              for (const [column, value] of Object.entries(parsed as Record<string, unknown>)) {
                if (typeof value !== "string") continue;
                this.fixedWrites.push({
                  what: `%%step ${nodeId}`,
                  line: lineNo,
                  trigger: section.entity,
                  entity: entityProp,
                  column: column.trim(),
                  value,
                });
              }
            }
          } catch {
            named = undefined; // EML267 already says so
          }
          const wanted = entityProp.toLowerCase().replace(/^bus_/, "");
          const target = this.model.entities.find((entity) => {
            const snake = entity.name
              .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
              .replace(/-/g, "_")
              .toLowerCase();
            return entity.name.toLowerCase() === wanted || snake === wanted;
          });
          if (named && target) {
            const state = stateFieldOf(target.attributes.map((attribute) => attribute.name));
            const computed = new RegExp(
              `^\\s*%%field\\s+${target.name}\\.(\\w+)\\s+(?:rollup|calculated):`
            );
            const unstored = new Set(
              this.src.findAll(computed).map(({ text }) => text.match(computed)?.[1])
            );
            const missing = target.attributes
              .filter(
                (attribute) =>
                  attribute.required &&
                  !attribute.isPrimaryKey &&
                  attribute.name !== state &&
                  !unstored.has(attribute.name) &&
                  !named.has(attribute.name)
              )
              .map((attribute) => attribute.name);
            if (missing.length > 0) {
              this.warn(
                "EML514",
                `%%step ${nodeId} (CreateEntity ${target.name}) leaves required column${
                  missing.length > 1 ? "s" : ""
                } ${missing.join(", ")} unset, so the insert is refused.`,
                {
                  line: lineNo,
                  hint: `Add ${missing
                    .map((name) => `"${name}"`)
                    .join(
                      ", "
                    )} to fields (a column of the triggering record, text with {{column}} in it, a fixed value, or a variable an earlier CreateEntity published with as:), or mark the column OPTIONAL in the erDiagram.`,
                }
              );
            }
          }
        }

        // EML271: a decision table that will not parse means the step is
        // skipped, and a workflow whose branch silently never runs looks like
        // a workflow that ran and decided nothing.
        if (typeName === "Decision" && has("decisionTable")) {
          try {
            const table = JSON.parse(props.decisionTable!) as {
              outputs?: unknown;
              rules?: unknown;
            };
            if (!table || typeof table !== "object" || Array.isArray(table)) {
              throw new Error("not an object");
            }
            if (!Array.isArray(table.rules) || table.rules.length === 0) {
              this.error("EML271", `%%step ${nodeId} (Decision) has a table with no rows.`, {
                line: lineNo,
                hint: "A table with no rows matches nothing and publishes nothing. Add a row, or drop the step.",
              });
            } else if (Array.isArray(table.outputs)) {
              // Every row must set every output column. The engine drops a row
              // that does not, without saying so, and one such row is enough to
              // stop the whole table matching.
              const columns = (table.outputs as { id?: string }[])
                .map((output) => output?.id)
                .filter((id): id is string => Boolean(id));
              const incomplete = (table.rules as Record<string, unknown>[]).filter((row) =>
                columns.some((column) => row?.[column] === undefined)
              );
              if (incomplete.length > 0) {
                this.error(
                  "EML272",
                  `%%step ${nodeId} (Decision) has ${incomplete.length} row(s) that do not set every output column.`,
                  {
                    line: lineNo,
                    hint: `Give every row a value for each of ${columns.join(", ")} — use "''" for the ones it deliberately leaves blank. The engine discards an incomplete row silently.`,
                  }
                );
              }
            }
          } catch {
            this.error("EML271", `%%step ${nodeId} (Decision) has an invalid "decisionTable".`, {
              line: lineNo,
              hint: '`decisionTable` must be a JSON object and the last key on the line, e.g. decisionTable: {"hitPolicy":"collect","inputs":[…],"outputs":[…],"rules":[…]}.',
            });
          }
        }

        // EML273: naming a rule that the model does not declare leaves the step
        // with nothing to evaluate.
        if (typeName === "Decision" && has("rule") && !ruleNames.has(props.rule!.trim())) {
          this.warn(
            "EML273",
            `%%step ${nodeId} (Decision) names rule "${props.rule!.trim()}", which the model does not declare.`,
            {
              line: lineNo,
              hint: "Declare it in a `kind: rules` flowchart, or author the table inline with decisionTable. A rule seeded outside the model still resolves at runtime.",
            }
          );
        } else if (typeName === "Decision" && has("rule") && !deciding.has(props.rule!.trim())) {
          this.warn(
            "EML273",
            `%%step ${nodeId} (Decision) names rule "${props.rule!.trim()}", which is only a drawn flowchart: it decides nothing, and no later step gets a value from it.`,
            {
              line: lineNo,
              hint: "Give the rule a %%decision-table or %%jdm-graph line, or author the table inline in this step with decisionTable.",
            }
          );
        }

        // EML265: the executor refuses a cross-entity write it cannot aim.
        if (
          (typeName === "UpdateEntity" || typeName === "DeleteEntity") &&
          entityProp &&
          !has("targetSource") &&
          (props.targetField ?? "id").trim() === "id"
        ) {
          this.error(
            "EML265",
            `%%step ${nodeId} (${typeName}) targets "${entityProp}" without saying which row.`,
            {
              line: lineNo,
              hint: "Set targetSource to a context key holding the row id, or targetField to a foreign key column. The executor refuses this rather than guessing a row.",
            }
          );
        }

        // EML275: targetField names a column of the *target* table, matched
        // against the triggering record's id. A child reaching its parent with
        // `entity: Invoice targetField: invoice_id` asks for invoices whose
        // invoice_id is this payment's id — a column the invoice does not have —
        // so the step updates nothing, and the parent never moves.
        if (
          (typeName === "UpdateEntity" || typeName === "DeleteEntity") &&
          entityProp &&
          !has("targetSource") &&
          has("targetField") &&
          props.targetField!.trim() !== "id"
        ) {
          const wanted = entityProp.toLowerCase().replace(/^bus_/, "");
          const target = this.model.entities.find(
            (candidate) =>
              candidate.name.toLowerCase() === wanted ||
              candidate.name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase() === wanted
          );
          const column = props.targetField!.trim();
          if (target && !target.attributes.some((attribute) => attribute.name === column)) {
            const ownColumn = trigger?.attributes.some((attribute) => attribute.name === column);
            this.error(
              "EML275",
              `%%step ${nodeId} (${typeName}) matches ${target.name}.${column}, which ${target.name} does not declare.`,
              {
                line: lineNo,
                hint: ownColumn
                  ? `${column} is a column of the record that started the workflow. To reach the ${target.name} it names, write  targetSource: ${column}  (and drop targetField, which defaults to id).`
                  : `targetField is a column of ${target.name} matched against the triggering record's id — a foreign key on ${target.name} pointing back at it. To reach a ${target.name} the triggering record names, use targetSource with that column.`,
              }
            );
          }
        }

        // EML264: reading a variable nothing has published yet. Entity columns
        // are also in scope, so this is a warning: the checker cannot know the
        // target entity's columns from here.
        const reference = props.targetSource?.trim();
        if (reference && !published.has(reference)) {
          this.warn(
            "EML264",
            `%%step ${nodeId} reads "${reference}", which no earlier step publishes.`,
            {
              line: lineNo,
              hint: `Publish it with \`as: ${reference}\` on a CreateEntity step or \`target: ${reference}\` on a Formula step — unless it is a column of the triggering record.`,
            }
          );
        }

        for (const name of this.stepPublishes(typeName, props, entityProp)) published.add(name);
      }
    }

    // EML269: a %%step outside a section that carries steps does nothing at all.
    for (const { lineNo, text } of this.src.findAll(/^\s*%%step\b/)) {
      if (this.sagaStepLines.has(lineNo)) continue;
      this.warn(
        "EML269",
        `%%step is only read inside a saga or automation workflow: "${text.trim()}"`,
        {
          line: lineNo,
          hint: "Move it into a %%workflow ... kind: saga or %%workflow name: ... section, or delete it.",
        }
      );
    }
  }

  /** Line numbers of every %%step the saga scan claimed. */
  private sagaStepLines = new Set<number>();

  /**
   * One entry per step, whichever dialect declared it.
   *
   * The positional form is one line per step. The automation dialect spreads a
   * step over several lines sharing a node id — a `type:` line and one line per
   * property — so those are folded together here and their property names
   * translated into saga vocabulary. Everything downstream then sees one shape
   * and needs no knowledge that a second dialect exists, which is the same
   * arrangement the compiler makes in workflows/steps.ts.
   *
   * The automation patterns are tried first, deliberately: the positional
   * pattern matches `%%step s1 type: UpdateEntity` too, and reads `type` as the
   * step type — which is exactly the EML261 that made every saga built in the
   * application fail to validate.
   */
  private stepEntries(steps: Array<{ lineNo: number; text: string }>): Array<{
    lineNo: number;
    text: string;
    nodeId: string;
    typeName: string;
    props: Record<string, string>;
    automation: boolean;
  }> {
    type Entry = {
      lineNo: number;
      text: string;
      nodeId: string;
      typeName: string;
      props: Record<string, string>;
      automation: boolean;
    };

    const order: Entry[] = [];
    const auto = new Map<string, Entry>();
    /** The node's entry, created on whichever of its lines arrives first. */
    const entryFor = (nodeId: string, lineNo: number, text: string): Entry => {
      const existing = auto.get(nodeId);
      if (existing) return existing;
      const created: Entry = {
        lineNo,
        text,
        nodeId,
        typeName: "",
        props: {},
        automation: true,
      };
      auto.set(nodeId, created);
      order.push(created);
      return created;
    };

    for (const { lineNo, text } of steps) {
      const line = text.trim();

      const typeLine = line.match(AUTO_TYPE_DIRECTIVE);
      if (typeLine) {
        const [, nodeId = "", typeName = "", rest = ""] = typeLine;
        const entry = entryFor(nodeId, lineNo, text);
        entry.typeName = typeName;
        // Report against the `type:` line: it is the one naming the step, and
        // a property line may well have come first.
        entry.lineNo = lineNo;
        entry.text = text;
        Object.assign(entry.props, this.parseStepProps(rest));
        continue;
      }

      const propLine = line.match(AUTO_PROP_DIRECTIVE);
      if (propLine && propLine[2] !== "type") {
        const [, nodeId = "", key = "", value = ""] = propLine;
        entryFor(nodeId, lineNo, text).props[key] = value.trim();
        continue;
      }

      const match = line.match(/^%%step\s+([A-Za-z_]\w*)\s+([A-Za-z]\w*)\s*(.*)$/);
      if (!match) {
        this.error("EML260", `Invalid %%step syntax: "${line}"`, {
          line: lineNo,
          hint: "Syntax: %%step <nodeId> <StepType> <key>: <value> ..., or %%step <nodeId> type: <StepType> for an automation",
        });
        continue;
      }
      const [, nodeId = "", typeName = "", rest = ""] = match;
      order.push({
        lineNo,
        text,
        nodeId,
        typeName,
        props: this.parseStepProps(rest),
        automation: false,
      });
    }

    for (const entry of order) {
      if (!entry.automation) continue;

      // EML274: property lines with no `type:` line to say what they configure.
      // The compiler treats such a node as a Formula and runs it; saying so is
      // better than letting a step the author never named do something.
      if (!entry.typeName) {
        this.error("EML274", `%%step node "${entry.nodeId}" has no "type:" line.`, {
          line: entry.lineNo,
          hint: `Add %%step ${entry.nodeId} type: <StepType>. Without it the step compiles as a Formula.`,
        });
        continue;
      }
      entry.props = sagaPropsFromAutomation(entry.typeName, entry.props);
    }

    return order.filter((entry) => entry.typeName);
  }

  /**
   * Split the document into the sections that may carry `%%step`.
   *
   * Two headers open one. `%%workflow … kind: saga` is the positional form, and
   * `%%workflow name: <name>` is an automation — which takes its entity from the
   * `%%hook <event> on <Entity>` line that follows, because the automation
   * envelope puts it there rather than on the workflow directive.
   *
   * Both are included because a step written in the automation dialect turns up
   * under either header: the builder writes `%%step s1 type: Formula` even when
   * it emits the positional saga line above it, so reading the dialect only in
   * automation sections would still have failed every saga built in the app.
   *
   * Sections run to the next `%%workflow`/`%%rule` directive, which mirrors how
   * the composer's extractor carves the document up.
   */
  private sagaSections(): Array<{
    name: string;
    entity: string;
    nodeIds: Set<string>;
    steps: Array<{ lineNo: number; text: string }>;
  }> {
    const sections: Array<{
      name: string;
      entity: string;
      nodeIds: Set<string>;
      steps: Array<{ lineNo: number; text: string }>;
    }> = [];

    let current: {
      name: string;
      entity: string;
      nodeIds: Set<string>;
      steps: Array<{ lineNo: number; text: string }>;
    } | null = null;

    const nodeRef =
      /([A-Za-z_]\w*)\s*(?:\(\[[^\]]*\]\)|\(\([^)]*\)\)|\[[^\]]*\]|\{[^}]*\}|\([^)]*\))?/g;
    const edge = /(?:-->|---|-\.->|==>)/;

    const all = this.src.findAll(/.*/);
    for (const { lineNo, text } of all) {
      const trimmed = text.trim();

      const automation = trimmed.match(/^%%workflow\s+name:\s*(.+?)\s*$/);
      if (automation) {
        if (current) sections.push(current);
        // The entity is unknown until the %%hook line below it arrives.
        current = { name: automation[1]!, entity: "", nodeIds: new Set<string>(), steps: [] };
        continue;
      }

      const workflow = trimmed.match(/^%%workflow\s+(\w+)\s+entity:\s*(\w+)\s+kind:\s*(\w+)/);
      if (workflow) {
        if (current) sections.push(current);
        current =
          workflow[3] === "saga"
            ? { name: workflow[1]!, entity: workflow[2]!, nodeIds: new Set<string>(), steps: [] }
            : null;
        continue;
      }
      if (trimmed.startsWith("%%rule ")) {
        if (current) sections.push(current);
        current = null;
        continue;
      }
      if (!current) continue;

      // The automation envelope carries the entity here, not on %%workflow.
      const trigger = trimmed.match(/^%%hook\s+\w+\s+on\s+(\w+)\s*$/);
      if (trigger && !current.entity) {
        current.entity = trigger[1]!;
        continue;
      }

      if (trimmed.startsWith("%%step")) {
        current.steps.push({ lineNo, text });
        this.sagaStepLines.add(lineNo);
        continue;
      }
      if (!trimmed || trimmed.startsWith("%%")) continue;

      // Any bare identifier on a diagram line is a node reference — either end
      // of an edge, or a standalone node definition.
      if (edge.test(trimmed) || /[[({]/.test(trimmed)) {
        nodeRef.lastIndex = 0;
        let m: RegExpExecArray | null;
        // Not matchAll: the body advances lastIndex past zero-length matches.
        // standard exec-loop idiom
        while ((m = nodeRef.exec(trimmed)) !== null) {
          if (m[0].trim()) current.nodeIds.add(m[1]!);
          if (m.index === nodeRef.lastIndex) nodeRef.lastIndex++;
        }
      }
    }
    if (current) sections.push(current);
    return sections;
  }

  /** Every spelling of a declared entity a %%step's `entity:` may use. */
  private entitySpellings(): Set<string> {
    const spellings = new Set<string>();
    for (const entity of this.model.entities) {
      const snake = entity.name
        .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
        .replace(/-/g, "_")
        .toLowerCase();
      const bare = snake.replace(/^bus_/, "");
      spellings.add(entity.name.toLowerCase());
      spellings.add(snake);
      spellings.add(bare);
      spellings.add(`bus_${bare}`);
    }
    return spellings;
  }

  /**
   * The context variables a step makes available to the ones after it.
   *
   * A list rather than a single name: a Decision publishes one variable per
   * output column of whichever row matches. When the table is authored inline
   * the columns are readable from it; when it names a rule they are not, so
   * `publish` is the only declaration available and an absent one means the
   * checker cannot know — it stays quiet rather than guessing wrong.
   */
  private stepPublishes(
    typeName: string,
    props: Record<string, string>,
    entityProp: string | undefined
  ): string[] {
    if (typeName === "CreateEntity") {
      const explicit = props.as?.trim();
      if (explicit) return [explicit];
      return entityProp ? [`${entityProp.replace(/^bus_/, "")}Id`] : [];
    }

    if (typeName === "Formula") {
      const target = props.target?.trim();
      return target ? [target] : [];
    }

    if (typeName === "Decision") {
      const allowed = (props.publish ?? "")
        .split(",")
        .map((name) => name.trim())
        .filter(Boolean);
      if (allowed.length > 0) return allowed;

      const inline = props.decisionTable?.trim();
      if (!inline) return [];
      try {
        const table = JSON.parse(inline) as { outputs?: { field?: string }[] };
        return (table.outputs ?? [])
          .map((output) => output?.field?.trim())
          .filter((field): field is string => Boolean(field));
      } catch {
        // EML271 already reports the parse failure; do not report it twice.
        return [];
      }
    }

    return [];
  }

  /** `key: value` pairs, each value running to the next `key:` token. */
  private parseStepProps(rest: string): Record<string, string> {
    const props: Record<string, string> = {};
    const trimmed = rest.trim();
    if (!trimmed) return props;
    // The `(?!\/\/)` is what keeps a URL whole: `url: https://host/path` would
    // otherwise split at `https:`, leaving `url` empty and `https` an unknown
    // property, so every REST step failed EML262 for a url it plainly had.
    // Kept identical in packages/generator/src/workflows/steps.ts (PROP_SPLIT)
    // and packages/web/src/lib/automation/model.ts, which parse the same line.
    for (const chunk of trimmed.split(/\s+(?=[A-Za-z_]\w*:(?!\/\/))/)) {
      const at = chunk.indexOf(":");
      if (at <= 0) continue;
      const key = chunk.slice(0, at).trim();
      if (key) props[key] = chunk.slice(at + 1).trim();
    }
    return props;
  }

  // -------------------------------------------------------------------------
  // EML250-EML259: %%rule directive checks
  // -------------------------------------------------------------------------

  private checkRuleDirectives(): void {
    const entityNames = new Set(this.model.entities.map((e) => e.name));
    const ruleLines = this.src.findAll(/^%%rule\b/);

    for (const { lineNo, text } of ruleLines) {
      const m = text
        .trim()
        .match(/^%%rule\s+(\w+)\s+on\s+(\w+)(?:\s+event:\s*(\w+))?(?:\s+priority:\s*(\d+))?/);
      if (!m) {
        this.error("EML250", `Invalid %%rule syntax: "${text.trim()}"`, {
          line: lineNo,
          hint: "Syntax: %%rule <name> on <Entity> event: <hookType> priority: <n>",
        });
        continue;
      }
      const [name, entityName, event] = caps(m, 3);

      // EML251: Entity must be declared
      if (!entityNames.has(entityName)) {
        this.warn("EML251", `%%rule "${name}" references undeclared entity "${entityName}".`, {
          line: lineNo,
          hint: `Declare "${entityName}" in the erDiagram section.`,
        });
      }

      // EML252: Event must be a valid hook type (if provided)
      if (event && !this.validHookTypes.has(event)) {
        this.error("EML252", `%%rule "${name}" has unknown event "${event}".`, {
          line: lineNo,
          hint: `Valid event values: ${[...this.validHookTypes].join(", ")}.`,
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // EML300-EML349: Business rule (flowchart) checks
  // -------------------------------------------------------------------------

  private checkRules(): void {
    const entityNames = new Set(this.model.entities.map((e) => e.name));

    for (const rule of this.model.rules) {
      // EML300: Must have at least one inputNode
      const inputs = rule.nodes.filter((n) => n.jdmType === "inputNode");
      if (inputs.length === 0) {
        this.error("EML300", `Rule "${rule.name}" has no start (input) node.`, {
          hint: "Add a stadium node as the start:  A([Start: description]) --> ...  as the first step.",
        });
      } else if (inputs.length > 1) {
        this.warn("EML301", `Rule "${rule.name}" has ${inputs.length} input nodes; expected 1.`, {
          hint: "A well-formed rule has exactly one start stadium. Merge extra start nodes.",
        });
      }

      // EML302: Must have at least one outputNode
      const outputs = rule.nodes.filter((n) => n.jdmType === "outputNode");
      if (outputs.length === 0) {
        this.error("EML302", `Rule "${rule.name}" has no end (output) node.`, {
          hint: "Add a terminal stadium node with only incoming edges:  ... --> Z([End: description])",
        });
      }

      // EML303: Decision nodes should have at least 2 outgoing edges
      const edgeSources = new Map<string, number>();
      for (const e of rule.edges) {
        edgeSources.set(e.source, (edgeSources.get(e.source) ?? 0) + 1);
      }
      for (const node of rule.nodes) {
        if (node.shape === "diamond") {
          const outCount = edgeSources.get(node.id) ?? 0;
          if (outCount < 2) {
            this.warn(
              "EML303",
              `Rule "${rule.name}": decision node "${node.id}" (${node.label}) has only ${outCount} outgoing edge(s).`,
              {
                hint: "Decision (diamond) nodes should branch at least Yes/No — add a second outgoing edge.",
              }
            );
          }
        }
      }

      // EML304: Decision node edges should be labeled
      for (const edge of rule.edges) {
        const srcNode = rule.nodes.find((n) => n.id === edge.source);
        if (srcNode?.shape === "diamond" && !edge.label) {
          this.warn(
            "EML304",
            `Rule "${rule.name}": unlabeled edge from decision node "${srcNode.id}".`,
            {
              hint: `Add a condition label:  ${edge.source} -->|Yes| ${edge.target}  or  ${edge.source} -->|condition| ${edge.target}`,
            }
          );
        }
      }

      // EML305: Disconnected nodes (no incoming or outgoing edges from start)
      if (rule.nodes.length > 0 && rule.edges.length > 0) {
        const reachable = this.reachableNodes(rule);
        for (const node of rule.nodes) {
          if (!reachable.has(node.id) && node.jdmType !== "inputNode") {
            this.warn(
              "EML305",
              `Rule "${rule.name}": node "${node.id}" (${node.label}) is unreachable from the start node.`,
              {
                hint: "Add an edge from the start or another reachable node to this node.",
              }
            );
          }
        }
      }

      // EML306: Empty rule (no nodes)
      if (rule.nodes.length === 0) {
        this.warn("EML306", `Rule "${rule.name}" has no nodes.`, {
          hint: "Add flowchart nodes using the shapes documented in spec/02-business-rules.md.",
        });
      }

      // EML307: Rule entity must be declared
      if (rule.entity && !entityNames.has(rule.entity)) {
        this.warn("EML307", `Rule "${rule.name}" bound to undeclared entity "${rule.entity}".`, {
          hint: `Declare "${rule.entity}" in the erDiagram section or check the %%rule directive.`,
        });
      }
    }
  }

  private reachableNodes(rule: EmlRule): Set<string> {
    const startNode = rule.nodes.find((n) => n.jdmType === "inputNode");
    if (!startNode) return new Set();
    const visited = new Set<string>();
    const queue = [startNode.id];
    while (queue.length > 0) {
      const id = queue.shift()!;
      if (visited.has(id)) continue;
      visited.add(id);
      for (const e of rule.edges) {
        if (e.source === id && !visited.has(e.target)) queue.push(e.target);
      }
    }
    return visited;
  }

  // -------------------------------------------------------------------------
  // EML400-EML449: Workflow checks
  // -------------------------------------------------------------------------

  private checkWorkflows(): void {
    const entityNames = new Set(this.model.entities.map((e) => e.name));

    for (const wf of this.model.workflows) {
      // EML400: Entity must be declared
      if (wf.entity && !entityNames.has(wf.entity)) {
        this.warn("EML400", `Workflow "${wf.name}" bound to undeclared entity "${wf.entity}".`, {
          hint: `Declare "${wf.entity}" in the erDiagram section.`,
        });
      }

      if (wf.kind === "hook") {
        this.checkHookWorkflow(wf);
      } else if (wf.kind === "state") {
        this.checkStateWorkflow(wf);
      } else if (wf.kind === "saga") {
        this.checkSagaWorkflow(wf);
      }
    }
  }

  private checkHookWorkflow(wf: EmlWorkflow): void {
    // EML410: Hook workflow should have %%hook directives
    if (wf.hooks.length === 0 && wf.entity) {
      this.warn(
        "EML410",
        `Hook workflow "${wf.name}" (entity: ${wf.entity}) has no %%hook directives.`,
        {
          hint: `Add  %%hook <type> <handler> on ${wf.entity}  inside or before the flowchart section.`,
        }
      );
    }
  }

  private checkStateWorkflow(wf: EmlWorkflow): void {
    // EML420: Must have transitions
    if (wf.transitions.length === 0) {
      this.warn("EML420", `State workflow "${wf.name}" has no transitions.`, {
        hint: "Add state transitions:  StateA --> StateB : eventName",
      });
      return;
    }

    // EML421: Must have an initial state ([*] --> FirstState)
    const hasInitial = wf.transitions.some((t) => t.from === "[*]");
    if (!hasInitial) {
      this.error(
        "EML421",
        `State workflow "${wf.name}" has no initial transition ([*] --> FirstState).`,
        {
          hint: "Add  [*] --> <firstStateName>  as the first transition.",
        }
      );
    }

    // EML422: Must have at least one final state (<state> --> [*])
    const hasFinal = wf.transitions.some((t) => t.to === "[*]");
    if (!hasFinal) {
      this.warn(
        "EML422",
        `State workflow "${wf.name}" has no final state (no transition to [*]).`,
        {
          hint: "Add  <TerminalState> --> [*]  to mark a terminal state.",
        }
      );
    }

    // EML423: All states should be reachable from initial
    const reachableStates = this.reachableStates(wf);
    for (const state of wf.states) {
      if (!reachableStates.has(state) && state !== "[*]") {
        this.warn(
          "EML423",
          `State workflow "${wf.name}": state "${state}" is not reachable from [*].`,
          {
            hint: `Add a transition to "${state}" from a reachable state, or remove it.`,
          }
        );
      }
    }

    // EML424: All states should eventually reach [*]
    const canReachFinal = this.statesReachingFinal(wf);
    for (const state of wf.states) {
      if (!canReachFinal.has(state)) {
        this.warn(
          "EML424",
          `State workflow "${wf.name}": state "${state}" has no path to a terminal state ([*]).`,
          {
            hint: `Add a transition from "${state}" to [*] or to a state that eventually reaches [*].`,
          }
        );
      }
    }

    this.checkFlowLogic(wf, reachableStates);

    // EML425: Transition events should be valid identifiers
    for (const t of wf.transitions) {
      if (t.event && !this.identRe.test(t.event.replace(/[- ]/g, "_"))) {
        this.warn(
          "EML425",
          `State workflow "${wf.name}": transition event "${t.event}" may not be a valid identifier.`,
          {
            hint: "Use snake_case or camelCase event names (e.g. submit, mark_paid, close_won).",
          }
        );
      }
    }

    // EML426/427/428: the states of a state machine are the values a status
    // column may hold, so they should line up with a declared %%enum.
    //
    // The candidate enum is found by *partial* overlap and not by an exact
    // match. Requiring every state to already appear in the enum was the
    // original test, and it made EML426 unreachable: the branch could only be
    // entered when nothing was missing, so the "states missing from the enum"
    // it then looked for was always empty. The whole point is to catch the
    // model that added a state and forgot the enum value, which is exactly the
    // case an exact match excludes.
    const namedStates = wf.states.filter((state) => state !== "[*]");
    if (wf.entity && namedStates.length > 0) {
      const stateSet = new Set(namedStates);

      // The enum bound to the entity's lifecycle column is the machine's
      // vocabulary. Only when nothing is bound does best overlap decide: two
      // entities with the same five states would otherwise tie, and the first
      // enum declared was reported against the other entity's machine.
      let candidate: { name: string; values: string[]; overlap: number } | undefined;
      const boundName = this.boundLifecycleEnum(wf.entity);
      const bound = boundName ? this.model.enums.find((em) => em.name === boundName) : undefined;
      if (bound) {
        const enumSet = new Set(bound.values);
        const overlap = namedStates.filter((state) => enumSet.has(state)).length;
        candidate = { name: bound.name, values: bound.values, overlap };
      }
      for (const em of bound ? [] : this.model.enums) {
        const enumSet = new Set(em.values);
        const overlap = namedStates.filter((state) => enumSet.has(state)).length;
        if (overlap > 0 && (!candidate || overlap > candidate.overlap)) {
          candidate = { name: em.name, values: em.values, overlap };
        }
      }

      if (!candidate) {
        // No enum shares a single value with these states. Nothing declares
        // what the status column may hold, so the generated column is a free
        // string and a typo in a transition becomes a state no rule can match.
        this.warn(
          "EML428",
          `State workflow "${wf.name}" has no matching %%enum; its states are not a declared vocabulary.`,
          {
            hint: `Add  %%enum ${wf.entity}Status: ${namedStates.join(", ")}  and bind it with  %%field ${wf.entity}.status enum: ${wf.entity}Status`,
          }
        );
      } else {
        const enumSet = new Set(candidate.values);
        const missingInEnum = namedStates.filter((state) => !enumSet.has(state));
        const extraInEnum = candidate.values.filter((value) => !stateSet.has(value));

        if (missingInEnum.length > 0) {
          this.warn(
            "EML426",
            `State workflow "${wf.name}": states [${missingInEnum.join(", ")}] are not in enum "${candidate.name}".`,
            {
              hint: `Add these values to  %%enum ${candidate.name}: ...`,
            }
          );
        }
        if (extraInEnum.length > 0) {
          this.info(
            "EML427",
            `Enum "${candidate.name}" has values [${extraInEnum.join(", ")}] not present as states in workflow "${wf.name}".`,
            {
              hint: "These may be future states or unreachable values — remove if not needed.",
            }
          );
        }
      }
    }
  }

  /** The lines of a `%%workflow <name>` section: from its header to the next section. */
  private workflowSection(name: string): { start: number; lines: string[] } | undefined {
    const all = this.src.text().split("\n");
    const header = new RegExp(`^\\s*%%workflow\\s+${escapeRe(name)}\\s`);
    const start = all.findIndex((line) => header.test(line));
    if (start < 0) return undefined;
    let end = start + 1;
    while (end < all.length && !/^\s*(%%workflow\s|%%rule\s|erDiagram\b)/.test(all[end]!)) end++;
    return { start: start + 1, lines: all.slice(start, end) };
  }

  /*
   * EML429, EML440-EML443: a state machine that parses and reaches its end can
   * still describe something no business does. These are the faults that can be
   * told from the drawing itself, whatever the domain.
   */
  private checkFlowLogic(wf: EmlWorkflow, reachable: Set<string>): void {
    const section = this.workflowSection(wf.name);
    const lineOf = (from: string, to: string): number | undefined => {
      if (!section) return undefined;
      const edge = new RegExp(`^\\s*${escapeRe(from)}\\s*-->\\s*${escapeRe(to)}\\b`);
      const at = section.lines.findIndex((line) => edge.test(line));
      return at < 0 ? section.start : section.start + at;
    };
    const moves = wf.transitions.filter((t) => t.from !== "[*]" && t.to !== "[*]");
    const forward = moves.filter((t) => !/^reopen$/i.test(t.event ?? ""));
    const is = (set: Set<string>, state: string) => set.has(state.toLowerCase());

    const generic = moves.filter((t) => GENERIC_EVENTS.has((t.event ?? "").toLowerCase()));
    const first = generic[0];
    if (first) {
      this.warn(
        "EML429",
        `State workflow "${wf.name}": ${generic.length} move(s) are called "${first.event}", which does not say what is being done.`,
        {
          line: lineOf(first.from, first.to),
          hint: "Name each move for what the person does: submit, approve, admit, dispatch, settle. %%rbac grants a move by that name.",
        }
      );
    }

    for (const t of forward) {
      const edge = `"${t.from} --> ${t.to}"`;
      if (is(FAILED_OUTCOMES, t.from) && is(FAILED_OUTCOMES, t.to) && t.from !== "failed") {
        this.warn(
          "EML440",
          `State workflow "${wf.name}": ${edge} leads from one failed outcome to another.`,
          {
            line: lineOf(t.from, t.to),
            hint: `Remove the move and draw "${t.to}" from the working state where it really happens.`,
          }
        );
      } else if (is(FINISHED_STATES, t.from) && is(NEVER_HAPPENED, t.to)) {
        this.warn(
          "EML441",
          `State workflow "${wf.name}": ${edge} cancels work that is already finished.`,
          {
            line: lineOf(t.from, t.to),
            hint: `Draw "${t.to}" from the states before "${t.from}". Undoing finished work is its own state, such as reversed or returned.`,
          }
        );
      }
    }

    // What can be reached without ever passing through a failed outcome.
    const clean = new Set<string>();
    const queue = wf.transitions.filter((t) => t.from === "[*]").map((t) => t.to);
    while (queue.length > 0) {
      const state = queue.shift()!;
      if (state === "[*]" || clean.has(state) || is(FAILED_OUTCOMES, state)) continue;
      clean.add(state);
      for (const t of wf.transitions) if (t.from === state) queue.push(t.to);
    }
    for (const state of reachable) {
      if (!is(SUCCESS_STATES, state) || clean.has(state)) continue;
      const into = moves.find((t) => t.to === state);
      this.warn(
        "EML442",
        `State workflow "${wf.name}": "${state}" can only be reached through a failed outcome.`,
        {
          line: into ? lineOf(into.from, into.to) : section?.start,
          hint: `Draw the move into "${state}" from the working state that leads to it when all goes well.`,
        }
      );
    }

    for (const state of reachable) {
      if (!is(FREE_STATES, state)) continue;
      const out = moves.find((t) => t.from === state);
      if (!out || moves.some((t) => t.to === state && t.from !== state)) continue;
      this.warn(
        "EML443",
        `State workflow "${wf.name}": nothing returns to "${state}", so a record is used once and never again.`,
        {
          line: lineOf(out.from, out.to),
          hint: `Draw the move back to "${state}" from the state in which the record is given up or made ready again.`,
        }
      );
    }
  }

  /*
   * EML431, EML432: in a saga's chart every box between its start and its end
   * does something, and every step is on a path from the start.
   */
  private checkSagaChart(wf: EmlWorkflow): void {
    const section = this.workflowSection(wf.name);
    if (!section) return;
    const steps = new Map<string, number>();
    const nodes = new Map<string, { shape: string; line: number }>();
    const edges: Array<[string, string]> = [];
    for (const [index, raw] of section.lines.entries()) {
      const text = raw.trim();
      const line = section.start + index;
      const step = /^%%step\s+(\w+)\s/.exec(text);
      if (step) steps.set(step[1]!, line);
      if (text.startsWith("%%") || /^(flowchart|graph)\b/.test(text)) continue;
      for (const found of text.matchAll(/(\w+)\s*(\(\[|\[|\{|\(\()/g)) {
        if (!nodes.has(found[1]!)) nodes.set(found[1]!, { shape: found[2]!, line });
      }
      const ids = text
        .replace(/\|[^|]*\|/g, "")
        .replace(/(\(\[|\[|\{|\(\().*?(\]\)|\]|\}|\)\))/g, "")
        .split(/\s*(?:-->|-\.->|==>)\s*/)
        .map((id) => id.trim());
      for (let i = 0; i + 1 < ids.length; i++) edges.push([ids[i]!, ids[i + 1]!]);
    }
    if (steps.size === 0) return;
    const sources = new Set(edges.map((edge) => edge[0]));
    const targets = new Set(edges.map((edge) => edge[1]));
    for (const [id, node] of nodes) {
      const terminal =
        node.shape === "([" || node.shape === "((" || !sources.has(id) || !targets.has(id);
      if (terminal || steps.has(id)) continue;
      this.warn("EML431", `Workflow "${wf.name}": box "${id}" has no %%step, so it does nothing.`, {
        line: node.line,
        hint: `Add  %%step ${id} <type> …  saying what the box does, or take the box out of the chart.`,
      });
    }
    const reached = new Set([...sources].filter((id) => !targets.has(id)));
    for (const id of reached) for (const [from, to] of edges) if (from === id) reached.add(to);
    for (const [id, line] of steps) {
      if (!nodes.has(id) || reached.has(id)) continue;
      this.warn(
        "EML432",
        `Workflow "${wf.name}": step "${id}" is on no path from the start of the chart.`,
        { line, hint: `Join "${id}" to the chart from the step it follows.` }
      );
    }
  }

  private reachableStates(wf: EmlWorkflow): Set<string> {
    const visited = new Set<string>();
    const queue = wf.transitions.filter((t) => t.from === "[*]").map((t) => t.to);
    while (queue.length > 0) {
      const s = queue.shift()!;
      if (visited.has(s) || s === "[*]") continue;
      visited.add(s);
      for (const t of wf.transitions) {
        if (t.from === s && !visited.has(t.to)) queue.push(t.to);
      }
    }
    return visited;
  }

  private statesReachingFinal(wf: EmlWorkflow): Set<string> {
    // Reverse reachability: which states can reach [*]?
    const canReach = new Set<string>();
    // Seed: direct transitions to [*]
    for (const t of wf.transitions) {
      if (t.to === "[*]") canReach.add(t.from);
    }
    // Propagate backwards
    let changed = true;
    while (changed) {
      changed = false;
      for (const t of wf.transitions) {
        if (canReach.has(t.to) && !canReach.has(t.from) && t.from !== "[*]") {
          canReach.add(t.from);
          changed = true;
        }
      }
    }
    return canReach;
  }

  private checkSagaWorkflow(wf: EmlWorkflow): void {
    this.checkSagaChart(wf);

    // EML430: a saga's steps come from %%step directives. It used to be checked
    // for %%hook directives instead, from when saga was a documented-but-unbuilt
    // kind — a saga with steps and no hooks is the normal case now.
    const declared = this.sagaSections().find((section) => section.name === wf.name);
    if (declared && declared.steps.length === 0 && wf.hooks.length === 0) {
      this.warn("EML430", `Saga workflow "${wf.name}" declares no steps.`, {
        hint: "Bind its flowchart nodes with %%step directives, e.g. %%step B UpdateEntity field: status value: escalated.",
      });
    }
  }

  // -------------------------------------------------------------------------
  // EML500-EML529: Cross-document consistency checks
  // -------------------------------------------------------------------------

  private checkCrossDocument(): void {
    const entityNames = new Set(this.model.entities.map((e) => e.name));
    const enumNames = new Set(this.model.enums.map((e) => e.name));
    const entityAttrMap = new Map<string, Map<string, EmlAttribute>>();
    for (const e of this.model.entities) {
      const m = new Map<string, EmlAttribute>();
      for (const a of e.attributes) m.set(a.name, a);
      entityAttrMap.set(e.name, m);
    }

    // EML500: State workflow entity should have a status/state field
    for (const wf of this.model.workflows) {
      if (wf.kind === "state" && wf.entity && entityNames.has(wf.entity)) {
        const attrs = entityAttrMap.get(wf.entity);
        const hasStatusField =
          attrs && (attrs.has("status") || attrs.has("state") || attrs.has("stage"));
        if (!hasStatusField) {
          this.warn(
            "EML500",
            `State workflow "${wf.name}" is bound to "${wf.entity}" which has no "status", "state", or "stage" field.`,
            {
              hint: `Add  string status  to "${wf.entity}" — the state machine needs a field to track the current state.`,
            }
          );
        }
      }
    }

    const stateFields = this.stateFields();

    // EML509: `final` and `error` are lifecycle values — a record locked as done,
    // and one whose Draft workflows failed. A machine drawing a state under either
    // name would store a value the application reads as something else.
    for (const wf of this.model.workflows) {
      if (wf.kind !== "state" || !wf.entity) continue;
      for (const state of new Set([
        ...wf.states,
        ...wf.transitions.flatMap((t) => [t.from, t.to]),
      ])) {
        if (!(RESERVED_STATE_NAMES as readonly string[]).includes(state)) continue;
        this.error(
          "EML509",
          `State workflow "${wf.name}" draws a state named "${state}", which the record lifecycle reserves.`,
          {
            line: this.src.findLine(new RegExp(`^\\s*(?:\\w+\\s*-->\\s*)?${state}\\b`)),
            hint: `Rename it (e.g. ${state === "final" ? "completed" : "failed"}). Every state that ends the diagram (x --> [*]) is already Final, and Error is where a record whose workflows failed goes.`,
          }
        );
      }
    }

    // EML517: the rules of a create judge the record as the draft it is saved as — its flow's
    // first state is written after them. A condition that wants another state there never holds,
    // so what the rule refuses is accepted, silently ("a resolved case needs its notes").
    let created: { rule: string; entity: string } | undefined;
    for (const { lineNo, text } of this.src.findAll(/^\s*%%(?:rule|action)\b/)) {
      const header = text.match(/^\s*%%rule\s+(\w+)\s+on\s+(\w+)\s+event:\s*(\w+)/);
      if (header) {
        const [, rule = "", entity = "", event = ""] = header;
        created = /create/i.test(event) ? { rule, entity } : undefined;
        continue;
      }
      if (/^\s*%%rule\b/.test(text)) created = undefined;
      const field = created && stateFields.get(created.entity);
      const flow = this.model.workflows.find(
        (wf) => wf.kind === "state" && wf.entity === created?.entity
      );
      const when = text.match(/\bwhen:\s*(.*?)(?=\s+\w+:\s|$)/)?.[1] ?? "";
      if (!created || !field || !flow || /\bor\b/.test(when)) continue;
      const states = new Set(flow.transitions.flatMap((t) => [t.from, t.to]));
      const wanted =
        when.match(new RegExp(`\\b${field}\\s*==\\s*["']([^"']*)["']`))?.[1] ??
        [...states].find((state) =>
          new RegExp(`\\b${state.toLowerCase().replace(/\W/g, "")}_at\\s*!=\\s*null`).test(when)
        );
      if (!wanted || wanted === "[*]" || wanted.toLowerCase() === "draft") continue;
      this.warn(
        "EML517",
        `Rule "${created.rule}" runs when ${created.entity} records are created and asks for "${wanted}", a state no new record is in yet: the condition never holds.`,
        {
          line: lineNo,
          hint: `Put this line in a rule of its own with event: beforeUpdate — a button press into "${wanted}" is judged by it — or leave ${field} out of the condition if it is about the new record.`,
        }
      );
    }

    this.checkFixedWrites();
    this.checkRuleColumns();

    // EML513: a machine that ends at the state a record starts in. Every `x --> [*]` state is
    // Final, and a Final record is locked — so every record of the entity is locked the moment it is
    // saved, can be neither edited nor deleted, and moves on only by a button. The education model
    // drew `draft --> [*]` ("a draft may be discarded") beside `draft --> active`; every consent
    // record and support plan was then uneditable from creation.
    for (const wf of this.model.workflows) {
      if (wf.kind !== "state" || !wf.entity) continue;
      const initial = new Set(wf.transitions.filter((t) => t.from === "[*]").map((t) => t.to));
      for (const state of initial) {
        if (!wf.transitions.some((t) => t.from === state && t.to === "[*]")) continue;
        this.warn(
          "EML513",
          `State workflow "${wf.name}" ends the diagram at its first state "${state}" (${state} --> [*]): every ${wf.entity} is Final and locked as soon as it is saved.`,
          {
            line: this.src.findLine(new RegExp(`^\\s*${state}\\s*-->\\s*\\[\\*\\]`)),
            hint: `Remove  ${state} --> [*] . A start state a record may leave is not an end state; if a record can be discarded from it, say so with a move to a state that ends the diagram (e.g. ${state} --> discarded).`,
          }
        );
      }
    }

    // EML512: a rule and saga pair that moves a record when a person records the
    // time of a move. A button is the move now, so these would move the record a
    // second time behind it. The fixer removes them (language/move-facts.ts).
    for (const section of findRetiredMoves(this.src.text(), (entity) => stateFields.get(entity))
      .sections) {
      this.warn(
        "EML512",
        section.kind === "saga"
          ? `Saga "${section.name}" only moves ${section.entity} to a state; an action button makes that move now.`
          : section.kind === "action"
            ? `Action "${section.name}" only starts a move saga for ${section.entity}; an action button makes that move now.`
            : `Rule "${section.name}" only starts move sagas for ${section.entity}; an action button makes those moves now.`,
        {
          line: section.line,
          hint: "Remove it — the fixer does. The <state>_at columns stay: the application stamps them when the record reaches the state.",
        }
      );
    }

    // EML508: a saga writing a state its entity's machine never draws would put
    // the record somewhere every rule and workflow downstream was written without.
    for (const write of this.sagaWrites) {
      const match = write.match(/^(\w+)\.(\w+)=(.+)$/);
      if (!match) continue;
      const [, entity = "", field = "", value = ""] = match;
      if (stateFields.get(entity) !== field) continue;
      const drawn = new Set<string>();
      for (const wf of this.model.workflows) {
        if (wf.kind !== "state" || wf.entity !== entity) continue;
        for (const state of wf.states) drawn.add(state);
        for (const t of wf.transitions) {
          drawn.add(t.from);
          drawn.add(t.to);
        }
      }
      if (!drawn.has(value)) {
        this.warn(
          "EML508",
          `A saga writes ${entity}.${field} = ${value}, a state ${entity}'s state machine does not draw.`,
          {
            line: this.src.findLine(
              new RegExp(`UpdateEntity\\b.*\\bfield:\\s*${field}\\b.*\\bvalue:\\s*${value}\\b`)
            ),
            hint: `Draw ${value} in ${entity}'s stateDiagram-v2 with an edge into it, or write one of its states.`,
          }
        );
      }
    }

    // EML501: %%field enum references — check they exist
    // (done already in checkFieldDirectives, but also check attributes with enumRef from parser)
    for (const entity of this.model.entities) {
      for (const attr of entity.attributes) {
        if (attr.enumRef && !enumNames.has(attr.enumRef)) {
          this.warn(
            "EML501",
            `Attribute "${entity.name}.${attr.name}" has enum reference "${attr.enumRef}" but no matching %%enum is declared.`,
            {
              hint: `Add  %%enum ${attr.enumRef}: value1, value2  to the document.`,
            }
          );
        }
      }
    }

    // EML502: FK attributes — verify a relationship exists between this entity and the referenced entity
    const declaredNames = new Set(this.model.entities.map((candidate) => candidate.name));
    for (const entity of this.model.entities) {
      /*
       * Parents this entity declares an edge to, minus the ones another foreign
       * key already accounts for by name. The generator resolves an unnamed
       * key through exactly this list — see `buildFkOverrides` — so a column
       * the compiler resolves must not be reported here as resolving to
       * nothing. `ImagingReport.radiologist_id` derives a `Radiologist` nobody
       * declared, and the model plainly says `Doctor ||--o{ ImagingReport`;
       * the compiler wins, and the definition is the bug.
       */
      const claimed = new Set(
        entity.attributes
          .filter((candidate) => candidate.isForeignKey && candidate.name.endsWith("_id"))
          .map((candidate) => this.fkToEntityName(candidate.name))
          .filter((name) => declaredNames.has(name))
      );
      const spareParents = this.model.relationships
        .filter((r) => r.target === entity.name && r.source !== entity.name)
        .map((r) => r.source)
        .filter((name) => declaredNames.has(name) && !claimed.has(name));

      for (const attr of entity.attributes) {
        if (attr.isForeignKey && attr.name.endsWith("_id")) {
          // Derive the expected parent entity name from the FK attribute name
          const parentEntityName = this.fkToEntityName(attr.name);
          const hasRelationship = this.model.relationships.some(
            (r) =>
              (r.source === entity.name || r.target === entity.name) &&
              (r.source === parentEntityName || r.target === parentEntityName)
          );
          // A name that resolves to nothing, on an entity with a spare declared
          // parent, is the case the generator overrides rather than drops.
          const resolvedByRelationship =
            !declaredNames.has(parentEntityName) && spareParents.length > 0;
          if (resolvedByRelationship) spareParents.shift();

          if (!hasRelationship && !resolvedByRelationship) {
            this.info(
              "EML502",
              `FK attribute "${entity.name}.${attr.name}" has no relationship to "${parentEntityName}".`,
              {
                hint: `Add:  ${parentEntityName} ||--o{ ${entity.name} : "..."  (or reverse for manyToOne).`,
              }
            );
          }
        }
      }
    }

    // EML503: Entities with no relationships at all (isolated)
    if (this.model.entities.length > 1) {
      const connectedEntities = new Set<string>();
      for (const r of this.model.relationships) {
        connectedEntities.add(r.source);
        connectedEntities.add(r.target);
      }
      for (const e of this.model.entities) {
        if (!connectedEntities.has(e.name)) {
          this.info("EML503", `Entity "${e.name}" has no relationships to other entities.`, {
            hint: "Is this intentional? Isolated entities are valid but may indicate a missing relationship.",
          });
        }
      }
    }

    // EML504: Duplicate rule names
    const ruleNames = new Set<string>();
    for (const rule of this.model.rules) {
      if (ruleNames.has(rule.name)) {
        this.warn("EML504", `Duplicate rule name "${rule.name}".`, {
          hint: "Give each business rule a unique name in its %%rule directive.",
        });
      }
      ruleNames.add(rule.name);
    }

    // EML505: Duplicate workflow names
    const workflowNames = new Set<string>();
    for (const wf of this.model.workflows) {
      if (workflowNames.has(wf.name)) {
        this.warn("EML505", `Duplicate workflow name "${wf.name}".`, {
          hint: "Give each workflow a unique name in its %%workflow directive.",
        });
      }
      workflowNames.add(wf.name);
    }

    // EML506: Rules with no entity binding have limited generator impact
    for (const rule of this.model.rules) {
      if (!rule.entity) {
        this.info("EML506", `Rule "${rule.name}" has no entity binding.`, {
          hint: `Add  %%rule ${rule.name} on <Entity> event: <hookType>  to bind this rule to an entity lifecycle.`,
        });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// The checker, as a function
// ---------------------------------------------------------------------------

/**
 * Check an EML document held in memory.
 *
 * Everything below this line reads a file, writes an `.error` file beside it and
 * prints in colour, none of which a browser tab can do — but the checking itself
 * only ever needed the text. Exposing it is what lets `appwithai-wasm` and the
 * upload page refuse a broken model with the same diagnostics the CLI prints,
 * rather than each growing a weaker check of its own.
 */
export function checkSource(source: string): CheckResult {
  return new CheckEngine(parseEml(source), source).run();
}

// ---------------------------------------------------------------------------
// Auto-fixable error codes — the fixer knows how to repair these
// ---------------------------------------------------------------------------

/** Issues the fixer.ts can repair automatically. */
export const AUTO_FIXABLE_CODES = new Set([
  "EML603", // obscure: spelled as words or in the wrong case → the code
  "EML604", // a field property declared twice → delete the earlier line
  "EML606", // %%field … unique: → %%index … unique
  "EML661", // a secret in %%config → delete the line
  "EML662", // a setting declared twice → delete the earlier line
  "EML117", // no PK → add string id PK
  "EML421", // no initial state → add [*] --> firstState
  "EML422", // no terminal state → add lastState --> [*]
  "EML001", // missing meta name → add %%meta name:
  "EML114", // FK not ending in _id → append the suffix (_by columns then resolve to bus_user)
  "EML112", // duplicate attribute → delete the later line, keeping the stronger constraints
  "EML103", // a column the generator adds → delete the line
  "EML288", // a %%jdm-graph check saved as quoted text → remove the quotes
  "EML287", // camelCase identifier in a rule condition → rewrite it snake_case
  "EML169", // an entity with no icon → add the one its name suggests (language/icons.ts)
  "EML179", // an icon lucide does not have → the nearest one it has
  "EML172", // columns no %%section row places → append them to the entity's last section
  "EML174", // a %%section row of three or more → split it into rows of two
  "EML175", // a column placed twice → remove the later placement
  "EML178", // the state field placed in a %%section row → remove it from the row
  "EML248", // status: on an entity with no state flow → remove it
  "EML512", // a move rule or saga a button replaces → remove it (language/move-facts.ts)
]);

/** Structured output written to <file>.error for the fixer to consume. */
interface ErrorFileContent {
  /** The .mmd file that was checked. */
  file: string;
  /** ISO timestamp of this check run. */
  checkedAt: string;
  /** Language spec version the checker ran against. */
  languageVersion: string;
  summary: { errors: number; warnings: number; infos: number; ok: boolean };
  issues: Array<
    Issue & {
      /** Whether fixer.ts can repair this automatically. */
      autoFixable: boolean;
    }
  >;
}

function buildErrorFile(
  result: CheckResult,
  filePath: string,
  languageVersion: string
): ErrorFileContent {
  return {
    file: path.resolve(filePath),
    checkedAt: new Date().toISOString(),
    languageVersion,
    summary: {
      errors: result.errors,
      warnings: result.warnings,
      infos: result.infos,
      ok: result.ok,
    },
    issues: result.issues.map((issue) => ({
      ...issue,
      autoFixable: AUTO_FIXABLE_CODES.has(issue.code),
    })),
  };
}

function writeErrorFile(filePath: string, content: ErrorFileContent): void {
  const errorFilePath = `${filePath.replace(/\.mmd$/, "")}.mmd.error`;
  writeFileSync(errorFilePath, JSON.stringify(content, null, 2), "utf8");
}

// ---------------------------------------------------------------------------
// Formatter
// ---------------------------------------------------------------------------

function formatIssues(issues: Issue[], filePath: string, showHints: boolean): string {
  if (issues.length === 0) return "";
  const lines: string[] = [];
  for (const issue of issues) {
    const col = sevColor(issue.severity);
    const label = sevLabel(issue.severity);
    const loc = issue.line ? c.dim(`:${issue.line}`) : "";
    const filePart = c.dim(`${path.basename(filePath)}${loc}`);
    const code = c.dim(`[${issue.code}]`);
    lines.push(`  ${col(label)} ${code} ${filePart}  ${issue.message}`);
    if (showHints && issue.hint) {
      lines.push(`         ${c.dim("→")} ${c.dim(issue.hint)}`);
    }
    if (issue.context) {
      lines.push(`         ${c.dim(issue.context)}`);
    }
  }
  return lines.join("\n");
}

function formatSummary(result: CheckResult, filePath: string): string {
  const parts: string[] = [];
  if (result.errors > 0) parts.push(c.red(`${result.errors} error(s)`));
  else parts.push(c.green("0 errors"));
  if (result.warnings > 0) parts.push(c.yellow(`${result.warnings} warning(s)`));
  else parts.push("0 warnings");
  if (result.infos > 0) parts.push(c.cyan(`${result.infos} info`));
  return `${c.dim(path.basename(filePath))}  ${parts.join(c.dim(" · "))}`;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function printHelp(): void {
  console.log(`${c.bold("eml-check")} — EML language checker

${c.bold("USAGE")}
  bun language/checker.ts <file.mmd> [options]
  bun language/checker.ts <dir/>         # Check all .mmd files in a directory

${c.bold("OPTIONS")}
  --strict     Treat warnings as errors (exit 1)
  --baseline <file>
               The model this one was made from. Lists what is missing, changed or
               newly restricted (EML701-EML704); exit 1 on any with --strict
  --json       Machine-readable JSON output
  --no-color   Disable ANSI colour
  --no-hint    Suppress inline hints
  --summary    Print summary line only
  -h, --help   Show this help

${c.bold("EXAMPLES")}
  bun language/checker.ts examples/crm.eml.mmd
  bun language/checker.ts examples/crm.eml.mmd --strict
  bun language/checker.ts examples/ --json
  bun language/checker.ts common/language/examples/drug-discovery.eml.mmd --no-hint

${c.bold("EXIT CODES")}
  0  No errors (warnings allowed unless --strict)
  1  One or more errors (or warnings with --strict)
  2  Bad invocation / file not found
`);
}

async function checkFile(
  filePath: string,
  languageVersion: string
): Promise<{ result: CheckResult; file: string; errorFilePath: string }> {
  const result = checkSource(readFileSync(filePath, "utf8"));

  // Always write the .error file (overwrites previous run)
  const errorContent = buildErrorFile(result, filePath, languageVersion);
  writeErrorFile(filePath, errorContent);
  const errorFilePath = `${filePath.replace(/\.mmd$/, "")}.mmd.error`;

  return { result, file: filePath, errorFilePath };
}

async function main(): Promise<void> {
  const baselineAt = process.argv.indexOf("--baseline");
  const args = process.argv
    .slice(2)
    .filter(
      (a, i) => !a.startsWith("--") && a !== "-h" && !(baselineAt > 0 && i + 2 === baselineAt + 1)
    );
  const flags = {
    strict: hasFlag("--strict"),
    json: hasFlag("--json"),
    showHints: !hasFlag("--no-hint"),
    summary: hasFlag("--summary"),
    help: hasFlag("--help") || hasFlag("-h") || process.argv.includes("-h"),
  };

  if (flags.help || process.argv.length < 3) {
    printHelp();
    process.exit(0);
  }

  const inputArg = args[0];
  if (!inputArg) {
    console.error(c.red("Error: No input file or directory specified."));
    printHelp();
    process.exit(2);
  }

  if (!existsSync(inputArg)) {
    console.error(c.red(`Error: File or directory not found: ${inputArg}`));
    process.exit(2);
  }

  const baselinePath = baselineAt > 0 ? process.argv[baselineAt + 1] : undefined;
  if (baselineAt > 0) {
    if (!baselinePath || !existsSync(baselinePath)) {
      console.error(c.red(`Error: Base file not found: ${baselinePath ?? "(none given)"}`));
      process.exit(2);
    }
    if (path.resolve(baselinePath) === path.resolve(inputArg)) {
      console.error(c.red("Error: The base and the model are the same file."));
      process.exit(2);
    }
  }

  // Collect files to check
  let files: string[];
  const { statSync, readdirSync } = await import("node:fs");
  const stat = statSync(inputArg);
  if (stat.isDirectory()) {
    const entries = readdirSync(inputArg, { withFileTypes: true });
    files = entries
      .filter((e) => e.isFile() && e.name.endsWith(".mmd"))
      .map((e) => path.join(inputArg, e.name));
    if (files.length === 0) {
      console.error(c.yellow(`No .mmd files found in: ${inputArg}`));
      process.exit(0);
    }
    if (baselinePath) {
      console.error(c.red("Error: --baseline compares one model, not a directory."));
      process.exit(2);
    }
  } else {
    files = [inputArg];
  }

  // Language version (for .error file metadata)
  let languageVersion = "1.0.0";
  try {
    const { loadLanguageDefinition } = await import("./index");
    languageVersion = loadLanguageDefinition().language.version;
  } catch {
    /* ignore */
  }

  // Run checks
  const allResults: Array<{ result: CheckResult; file: string; errorFilePath: string }> = [];
  for (const file of files) {
    try {
      const r = await checkFile(file, languageVersion);
      allResults.push(r);
    } catch (err) {
      console.error(
        c.red(`Error reading ${file}: ${err instanceof Error ? err.message : String(err)}`)
      );
      process.exit(2);
    }
  }

  // Loaded only when asked for: comparing needs the fixer, which imports this file.
  const model = allResults[0];
  const enhanced =
    baselinePath && model
      ? (await import("./enhance")).compareWithBase(
          readFileSync(baselinePath, "utf8"),
          readFileSync(model.file, "utf8")
        )
      : undefined;

  // Output
  if (flags.json) {
    const output = allResults.map(({ result, file }) => ({
      file,
      ok: flags.strict
        ? result.issues.filter((i) => i.severity !== "info").length === 0
        : result.ok,
      errors: result.errors,
      warnings: result.warnings,
      infos: result.infos,
      issues: result.issues,
      ...(enhanced ? { preservation: enhanced } : {}),
    }));
    console.log(JSON.stringify(output.length === 1 ? output[0] : output, null, 2));
  } else {
    let totalErrors = 0;
    let totalWarnings = 0;

    for (const { result, file, errorFilePath } of allResults) {
      const effectiveErrors = flags.strict ? result.errors + result.warnings : result.errors;

      if (!flags.summary) {
        const header = `\n${c.bold("Checking")} ${c.cyan(file)}`;
        console.log(header);
        const formatted = formatIssues(result.issues, file, flags.showHints);
        if (formatted) {
          console.log(formatted);
        } else {
          console.log(c.green("  ✓ No issues found."));
        }
        // Always report where the error file was written
        const autoFixCount = result.issues.filter(
          (i) => AUTO_FIXABLE_CODES.has(i.code) && i.severity === "error"
        ).length;
        const fixHint =
          autoFixCount > 0
            ? c.cyan(
                ` (${autoFixCount} auto-fixable — run: bun language/fixer.ts ${path.basename(errorFilePath)})`
              )
            : "";
        console.log(c.dim(`  → wrote ${path.relative(process.cwd(), errorFilePath)}${fixHint}`));
      }

      if (enhanced) {
        const { formatPreservation, preservationVerdict } = await import("./preservation");
        if (!flags.summary) console.log(`\n${formatPreservation(enhanced)}`);
        console.log(`  ${preservationVerdict(enhanced)}`);
      }
      console.log(`  ${formatSummary(result, file)}`);
      totalErrors += effectiveErrors;
      totalWarnings += result.warnings;
    }

    if (allResults.length > 1) {
      console.log();
      console.log(
        c.bold("Total: ") +
          (totalErrors > 0 ? c.red(`${totalErrors} error(s)`) : c.green("0 errors")) +
          c.dim("  ·  ") +
          (totalWarnings > 0 ? c.yellow(`${totalWarnings} warning(s)`) : "0 warnings")
      );
    }
  }

  // Exit code
  const anyErrors = allResults.some(({ result }) =>
    flags.strict ? result.errors > 0 || result.warnings > 0 : result.errors > 0
  );
  process.exit(anyErrors || (flags.strict && enhanced?.preserved === false) ? 1 : 0);
}

// Run only when this file *is* the command. Importing it — which the WASM
// generator now does, to check a model before compiling it — must not start a
// CLI, parse argv, or exit the process.
if (import.meta.main) {
  main().catch((err) => {
    console.error(c.red(`Fatal: ${err instanceof Error ? err.message : String(err)}`));
    if (process.env.EML_DEBUG) console.error(err);
    process.exit(2);
  });
}
