/**
 * Writing an edited rule back into EML: a decision table read back as the
 * `%%action` lines it was compiled from, or, when it is not that shape, one
 * `%%jdm-graph` line.
 *
 * Imports nothing, because the generated backend carries a byte copy of this
 * file (`backend/src/modules/model-sync/rule-writeback.ts`, held equal by
 * `generators/__tests__/model-sync-sections.test.ts`): the model sync writes
 * an administrator's edit to a rule back into `definition/model.eml.mmd` with
 * the same reading the modelling tool's Enhance page uses.
 */

export interface EditorDecisionTable {
  hitPolicy?: "first" | "collect";
  inputs?: Array<{ id: string; name?: string; field?: string }>;
  outputs?: Array<{ id: string; name?: string; field?: string }>;
  rules?: Array<Record<string, string>>;
}

/* -------------------------------------------------------------------------- */
/*  Reading an edited table back into %%action                                  */
/* -------------------------------------------------------------------------- */

/**
 * The reverse of `RUNTIME_ACTION`: what the table editor shows, in EML's words.
 *
 * A table compiled from `%%action` carries the runtime's `prevent`; the model
 * it came from says `validation-error`. Writing the round trip back is how the
 * enhance page can edit a rule's actions without changing its meaning.
 */
const EML_ACTION: Record<string, string> = {
  prevent: "validation-error",
};

/** Cells the editor shows are zen literals: `'prevent'`. Read the text back. */
function unquoteCell(value: string | undefined): string {
  const text = (value ?? "").trim();
  if (
    text.length >= 2 &&
    (text.startsWith("'") || text.startsWith('"')) &&
    text.endsWith(text[0] as string)
  ) {
    return text.slice(1, -1).replace(/\\'/g, "'");
  }
  return text;
}

/** The cell a row carries for the output column with this field. */
function outputCell(
  table: EditorDecisionTable,
  row: Record<string, string>,
  field: string
): string {
  const column = (table.outputs ?? []).find(
    (candidate) => (candidate.field ?? "").trim() === field
  );
  return column ? unquoteCell(row[column.id]) : "";
}

/** `%%action` names are identifiers; the row's `_id` is the name to keep stable. */
function actionNameFromId(ruleName: string, id: string | undefined, index: number): string {
  const raw = (id ?? "").trim();
  // `buildActionDecisionTable` prefixes every row id with the rule name.
  const prefix = `${ruleName}-`;
  const withoutRule = raw.startsWith(prefix) ? raw.slice(prefix.length) : raw;
  const cleaned = withoutRule.replace(/[^A-Za-z0-9_-]/g, "_");
  return /^[A-Za-z_]/.test(cleaned) && cleaned ? cleaned : `action${index + 1}`;
}

/**
 * The inverse of `buildActionDecisionTable`.
 *
 * The enhance page shows a model's `%%action` directives as the decision table
 * the generated application's rule editor uses. An edit made there has to land
 * back in the model as the directives the checker and compiler already read, so
 * each row is walked back to one `%%action` line: the input columns join into
 * `when:`, and the output cells become the action's properties.
 *
 * The runtime vocabulary is translated back to EML's — `prevent` is written
 * `validation-error` — so the round trip is the identity on an unedited model.
 */
export function serializeRuleActions(ruleName: string, table: EditorDecisionTable): string[] {
  return (table.rules ?? [])
    .map((row, index) => {
      const runtimeType = outputCell(table, row, "action");
      const type = EML_ACTION[runtimeType] ?? runtimeType;
      if (!type) return null;

      const whens = (table.inputs ?? [])
        .map((column) => unquoteCell(row[column.id]))
        .filter(Boolean);
      const when = whens.length ? whens.join(" and ") : "true";

      const name = actionNameFromId(ruleName, row._id, index);
      // `buildActionDecisionTable` invents a message for every row that has
      // none (`<rule>: <action>`). It is not part of the model, so reading it
      // back would add a property the author never wrote.
      const messageCell = outputCell(table, row, "message");
      const message = messageCell === `${ruleName}: ${name}` ? "" : messageCell;
      const workflow = outputCell(table, row, "workflowName");
      const field = outputCell(table, row, "field");
      const value = outputCell(table, row, "value");
      const targetEntity = outputCell(table, row, "targetEntity");
      const linkField = outputCell(table, row, "linkField");

      // Emitted in the order the model's own directives use, so re-saving an
      // untouched rule is a byte-for-byte no-op rather than a reordering.
      const props: Array<[string, string]> = [];
      if (workflow) props.push(["workflow", workflow]);
      if (message) props.push(["message", message]);
      if (field) props.push(["field", field]);
      if (value) props.push(["value", value]);
      if (targetEntity) props.push(["targetEntity", targetEntity]);
      if (linkField) props.push(["linkField", linkField]);

      // A compiled transform carries its payload in `transformData`; a table the
      // author typed may carry only that, so read the target back out of it.
      if (type === "transform" && !field) {
        const payload = outputCell(table, row, "transformData");
        if (payload) {
          try {
            const pair = Object.entries(JSON.parse(payload) as Record<string, unknown>)[0];
            if (pair) props.push(["field", pair[0]], ["value", String(pair[1])]);
          } catch {
            // Not JSON; leave the row without a target rather than guess one.
          }
        }
      }

      return [
        `%%action ${name} ${type} when: ${when}`,
        ...props.map(([key, val]) => `${key}: ${val}`),
      ].join(" ");
    })
    .filter((line): line is string => line !== null);
}

/**
 * Replace a rule body's `%%action` lines, leaving its flowchart untouched.
 *
 * The flowchart is the rule's visual; the compiler reads the actions when a
 * rule declares them. So editing the table must not rewrite the diagram the
 * author drew.
 */
export function replaceRuleActions(body: string, actionLines: string[]): string {
  const lines = (body ?? "").split("\n");
  const isAction = (line: string) => line.trim().startsWith("%%action");
  const first = lines.findIndex(isAction);

  // The rewritten actions go where the old ones were, at their indentation. A
  // rule's body runs to the next `%%rule`, so it can end in the prose that
  // introduces the next section — "%% ---- Business rules — the student
  // record". Appending after that moved this rule's actions under the next
  // rule's heading, which every reader then attributed to the wrong rule.
  if (first >= 0) {
    const indent = (lines[first] ?? "").match(/^\s*/)?.[0] ?? "";
    const before = lines.slice(0, first);
    const after = lines.slice(first).filter((line) => !isAction(line));
    return [...before, ...actionLines.map((line) => indent + line), ...after].join("\n");
  }

  // No actions yet: add them after the diagram, ahead of any trailing prose.
  const kept = [...lines];
  const trailing: string[] = [];
  while (kept.length) {
    const last = (kept[kept.length - 1] ?? "").trim();
    if (last && !last.startsWith("%%")) break;
    trailing.unshift(kept.pop() as string);
  }
  while (trailing.length && !(trailing[0] ?? "").trim()) trailing.shift();
  return [...kept, ...actionLines, ...(trailing.length ? ["", ...trailing] : [])].join("\n");
}

/* -------------------------------------------------------------------------- */
/*  A rule section's body, from what the rules engine stores                    */
/* -------------------------------------------------------------------------- */

interface StoredGraph {
  nodes?: Array<{ id?: string; type?: string; name?: string; content?: unknown }>;
  edges?: unknown[];
}

/** The stored content as an object: a JDM graph, or the bare table the rule editor saves. */
function parseStored(content: unknown): (StoredGraph & EditorDecisionTable) | null {
  if (content && typeof content === "object") return content as StoredGraph & EditorDecisionTable;
  if (typeof content !== "string" || !content.trim()) return null;
  try {
    const parsed = JSON.parse(content);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * The one table of a rule that `%%action` lines can say exactly: a `collect`
 * table whose inputs are whole-record checks (no field) and whose outputs
 * include `action` — what `buildActionDecisionTable` writes — standing alone
 * between the graph's input and output.
 */
export function actionTableOf(content: unknown): EditorDecisionTable | null {
  const stored = parseStored(content);
  if (!stored) return null;
  let table: EditorDecisionTable | undefined;
  if (Array.isArray(stored.nodes)) {
    const tables = stored.nodes.filter((node) => node.type === "decisionTableNode");
    const others = stored.nodes.filter(
      (node) => node.type !== "inputNode" && node.type !== "outputNode" && node.type !== "decisionTableNode"
    );
    if (tables.length !== 1 || others.length > 0) return null;
    table = tables[0]?.content as EditorDecisionTable | undefined;
  } else if (Array.isArray(stored.rules) && Array.isArray(stored.outputs)) {
    table = stored;
  }
  if (!table || table.hitPolicy !== "collect") return null;
  if (!(table.outputs ?? []).some((column) => (column.field ?? "").trim() === "action")) return null;
  if ((table.inputs ?? []).some((column) => (column.field ?? "").trim() !== "")) return null;
  return table;
}

/** A bare table becomes the one-table graph the engine would make of it. */
function asGraph(content: unknown, ruleName: string): StoredGraph | null {
  const stored = parseStored(content);
  if (!stored) return null;
  if (Array.isArray(stored.nodes)) return stored;
  if (!Array.isArray(stored.rules)) return null;
  const tableId = `${ruleName}-table`;
  return {
    nodes: [
      { id: "input", name: "Input", type: "inputNode" },
      { id: tableId, name: ruleName, type: "decisionTableNode", content: stored },
      { id: "output", name: "Output", type: "outputNode" },
    ],
    edges: [
      { id: "edge-1", sourceId: "input", targetId: tableId },
      { id: "edge-2", sourceId: tableId, targetId: "output" },
    ],
  };
}

const PLACEHOLDER_FLOWCHART = "flowchart TD\n  Start([Start]) --> End([End])";

/**
 * The body of a `%%rule` section for what the rules engine now stores.
 *
 * The author's flowchart is kept: it is the rule's picture, and the compiler
 * reads the actions, not the labels. A table `%%action` lines can say is
 * written back as those lines, where the old ones were; anything else (a
 * function, a switch, two tables, a `first` table) is one `%%jdm-graph` line,
 * which `compileRules` reads ahead of the flowchart. Unreadable content
 * leaves the body as it was.
 */
export function ruleSectionBody(ruleName: string, content: unknown, oldBody: string): string {
  const isGraphLine = (line: string) => line.trim().startsWith("%%jdm-graph");
  const isActionLine = (line: string) => line.trim().startsWith("%%action");
  const base = (oldBody ?? "").trim() ? oldBody : PLACEHOLDER_FLOWCHART;

  const table = actionTableOf(content);
  if (table) {
    const withoutGraph = base.split("\n").filter((line) => !isGraphLine(line)).join("\n");
    return replaceRuleActions(withoutGraph, serializeRuleActions(ruleName, table));
  }

  const graph = asGraph(content, ruleName);
  if (!graph) return oldBody;
  const kept = base.split("\n").filter((line) => !isGraphLine(line) && !isActionLine(line));
  while (kept.length && !(kept[kept.length - 1] ?? "").trim()) kept.pop();
  return [...kept, `  %%jdm-graph ${JSON.stringify(graph)}`].join("\n");
}
