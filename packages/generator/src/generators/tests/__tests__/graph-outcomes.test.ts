/**
 * Regression: an application whose rules are drawn as graphs could not be tested.
 *
 * The generated factory read only `%%action` conditions, so with "impact cannot exceed 100" drawn
 * as an expression node every record it made was refused, and 68 tests failed on a sound application.
 *
 * Each condition read off a graph is held here to what zen, which judges the real record, answers.
 */

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { extractRuleSections } from "../../../eml";
import { compileRules } from "../../../rules";
import { readGraph } from "../graph-outcomes";

const { evaluateExpressionSync, ZenEngine } = createRequire(
  path.resolve(__dirname, "../../../../../core/package.json")
)("@gorules/zen-engine") as typeof import("@gorules/zen-engine");

type Row = Record<string, unknown>;

/** input → the given nodes → output, joined by `edges` ("a>b", or "a:handle>b"). */
const graph = (nodes: Row[], edges: string[]) =>
  JSON.stringify({
    nodes: [
      { id: "in", type: "inputNode", name: "in" },
      ...nodes.map((node) => ({ name: node.id, ...node })),
      { id: "out", type: "outputNode", name: "out" },
    ],
    edges: edges.map((edge, index) => {
      const [from = "", targetId] = edge.split(">");
      const [sourceId, sourceHandle] = from.split(":");
      return {
        id: `e${index}`,
        type: "edge",
        sourceId,
        targetId,
        ...(sourceHandle && { sourceHandle }),
      };
    }),
  });

const expression = (id: string, action: string, more: Record<string, string> = {}) => ({
  id,
  type: "expressionNode",
  content: {
    expressions: Object.entries({ action, ...more }).map(([key, value]) => ({
      id: key,
      key,
      value,
    })),
  },
});

const table = (hitPolicy: string, inputs: string[], rows: string[][]) => ({
  id: "t",
  type: "decisionTableNode",
  content: {
    hitPolicy,
    inputs: inputs.map((field) => ({ id: field, name: field, field })),
    outputs: [{ id: "act", name: "act", field: "action" }],
    rules: rows.map((row, index) => ({
      _id: `r${index}`,
      ...Object.fromEntries(inputs.map((field, at) => [field, row[at]])),
      act: row[inputs.length],
    })),
  },
});

async function agree(jdmContent: string, records: Row[]) {
  const { outcomes, complete } = readGraph(jdmContent);
  expect(complete).toBe(true);
  const engine = new ZenEngine();
  const decision = engine.createDecision(Buffer.from(jdmContent));
  const seen = new Set<string>();
  for (const record of records) {
    const { result } = await decision.evaluate(record);
    const answered = [result].flat().map((row) => (row as Row | null)?.action);
    const read = outcomes
      .filter(({ when }) => evaluateExpressionSync(when, record) === true)
      .map(({ action }) => action);
    const acts = answered.filter((action) =>
      ["prevent", "transform", "trigger-workflow"].includes(String(action))
    );
    expect(read, JSON.stringify(record)).toEqual(acts);
    for (const action of acts) seen.add(String(action));
  }
  engine.dispose();
  return [...seen].sort();
}

const scores = [-5, 0, 10, 50, 80, 100, 101].map((n) => ({ n, tier: "free", note: null }));

describe("what a decision graph does, read off its nodes", () => {
  it("reads a choice in an expression, a chain of them included", async () => {
    const ways = `(n > 100) or (n == 0) ? "prevent" : n >= 80 ? "trigger-workflow" : "allow"`;
    const content = graph(
      [expression("x", ways, { message: `n > 100 ? "Too much: stop?" : ""` })],
      ["in>x", "x>out"]
    );
    expect(await agree(content, scores)).toEqual(["prevent", "trigger-workflow"]);
  });

  it("reads a first-match table: a row holds only where none above it did", async () => {
    const content = graph(
      [
        table(
          "first",
          ["n", "tier"],
          [
            ["< 0", "", '"prevent"'],
            [">= 50", '"free","pro"', '"transform"'],
            ["", "", '"allow"'],
          ]
        ),
      ],
      ["in>t", "t>out"]
    );
    const records = scores.flatMap((record) => [record, { ...record, tier: "enterprise" }]);
    expect(await agree(content, records)).toEqual(["prevent", "transform"]);
  });

  it("reads every row of a collect table, and a cell that says empty", async () => {
    const content = graph(
      [
        table(
          "collect",
          ["n", "note"],
          [
            ["> 10 and < 90", "", '"prevent"'],
            ["", 'null, ""', '"transform"'],
          ]
        ),
      ],
      ["in>t", "t>out"]
    );
    const records = scores.flatMap((record) => [record, { ...record, note: "said" }]);
    expect(await agree(content, records)).toEqual(["prevent", "transform"]);
  });

  it("follows a switch to each of its branches, the default included", async () => {
    const statements = [
      { id: "high", condition: "n >= 80" },
      { id: "rest", condition: "", isDefault: true },
    ];
    const content = graph(
      [
        { id: "s", type: "switchNode", content: { hitPolicy: "first", statements } },
        expression("go", '"trigger-workflow"', { workflowName: '"Escalate"' }),
        expression("no", 'n < 0 ? "prevent" : "allow"'),
      ],
      ["in>s", "s:high>go", "s:rest>no", "go>out", "no>out"]
    );
    expect(await agree(content, scores)).toEqual(["prevent", "trigger-workflow"]);
    expect(readGraph(content).outcomes[0]?.workflow).toBe("Escalate");
  });

  it("claims nothing about code, or about a cell it cannot say", () => {
    const code = {
      id: "f",
      type: "functionNode",
      content: { source: "export const handler = () => ({})" },
    };
    expect(readGraph(graph([code], ["in>f", "f>out"]))).toEqual({ outcomes: [], complete: false });
    const cell = graph(
      [
        table(
          "first",
          ["n"],
          [
            ["len($) > 3", '"prevent"'],
            ["", '"prevent"'],
          ]
        ),
      ],
      ["in>t", "t>out"]
    );
    expect(readGraph(cell)).toEqual({ outcomes: [], complete: false });
  });

  it("reads the graphs of the rule-kinds model", async () => {
    const source = readFileSync(
      path.resolve(
        __dirname,
        "../../../../../../scripts/e2e-rules-workflows/models/rule-kinds.eml.mmd"
      ),
      "utf8"
    );
    const read = new Map(
      compileRules(extractRuleSections(source)).map((rule) => [
        rule.name,
        readGraph(rule.jdmContent),
      ])
    );
    expect(read.get("impactCeiling")).toMatchObject({
      complete: true,
      outcomes: [{ action: "prevent", when: "(impact_score > 100)" }],
    });
    expect(read.get("impactNotNegative")?.outcomes).toMatchObject([
      { action: "prevent", when: "(impact_score < 0)" },
    ]);
    expect(read.get("urgentEscalation")?.outcomes).toMatchObject([
      { action: "trigger-workflow", workflow: "EscalateUrgent", when: "(impact_score >= 80)" },
    ]);
    expect(read.get("forbiddenWords")?.complete).toBe(false);
  });
});
