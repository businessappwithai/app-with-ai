/**
 * Business rules as the rule editor saves them: GoRules (zen) decision graphs.
 *
 * The application reads one thing from a rule's final output — `action` — and
 * acts on `prevent` (refuse the write), `transform` (apply `transformData`
 * after it) and `trigger-workflow` (start the process named `workflowName`).
 * Every shape the editors can produce is here: a collect table of whole-record
 * checks, the bare first-hit table the table editor writes, and graphs through
 * an expression, a function or a switch node.
 *
 * Cells are zen expressions: a string literal is quoted ('prevent'), an input
 * cell is a check on the record (`notes == 'x'`).
 */

type Graph = { nodes: Array<Record<string, unknown>>; edges: Array<Record<string, unknown>> };

let positionX = 0;
const node = (id: string, type: string, content?: unknown) => ({
  id,
  type,
  name: id,
  position: { x: (positionX += 200), y: 0 },
  ...(content === undefined ? {} : { content }),
});

const edge = (sourceId: string, targetId: string, sourceHandle?: string) => ({
  id: `${sourceId}-${sourceHandle ?? "out"}-${targetId}`,
  sourceId,
  targetId,
  ...(sourceHandle ? { sourceHandle } : {}),
});

/**
 * A zen string literal. zen has no escape for a quote inside its own kind of
 * quotes — `'O\\'Brien'` never matches O'Brien — so a value with an apostrophe
 * is written in double quotes, and one holding both kinds cannot be written.
 */
export function lit(value: string): string {
  if (!value.includes("'")) return `'${value}'`;
  if (!value.includes('"')) return `"${value}"`;
  throw new Error(`zen cannot write a string holding both kinds of quote: ${value}`);
}

/** A check that a column holds exactly this marker. */
export const markerIs = (column: string, marker: string): string =>
  `${column} != null and ${column} == ${lit(marker)}`;

export interface Row {
  /** A whole-record check; an empty string matches every record. */
  when: string;
  action: "prevent" | "transform" | "trigger-workflow" | "allow";
  message?: string;
  transformData?: Record<string, unknown>;
  workflowName?: string;
}

/**
 * input → decision table (collect: every row that fits acts) → output, with
 * the record read whole by a field-less input — the shape `%%action` compiles to.
 */
export function collectTable(rows: Row[], hitPolicy: "collect" | "first" = "collect"): Graph {
  const outputs = ["action", "message", "transformData", "workflowName"];
  return {
    nodes: [
      node("input", "inputNode"),
      node("table", "decisionTableNode", {
        hitPolicy,
        inputs: [{ id: "i1", name: "Record", field: "" }],
        outputs: outputs.map((field, i) => ({ id: `o${i}`, name: field, field })),
        rules: rows.map((row, i) => ({
          _id: `r${i}`,
          i1: row.when,
          o0: lit(row.action),
          o1: lit(row.message ?? ""),
          o2: row.transformData ? lit(JSON.stringify(row.transformData)) : "''",
          o3: lit(row.workflowName ?? ""),
        })),
      }),
      node("output", "outputNode"),
    ],
    edges: [edge("input", "table"), edge("table", "output")],
  };
}

/**
 * The bare table the table editor saves: one input column bound to a field,
 * plain-text outputs, first hit wins. The engine wraps it into a graph.
 */
export function bareFirstHitTable(
  field: string,
  rows: Array<{ cell: string; action: string; message: string }>
) {
  return {
    hitPolicy: "first",
    inputs: [{ id: "i1", name: field, field }],
    outputs: [
      { id: "o1", name: "Action", field: "action" },
      { id: "o2", name: "Message", field: "message" },
    ],
    rules: rows.map((row, i) => ({ _id: `r${i}`, i1: row.cell, o1: row.action, o2: row.message })),
  };
}

/** input → function node → output. `body` is the handler's returned expression. */
export function functionGraph(body: string): Graph {
  return {
    nodes: [
      node("input", "inputNode"),
      node("fn", "functionNode", {
        source: `export const handler = async (input) => (${body});`,
      }),
      node("output", "outputNode"),
    ],
    edges: [edge("input", "fn"), edge("fn", "output")],
  };
}

/** input → expression node → output. */
export function expressionGraph(expressions: Record<string, string>): Graph {
  return {
    nodes: [
      node("input", "inputNode"),
      node("expr", "expressionNode", {
        expressions: Object.entries(expressions).map(([key, value], i) => ({
          id: `x${i}`,
          key,
          value,
        })),
      }),
      node("output", "outputNode"),
    ],
    edges: [edge("input", "expr"), edge("expr", "output")],
  };
}

/** input → switch (first) → one of two expression nodes → output. */
export function switchGraph(
  condition: string,
  whenTrue: Record<string, string>,
  otherwise: Record<string, string>
): Graph {
  const branch = (id: string, values: Record<string, string>) =>
    node(id, "expressionNode", {
      expressions: Object.entries(values).map(([key, value], i) => ({
        id: `${id}${i}`,
        key,
        value,
      })),
    });
  return {
    nodes: [
      node("input", "inputNode"),
      node("switch", "switchNode", {
        hitPolicy: "first",
        statements: [
          { id: "hit", condition },
          { id: "miss", condition: "" },
        ],
      }),
      branch("yes", whenTrue),
      branch("no", otherwise),
      node("output", "outputNode"),
    ],
    edges: [
      edge("input", "switch"),
      edge("switch", "yes", "hit"),
      edge("switch", "no", "miss"),
      edge("yes", "output"),
      edge("no", "output"),
    ],
  };
}

/** A decision table with plain outputs and no action — what a workflow's Decision step reads. */
export function lookupTable(rows: Array<{ when: string; outputs: Record<string, string> }>): Graph {
  const fields = [...new Set(rows.flatMap((r) => Object.keys(r.outputs)))];
  return {
    nodes: [
      node("input", "inputNode"),
      node("table", "decisionTableNode", {
        hitPolicy: "first",
        inputs: [{ id: "i1", name: "Record", field: "" }],
        outputs: fields.map((field, i) => ({ id: `o${i}`, name: field, field })),
        rules: rows.map((row, i) => ({
          _id: `r${i}`,
          i1: row.when,
          ...Object.fromEntries(fields.map((f, k) => [`o${k}`, lit(row.outputs[f] ?? "")])),
        })),
      }),
      node("output", "outputNode"),
    ],
    edges: [edge("input", "table"), edge("table", "output")],
  };
}
