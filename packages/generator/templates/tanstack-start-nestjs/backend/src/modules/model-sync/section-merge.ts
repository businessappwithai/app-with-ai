/**
 * Writing the database's rules and workflows back into the model, one section
 * at a time.
 *
 * The model is mostly not rules and workflows: below its first `%%rule` sit
 * `%%report`, `%%dashboard`, `%%section`, `%%field` lines and hook workflows
 * the database never stores. So a sync changes only the sections an
 * administrator changed, in place, and leaves every other line byte for byte:
 *
 * | Row | What the sync does |
 * |---|---|
 * | rule still as seeded (`updated_by = 'seed'`) | nothing |
 * | rule an administrator saved, with a section of its name | rewrites that section |
 * | rule saved in the app, with no section | appends one |
 * | rule deactivated, or deleted (`removed`) | removes its section |
 * | workflow the model declared (`source = 'model'`, locked) | nothing |
 * | designer status flow | replaces the model's state section for that entity; gone, restores it from the baseline |
 * | designer automation | replaces or appends its section; deactivated or deleted, removes it |
 *
 * The baseline is `model/model.eml.mmd`, the model as generated: what a
 * section goes back to when the change that replaced it is withdrawn.
 *
 * Pure — no Nest, no database — so `generators/__tests__/model-sync-sections.test.ts`
 * drives it over the example models.
 */

import { entityNamesByTable } from "./dictionary-block";
import { ruleSectionBody } from "./rule-writeback";

/* ── Reading a document into sections ───────────────────────────────────── */

const RULE_HEADER = /^\s*%%rule\s+([A-Za-z_][\w-]*)\s+on\s+(\S+)(.*)$/;
const WORKFLOW_HEADER = /^\s*%%workflow\s+([A-Za-z_][\w-]*)\s+entity:\s*(\S+)(.*)$/;
/** The automation form: a section of its own, its entity taken from `%%hook`. */
const AUTOMATION_HEADER = /^\s*%%workflow\s+name:\s*(.+?)\s*$/;
const DIAGRAM = /^\s*(erDiagram|flowchart|graph|stateDiagram(-v2)?)\b/;
const LEAD_META = /^\s*%%meta\s+(name|kind):/;
/** Directives a section owns: they mean something only inside it. */
const OWNED = /^\s*%%(action|step|loop|hook|guard|jdm-graph|decision-table)\b/;
/** `%% words` — prose. Kept inside a section, handed to what follows at its end. */
const COMMENT = /^\s*%%(\s|$)/;

export interface Section {
  kind: "rule" | "workflow";
  /** `rule:<name>` / `workflow:<name>`, the name folded by `foldName`. */
  key: string;
  name: string;
  entity: string;
  /** `kind:` of a workflow header: hook, saga or state. */
  flowKind?: string;
  /** First line (its lead `%%meta` and diagram keyword), header, end (exclusive). */
  start: number;
  headerAt: number;
  end: number;
}

/** One spelling for a name: `My process`, `MyProcess` and `my_process` are one section. */
export function foldName(name: string): string {
  return name.replace(/[^A-Za-z0-9]/g, "").toLowerCase();
}

function headerOf(line: string): Omit<Section, "start" | "headerAt" | "end"> | null {
  const rule = RULE_HEADER.exec(line);
  if (rule) {
    return { kind: "rule", key: `rule:${foldName(rule[1]!)}`, name: rule[1]!, entity: rule[2]! };
  }
  const workflow = WORKFLOW_HEADER.exec(line);
  if (workflow) {
    const flowKind = /\bkind:\s*(\w+)/.exec(workflow[3] ?? "")?.[1];
    return {
      kind: "workflow",
      key: `workflow:${foldName(workflow[1]!)}`,
      name: workflow[1]!,
      entity: workflow[2]!,
      ...(flowKind ? { flowKind } : {}),
    };
  }
  const automation = AUTOMATION_HEADER.exec(line);
  if (automation) {
    return { kind: "workflow", key: `workflow:${foldName(automation[1]!)}`, name: automation[1]!, entity: "" };
  }
  return null;
}

function isOwned(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (!trimmed.startsWith("%%")) return true; // a diagram line
  return OWNED.test(line) || COMMENT.test(line);
}

/** The sections of a document, in order. Lines outside them are nobody's and never move. */
export function parseSections(lines: readonly string[]): Section[] {
  const heads: Array<{ at: number; head: NonNullable<ReturnType<typeof headerOf>> }> = [];
  lines.forEach((line, at) => {
    const head = headerOf(line);
    if (head) heads.push({ at, head });
  });

  const starts = heads.map(({ at }, index) => {
    const floor = index > 0 ? heads[index - 1]!.at + 1 : 0;
    let start = at;
    let diagram = false;
    while (start - 1 >= floor) {
      const previous = lines[start - 1]!;
      if (LEAD_META.test(previous)) start -= 1;
      else if (!diagram && DIAGRAM.test(previous)) {
        diagram = true;
        start -= 1;
      } else break;
    }
    return start;
  });

  return heads.map(({ at, head }, index) => {
    const limit = index + 1 < heads.length ? starts[index + 1]! : lines.length;
    let diagram = lines.slice(starts[index]!, at).some((line) => DIAGRAM.test(line));
    let end = at + 1;
    while (end < limit) {
      const line = lines[end]!;
      if (DIAGRAM.test(line)) {
        if (diagram) break;
        diagram = true;
      } else if (!isOwned(line)) break;
      end += 1;
    }
    // Trailing blanks and prose introduce what follows, not this section.
    while (end > at + 1 && (!lines[end - 1]!.trim() || COMMENT.test(lines[end - 1]!))) end -= 1;

    let entity = head.entity;
    if (!entity) {
      // The automation form names its entity on its `%%hook` line.
      for (const line of lines.slice(at + 1, end)) {
        const hook = /^\s*%%hook\s+\w+(?:\s+[A-Za-z_]\w*)?\s+on\s+([A-Za-z_][\w-]*)/.exec(line);
        if (hook) {
          entity = hook[1]!;
          break;
        }
      }
    }
    return { ...head, entity, start: starts[index]!, headerAt: at, end };
  });
}

/* ── Changing a document a section at a time ────────────────────────────── */

function replaceLines(lines: string[], section: Section, next: string[]): string[] {
  return [...lines.slice(0, section.start), ...next, ...lines.slice(section.end)];
}

function removeLines(lines: string[], section: Section): string[] {
  const out = [...lines.slice(0, section.start), ...lines.slice(section.end)];
  // Undo the blank line an append put in front of it.
  const at = section.start;
  if (at > 0 && out[at - 1] === "" && (at >= out.length || out[at] === "")) out.splice(at - 1, 1);
  return out;
}

function appendLines(lines: string[], next: string[]): string[] {
  const out = [...lines];
  const at = out.length > 0 && out[out.length - 1] === "" ? out.length - 1 : out.length;
  out.splice(at, 0, "", ...next);
  return out;
}

/* ── What the database holds ────────────────────────────────────────────── */

export interface RuleRow {
  rule_name: string;
  entity_name: string;
  operation: string | null;
  jdm_content: unknown;
  title?: string | null;
  is_active: boolean | null;
  created_by?: string | null;
  updated_by?: string | null;
}

export interface WorkflowRow {
  name: string;
  entity_name: string;
  operation?: string | null;
  mermaid_code?: string | null;
  kind?: string | null;
  trigger_type?: string | null;
  is_active?: boolean | null;
  source?: string | null;
}

/** A row deleted outright: the database no longer says it existed, so the caller does. */
export interface RemovedRow {
  kind: "rule" | "workflow";
  name: string;
  entityName?: string;
}

export interface MergeInput {
  rules: RuleRow[];
  workflows: WorkflowRow[];
  removed?: RemovedRow[];
}

export interface MergeResult {
  text: string;
  /** Section keys rewritten, appended or removed. */
  changed: string[];
  /** Rows the model cannot say, with the reason. */
  skipped: string[];
}

/** As seeded and untouched: the model's own text already says it. */
function isSeeded(row: RuleRow): boolean {
  if (row.updated_by === "seed") return true;
  return (row.updated_by === null || row.updated_by === undefined) && row.created_by === "seed";
}

/**
 * The `%%rule` name for a row. The designer stores identifiers; a generated
 * validation rule is named for people ("Fee Invoice validation") and is
 * written under its legacy identifier, `<table>_validation`, which the seed
 * recognises as the same rule.
 */
export function ruleIdentifier(row: Pick<RuleRow, "rule_name" | "entity_name">): string {
  const name = row.rule_name.trim();
  if (/^[A-Za-z_][\w-]*$/.test(name)) return name;
  if (/ validation$/.test(name) && row.entity_name) return `${row.entity_name}_validation`;
  const cleaned = name.replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  return /^[A-Za-z_]/.test(cleaned) ? cleaned : `rule_${cleaned || "unnamed"}`;
}

export function pascalWorkflowName(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9]+/g, " ").trim();
  if (!cleaned) return "Workflow";
  return cleaned
    .split(" ")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join("");
}

const OPERATION_OF_EVENT: Array<[RegExp, string]> = [
  [/create$/i, "CREATE"],
  [/update$/i, "UPDATE"],
  [/delete$/i, "DELETE"],
];

function operationOfEvent(event: string | undefined): string {
  for (const [pattern, operation] of OPERATION_OF_EVENT) if (pattern.test(event ?? "")) return operation;
  return "ALL";
}

function eventOfOperation(operation: string | null | undefined): string {
  switch ((operation ?? "").toUpperCase()) {
    case "UPDATE":
      return "beforeUpdate";
    case "DELETE":
      return "beforeDelete";
    case "ALL":
      // A hook type the checker knows, which reads as every operation — the
      // editors' choice too (eventForOperation).
      return "customValidate";
    default:
      return "beforeCreate";
  }
}

function ensureDiagram(body: string, keyword: string): string[] {
  const lines = body.replace(/\s+$/, "").split("\n");
  while (lines.length && !lines[0]!.trim()) lines.shift();
  const first = lines.find((line) => line.trim() && !line.trim().startsWith("%%")) ?? "";
  return DIAGRAM.test(first) ? lines : [keyword, ...lines];
}

/* ── The merge ──────────────────────────────────────────────────────────── */

export function mergeRulesAndWorkflows(
  source: string,
  baseline: string | undefined,
  input: MergeInput
): MergeResult {
  let lines = source.split("\n");
  const baseLines = baseline?.split("\n") ?? [];
  const baseSections = parseSections(baseLines);
  const entities = entityNamesByTable(source);
  for (const [table, name] of entityNamesByTable(baseline ?? "")) {
    if (!entities.has(table)) entities.set(table, name);
  }
  const changed: string[] = [];
  const skipped: string[] = [];

  // Read again only when a section changed: there is a lookup per rule, and a large model has
  // thousands of rules in tens of thousands of lines. `lines` is replaced, never edited in place.
  let parsed: { of: readonly string[]; sections: Section[] } | undefined;
  const sectionsNow = (): Section[] => {
    if (parsed?.of !== lines) parsed = { of: lines, sections: parseSections(lines) };
    return parsed.sections;
  };
  const find = (key: string) => sectionsNow().find((section) => section.key === key);
  const textOf = (section: Section, from: readonly string[] = lines) =>
    from.slice(section.start, section.end);
  const same = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((line, index) => line === b[index]);
  const put = (key: string, next: string[]) => {
    const current = find(key);
    if (current) {
      if (same(textOf(current), next)) return;
      lines = replaceLines(lines, current, next);
    } else {
      lines = appendLines(lines, next);
    }
    changed.push(key);
  };
  const drop = (key: string) => {
    const current = find(key);
    if (!current) return;
    lines = removeLines(lines, current);
    changed.push(key);
  };
  const entityOf = (table: string) =>
    entities.get(table) ?? (table.startsWith("bus_") ? undefined : table);

  /* Rules */
  const activeRuleKeys = new Set<string>();
  for (const row of input.rules) {
    const identifier = ruleIdentifier(row);
    const key = `rule:${foldName(identifier)}`;
    if (row.is_active === false) {
      drop(key);
      continue;
    }
    activeRuleKeys.add(key);
    if (isSeeded(row)) continue;

    const entity = entityOf(row.entity_name);
    if (!entity) {
      skipped.push(`rule ${row.rule_name}: no entity in the model for table ${row.entity_name}`);
      continue;
    }
    const current = find(key);
    const base = baseSections.find((section) => section.key === key);
    const old = current ? textOf(current) : base ? textOf(base, baseLines) : undefined;
    const oldSection = current ?? base;

    let lead: string[];
    let header: string;
    let body: string;
    if (old && oldSection) {
      const headerIndex = oldSection.headerAt - oldSection.start;
      lead = old.slice(0, headerIndex);
      const oldHeader = old[headerIndex]!;
      const event = /\bevent:\s*(\S+)/.exec(oldHeader)?.[1];
      header =
        operationOfEvent(event) === (row.operation ?? "ALL").toUpperCase()
          ? oldHeader
          : oldHeader.replace(/\bevent:\s*\S+/, `event: ${eventOfOperation(row.operation)}`);
      body = old.slice(headerIndex + 1).join("\n");
      if (row.title) {
        const at = lead.findIndex((line) => /^\s*%%meta\s+name:/.test(line));
        if (at >= 0) lead[at] = lead[at]!.replace(/(%%meta\s+name:\s*).*$/, `$1${row.title}`);
      }
    } else {
      lead = [`%%meta name: ${row.title ?? row.rule_name}`, "%%meta kind: rules"];
      header = `%%rule ${identifier} on ${entity} event: ${eventOfOperation(row.operation)}`;
      body = "";
    }
    const nextBody = ruleSectionBody(identifier, row.jdm_content, body);
    put(key, [...lead, header, ...nextBody.split("\n")]);
  }

  /* Workflows: the model's own are locked and never rewritten. */
  const designer = input.workflows.filter((row) => row.source === "designer");
  const activeFlowTables = new Set<string>();

  for (const row of designer) {
    const entity = entityOf(row.entity_name);
    if (!entity) {
      skipped.push(`workflow ${row.name}: no entity in the model for table ${row.entity_name}`);
      continue;
    }
    const diagram = row.mermaid_code ?? "";

    if (row.kind === "state") {
      if (row.is_active === false) continue; // reverts below
      activeFlowTables.add(row.entity_name);
      const model = sectionsNow().find(
        (section) => section.flowKind === "state" && foldName(section.entity) === foldName(entity)
      );
      if (model) {
        // The flow of record for its table: keep the model's name, take the drawing.
        const old = textOf(model);
        const headerIndex = model.headerAt - model.start;
        put(model.key, [...old.slice(0, headerIndex + 1), ...ensureDiagram(diagram, "stateDiagram-v2")]);
      } else {
        const name = pascalWorkflowName(row.name);
        put(`workflow:${foldName(name)}`, [
          `%%meta name: ${row.name}`,
          "%%meta kind: workflow",
          `%%workflow ${name} entity: ${entity} kind: state`,
          ...ensureDiagram(diagram, "stateDiagram-v2"),
        ]);
      }
      continue;
    }

    // An automation's stored text is a whole section when it carries a header —
    // `%%workflow <Name> entity: … kind: saga …` or `%%workflow name: …` — and a
    // hook chain's is a diagram alone.
    const stored = ensureDiagram(diagram, "flowchart TD");
    const own = parseSections(stored)[0];
    let next: string[];
    let key: string;
    if (own) {
      // Header first, whatever order the stored text has it in (the API takes it
      // after the diagram as readily as before): a section starts at its header,
      // so a diagram above it would be left behind as nobody's lines.
      const keywordAt = stored.findIndex((line) => DIAGRAM.test(line));
      const headerAt = own.headerAt;
      const rest = stored.filter(
        (line, index) => index !== keywordAt && index !== headerAt && !LEAD_META.test(line)
      );
      next = [
        `%%meta name: ${row.name}`,
        "%%meta kind: workflow",
        stored[keywordAt]!,
        stored[headerAt]!,
        ...rest,
      ];
      key = own.key;
    } else {
      const name = pascalWorkflowName(row.name);
      next = [
        `%%meta name: ${row.name}`,
        "%%meta kind: workflow",
        `%%workflow ${name} entity: ${entity} kind: hook`,
        ...stored,
      ];
      key = `workflow:${foldName(name)}`;
    }
    if (row.is_active === false) {
      if (!baseSections.some((section) => section.key === key)) drop(key);
      continue;
    }
    put(key, next);
  }

  /* A status flow whose designer row is gone goes back to the model's drawing. */
  for (const base of baseSections) {
    if (base.flowKind !== "state") continue;
    const table = [...entities].find(([, name]) => foldName(name) === foldName(base.entity))?.[0];
    if (table && activeFlowTables.has(table)) continue;
    const current = sectionsNow().find(
      (section) => section.flowKind === "state" && foldName(section.entity) === foldName(base.entity)
    );
    if (!current) continue;
    const original = textOf(base, baseLines);
    if (!same(textOf(current), original)) {
      lines = replaceLines(lines, current, original);
      changed.push(current.key);
    }
  }

  /* Rows deleted outright. A section the model declared is never removed this way. */
  for (const removed of input.removed ?? []) {
    if (removed.kind === "rule") {
      const key = `rule:${foldName(ruleIdentifier({ rule_name: removed.name, entity_name: removed.entityName ?? "" }))}`;
      if (!activeRuleKeys.has(key)) drop(key);
      continue;
    }
    for (const key of [`workflow:${foldName(removed.name)}`, `workflow:${foldName(pascalWorkflowName(removed.name))}`]) {
      if (baseSections.some((section) => section.key === key)) continue;
      if (designer.some((row) => row.is_active !== false && foldName(row.name) === key.slice(9))) continue;
      drop(key);
    }
  }

  return { text: lines.join("\n"), changed, skipped };
}
