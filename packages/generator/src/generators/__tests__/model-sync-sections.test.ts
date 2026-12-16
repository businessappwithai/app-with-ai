import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { checkSource } from "../../../../../common/language/checker";
import { emptyAutomation, newStep, serializeAutomation } from "../../../../editors/src/lib/automation/model";
import { extractRuleSections } from "../../eml";
import { compileRules, parseRuleActions } from "../../rules";
import {
  mergeRulesAndWorkflows,
  parseSections,
  type RuleRow,
  type WorkflowRow,
} from "../../../templates/tanstack-start-nestjs/backend/src/modules/model-sync/section-merge";

/**
 * The model sync writes an administrator's rule and workflow changes back into
 * `definition/model.eml.mmd`. It used to cut the document at its first `%%rule`,
 * throw the rest away and rebuild it from the database: one run of drug-discovery's
 * suites lost all 164 `%%report` and 80 `%%dashboard` lines, every `%%hook`,
 * `%%step` and `%%trigger`, and added 22 `%%jdm-graph` blobs. These hold it to
 * changing only the section a change is about.
 */

const ROOT = resolve(__dirname, "../../../../..");
const TEMPLATE = resolve(ROOT, "packages/generator/templates/tanstack-start-nestjs/backend/src/modules/model-sync");
const read = (file: string) => readFileSync(resolve(ROOT, file), "utf8");
const MODELS = {
  hospital: read("common/language/examples/hospital-management-system.eml.mmd"),
  drug: read("common/language/examples/drug-discovery.eml.mmd"),
  crm: read("common/language/examples/crm.eml.mmd"),
};

/** The rows the seed writes for a model's own rules, untouched. */
function seededRules(source: string): RuleRow[] {
  return compileRules(extractRuleSections(source)).map((rule) => ({
    rule_name: rule.name,
    entity_name: rule.tableName,
    operation: rule.operation,
    jdm_content: rule.jdmContent,
    title: null,
    is_active: true,
    created_by: "seed",
    updated_by: "seed",
  }));
}

const DIRECTIVES = ["report", "dashboard", "section", "field", "hook", "step", "trigger", "rbac", "action", "workflow", "rule"];
function counts(source: string): Record<string, number> {
  return Object.fromEntries(
    DIRECTIVES.map((name) => [name, source.split("\n").filter((line) => new RegExp(`^\\s*%%${name}\\b`).test(line)).length])
  );
}
const errors = (source: string) =>
  checkSource(source).issues.filter((issue) => issue.severity === "error").map((issue) => `${issue.code} ${issue.message}`);

describe("model sync: a section at a time", () => {
  it("carries the generator's rule write-back byte for byte", () => {
    expect(readFileSync(resolve(TEMPLATE, "rule-writeback.ts"), "utf8")).toBe(
      read("packages/generator/src/rules/writeback.ts")
    );
  });

  it.each(Object.entries(MODELS))("leaves %s untouched when nothing was changed", (_name, source) => {
    const result = mergeRulesAndWorkflows(source, source, { rules: seededRules(source), workflows: [] });
    expect(result.changed).toEqual([]);
    expect(result.text).toBe(source);
  });

  it("finds every rule and workflow section, and nothing the sections do not own", () => {
    const lines = MODELS.hospital.split("\n");
    const sections = parseSections(lines);
    expect(sections.filter((section) => section.kind === "rule").length).toBe(3);
    expect(sections.filter((section) => section.kind === "workflow").length).toBe(53);
    for (const section of sections) {
      const owned = lines.slice(section.start, section.end);
      expect(owned.some((line) => /^\s*%%(report|dashboard|section|field|rbac)\b/.test(line))).toBe(false);
    }
  });

  it("rewrites only the actions of a model rule an administrator edited", () => {
    const source = MODELS.hospital;
    const rows = seededRules(source);
    const target = rows.find((row) => row.rule_name === "BillingCalculation")!;
    const graph = JSON.parse(String(target.jdm_content));
    const table = graph.nodes.find((node: { type: string }) => node.type === "decisionTableNode");
    const refusal = table.content.rules.find((row: Record<string, string>) => row.o1 === "'prevent'");
    refusal.o2 = "'The discount is larger than the invoice'";
    target.jdm_content = JSON.stringify(graph);
    target.updated_by = "admin-1";

    const result = mergeRulesAndWorkflows(source, source, { rules: rows, workflows: [] });
    expect(result.changed).toEqual(["rule:billingcalculation"]);
    const before = source.split("\n");
    const after = result.text.split("\n");
    expect(after.length).toBe(before.length);
    const differing = after.filter((line, index) => line !== before[index]);
    expect(differing).toEqual([
      "%%action rejectExcessDiscount validation-error when: gross_amount < discount_amount message: The discount is larger than the invoice",
    ]);
    // The compiler reads back exactly what was stored.
    const recompiled = compileRules(extractRuleSections(result.text)).find((rule) => rule.name === "BillingCalculation")!;
    expect(parseRuleActions(extractRuleSections(result.text).find((s) => s.name === "BillingCalculation")!.flowchart).map((a) => a.props.message)).toContain(
      "The discount is larger than the invoice"
    );
    expect(JSON.parse(recompiled.jdmContent)).toEqual(graph);
    expect(errors(result.text)).toEqual([]);
  });

  it("appends a rule built in the app, and removes it again exactly when it is deactivated", () => {
    const source = MODELS.crm;
    const rows = seededRules(source);
    const designed: RuleRow = {
      rule_name: "largeDealReview",
      entity_name: "bus_opportunity",
      operation: "UPDATE",
      title: "Large deal review",
      jdm_content: JSON.stringify({
        hitPolicy: "collect",
        inputs: [{ id: "i1", name: "Record", field: "" }],
        outputs: [
          { id: "o1", name: "Action", field: "action" },
          { id: "o2", name: "Message", field: "message" },
        ],
        rules: [{ _id: "largeDealReview-tooBig", i1: "amount > 1000000", o1: "'prevent'", o2: "'Needs a director'" }],
      }),
      is_active: true,
      created_by: "admin-1",
      updated_by: "admin-1",
    };
    const added = mergeRulesAndWorkflows(source, source, { rules: [...rows, designed], workflows: [] });
    expect(added.changed).toEqual(["rule:largedealreview"]);
    expect(added.text.startsWith(source.replace(/\n$/, ""))).toBe(true);
    expect(added.text).toContain("%%rule largeDealReview on Opportunity event: beforeUpdate");
    expect(added.text).toContain("%%action tooBig validation-error when: amount > 1000000 message: Needs a director");
    expect(errors(added.text)).toEqual([]);
    expect(counts(added.text)).toEqual({ ...counts(source), rule: counts(source).rule + 1, action: counts(source).action + 1 });

    const removed = mergeRulesAndWorkflows(added.text, source, {
      rules: [...rows, { ...designed, is_active: false }],
      workflows: [],
    });
    expect(removed.text).toBe(source);
  });

  it("writes an edited generated validation rule under the name the seed knows", () => {
    const source = MODELS.crm;
    const generated: RuleRow = {
      rule_name: "Account validation",
      entity_name: "bus_account",
      operation: "ALL",
      title: null,
      jdm_content: JSON.stringify({
        nodes: [
          { id: "input", name: "Input", type: "inputNode" },
          {
            id: "t",
            name: "Account validation",
            type: "decisionTableNode",
            content: {
              hitPolicy: "first",
              inputs: [{ id: "i1", name: "Name", field: "name" }],
              outputs: [{ id: "o1", name: "Action", field: "action" }],
              rules: [{ _id: "r1", i1: "null, \"\"", o1: "'prevent'" }],
            },
          },
          { id: "output", name: "Output", type: "outputNode" },
        ],
        edges: [
          { id: "e1", sourceId: "input", targetId: "t" },
          { id: "e2", sourceId: "t", targetId: "output" },
        ],
      }),
      is_active: true,
      created_by: "seed",
      updated_by: "admin-1",
    };
    const result = mergeRulesAndWorkflows(source, source, { rules: [...seededRules(source), generated], workflows: [] });
    expect(result.text).toContain("%%meta name: Account validation");
    expect(result.text).toContain("%%rule bus_account_validation on Account event: customValidate");
    expect(result.text).toMatch(/%%jdm-graph \{/);
    expect(errors(result.text)).toEqual([]);
    const compiled = compileRules(extractRuleSections(result.text)).find((rule) => rule.name === "bus_account_validation");
    expect(compiled?.tableName).toBe("bus_account");
  });

  it("appends a process built in the app as the editor wrote it, and drops it when deleted", () => {
    const source = MODELS.crm;
    const automation = emptyAutomation("Opportunity", "saga");
    automation.name = "Notify finance";
    automation.sagaOperation = "UPDATE";
    const step = newStep("UpdateEntity");
    step.props = { field: "description", value: "Finance notified" };
    automation.steps = [step];
    const row: WorkflowRow = {
      name: "Notify finance",
      entity_name: "bus_opportunity",
      operation: "UPDATE",
      mermaid_code: serializeAutomation(automation),
      kind: "automation",
      trigger_type: "automatic",
      is_active: true,
      source: "designer",
    };
    const added = mergeRulesAndWorkflows(source, source, { rules: seededRules(source), workflows: [row] });
    expect(added.changed).toEqual(["workflow:notifyfinance"]);
    // One header, the editor's own.
    expect(added.text.match(/%%workflow NotifyFinance /g)?.length).toBe(1);
    expect(errors(added.text)).toEqual([]);
    // Saved again: unchanged.
    const again = mergeRulesAndWorkflows(added.text, source, { rules: seededRules(source), workflows: [row] });
    expect(again.text).toBe(added.text);

    const deleted = mergeRulesAndWorkflows(added.text, source, {
      rules: seededRules(source),
      workflows: [],
      removed: [{ kind: "workflow", name: "Notify finance", entityName: "bus_opportunity" }],
    });
    expect(deleted.text).toBe(source);
  });

  it("puts an edited status flow in the model's place, and the model's back when it is withdrawn", () => {
    const source = MODELS.hospital;
    const flow: WorkflowRow = {
      name: "Employee status",
      entity_name: "bus_employee",
      operation: "UPDATE",
      kind: "state",
      mermaid_code: [
        "stateDiagram-v2",
        "    [*] --> DRAFT",
        "    DRAFT --> ACTIVE : advance",
        "    ACTIVE --> SEPARATED : advance",
        "    SEPARATED --> [*]",
      ].join("\n"),
      is_active: true,
      source: "designer",
    };
    const edited = mergeRulesAndWorkflows(source, source, { rules: seededRules(source), workflows: [flow] });
    expect(edited.changed).toEqual(["workflow:employeelifecycle"]);
    expect(edited.text).toContain("%%workflow EmployeeLifecycle entity: EMPLOYEE kind: state\nstateDiagram-v2\n    [*] --> DRAFT\n    DRAFT --> ACTIVE : advance\n    ACTIVE --> SEPARATED : advance");
    expect(edited.text).not.toContain("ON_LEAVE --> SUSPENDED");
    expect(counts(edited.text)).toEqual(counts(source));

    const withdrawn = mergeRulesAndWorkflows(edited.text, source, { rules: seededRules(source), workflows: [] });
    expect(withdrawn.text).toBe(source);
    const deactivated = mergeRulesAndWorkflows(edited.text, source, {
      rules: seededRules(source),
      workflows: [{ ...flow, is_active: false }],
    });
    expect(deactivated.text).toBe(source);
  });

  it("never touches what the database does not hold: reports, dashboards, hooks, steps, triggers", () => {
    const source = MODELS.drug;
    const rows = seededRules(source).map((row) => ({ ...row, updated_by: "admin-1" }));
    const result = mergeRulesAndWorkflows(source, source, { rules: rows, workflows: [] });
    // Every rule re-read from what the engine stores, and still: the same model.
    expect(counts(result.text)).toEqual(counts(source));
    expect(errors(result.text)).toEqual([]);
  });

  it("keeps an automation whose header follows its diagram whole, and removes it whole", () => {
    // How suite 06c stores one through the API: diagram first, then `%%workflow name:`.
    const source = MODELS.drug;
    const row: WorkflowRow = {
      name: "e2e-bound-Program",
      entity_name: "bus_program",
      operation: "ENTER:ACTIVE",
      kind: "automation",
      mermaid_code: [
        "flowchart TD",
        "    start([Moved]) --> s1[Create a row that cannot exist]",
        "    s1 --> done([Response])",
        "%%workflow name: e2e-bound-Program",
        "%%hook afterUpdate on Program",
        "%%step s1 type: CreateEntity",
      ].join("\n"),
      is_active: true,
      source: "designer",
    };
    const added = mergeRulesAndWorkflows(source, source, { rules: seededRules(source), workflows: [row] });
    const lines = added.text.split("\n");
    const section = parseSections(lines).find((candidate) => candidate.key === "workflow:e2eboundprogram")!;
    expect(lines.slice(section.start, section.end)).toEqual([
      "%%meta name: e2e-bound-Program",
      "%%meta kind: workflow",
      "flowchart TD",
      "%%workflow name: e2e-bound-Program",
      "    start([Moved]) --> s1[Create a row that cannot exist]",
      "    s1 --> done([Response])",
      "%%hook afterUpdate on Program",
      "%%step s1 type: CreateEntity",
    ]);
    expect(section.entity).toBe("Program");
    const deleted = mergeRulesAndWorkflows(added.text, source, {
      rules: seededRules(source),
      workflows: [],
      removed: [{ kind: "workflow", name: "e2e-bound-Program" }],
    });
    expect(deleted.text).toBe(source);
  });
});
