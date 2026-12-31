/**
 * What a rule drawn as a decision graph (`%%jdm-graph`) does, and when, written as the
 * conditions a `%%action … when:` is.
 *
 * The generated tests have to know which records a rule refuses before they can make one it
 * accepts, and which record starts a process. A list of actions says so in words; a graph says
 * it in its switches, tables and expressions, so each way through it is read as one condition.
 *
 * What cannot be said that way (a function's code, a cell with a call in it) is left out and
 * `complete` is false: a test never claims a verdict it only guessed.
 */

export interface GraphOutcome {
  /** "prevent", "transform" or "trigger-workflow". */
  action: string;
  when: string;
  workflow: string;
  /** The columns a `transform` writes. */
  columns: string[];
}

export interface GraphReading {
  outcomes: GraphOutcome[];
  /** Everything the graph can answer has been read. */
  complete: boolean;
}

interface GraphNode {
  id: string;
  type: string;
  content?: unknown;
}

interface Column {
  id: string;
  field?: string;
}

interface Content {
  hitPolicy?: string;
  passThrough?: boolean;
  statements?: Array<{ id: string; condition?: string; isDefault?: boolean }>;
  expressions?: Array<{ key: string; value: string }>;
  inputs?: Column[];
  outputs?: Column[];
  rules?: Array<Record<string, unknown>>;
}

/** One way a node can answer: when it does, and the value of each key it writes. */
interface Answer {
  when: string[];
  values: Map<string, string>;
}

const ACTS = new Set(["prevent", "transform", "trigger-workflow"]);
const QUOTED = /"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g;
const LITERAL = /^(?:"[^"]*"|'[^']*'|-?\d+(?:\.\d+)?|true|false|null)$/;

/** Split where `separator` stands outside quotes, brackets and parentheses. */
function split(source: string, separator: RegExp): string[] {
  const hidden = source.replace(QUOTED, (text) => "_".repeat(text.length));
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let at = 0; at < hidden.length; at++) {
    const char = hidden[at] as string;
    if ("([{".includes(char)) depth++;
    else if (")]}".includes(char)) depth--;
    if (depth !== 0) continue;
    const match = new RegExp(separator.source, "y");
    match.lastIndex = at;
    const found = match.exec(hidden)?.[0];
    if (!found) continue;
    parts.push(source.slice(from, at).trim());
    from = at + found.length;
    at = from - 1;
  }
  return [...parts, source.slice(from).trim()];
}

/** Is this written only of what a condition of the tests may hold? */
function isPlain(source: string): boolean {
  const rest = source.replace(QUOTED, " 0 ");
  return !/[?:[\]{},]|\b(?!(?:and|or|not)\b)[A-Za-z_]\w*\s*\(/.test(rest);
}

/** Each value `condition ? a : b` can come to, and when. A chain of them is read to its end. */
function branches(source: string): Array<{ when: string[]; value: string }> {
  const [condition, ...rest] = split(source, /\?/);
  if (rest.length === 0) return [{ when: [], value: unwrap(source) }];
  const tail = source.slice(source.indexOf("?", (condition ?? "").length) + 1);
  const parts = split(tail, /:/);
  // The colon that belongs to this question is the first one no inner question has taken.
  let open = 0;
  let at = 0;
  for (; at < parts.length - 1; at++) {
    open += split(parts[at] as string, /\?/).length - 1;
    if (open === 0) break;
    open--;
  }
  const yes = parts.slice(0, at + 1).join(" : ");
  const no = parts.slice(at + 1).join(" : ");
  const when = unwrap(condition ?? "");
  return [
    ...branches(yes).map((each) => ({ ...each, when: [when, ...each.when] })),
    ...branches(no).map((each) => ({ ...each, when: [`not (${when})`, ...each.when] })),
  ];
}

/** Without the parentheses around the whole of it: `(a) or (b)` keeps its own. */
function unwrap(source: string): string {
  const text = source.trim();
  if (!text.startsWith("(") || !text.endsWith(")")) return text;
  const inner = text.slice(1, -1);
  let depth = 0;
  for (const char of inner.replace(QUOTED, "")) {
    if (char === "(") depth++;
    if (char === ")" && --depth < 0) return text;
  }
  return unwrap(inner);
}

/** A table's cell, over the column it is about: "" for any value, null for one that cannot be said. */
function cellCondition(field: string, cell: unknown): string | null {
  const text = String(cell ?? "").trim();
  if (text === "" || text === "-") return "";
  const either = split(text, /,|\s+or\s+/);
  const read = either.map((choice) => {
    const all = split(choice, /\s+and\s+/).map((part) => {
      const compared = /^(==|!=|<=|>=|<|>)\s*(.+)$/s.exec(part);
      if (compared && LITERAL.test((compared[2] as string).trim())) {
        return `${field} ${compared[1]} ${compared[2]}`;
      }
      return LITERAL.test(part) ? `${field} == ${part}` : null;
    });
    return all.includes(null) ? null : all.join(" and ");
  });
  return read.includes(null) ? null : `(${read.join(" or ")})`;
}

/** The ways an expression node can answer, or null when one of its keys cannot be read. */
function expressionAnswers(content: Content): Answer[] {
  let answers: Answer[] = [{ when: [], values: new Map() }];
  for (const { key, value } of content.expressions ?? []) {
    // A sentence built for a person is of no interest; what is done, and to what, is.
    const read = branches(String(value ?? ""));
    answers = answers.flatMap((answer) =>
      read
        // The same question asked for two keys has one answer.
        .filter(({ when }) => !when.some((each) => answer.when.includes(opposite(each))))
        .map(({ when, value: chosen }) => ({
          when: [...new Set([...answer.when, ...when])],
          values: new Map([...answer.values, [key, chosen]]),
        }))
    );
  }
  return answers;
}

const opposite = (when: string) => /^not \((.*)\)$/s.exec(when)?.[1] ?? `not (${when})`;

/** The rows of a table, each with the rows above it that must not have matched; null where unreadable. */
function tableAnswers(content: Content): Array<Answer | null> {
  const above: string[] = [];
  let blind = false;
  return (content.rules ?? []).map((row) => {
    const cells = (content.inputs ?? []).map((input) =>
      cellCondition(String(input.field ?? "").trim(), row[input.id])
    );
    const when = cells.includes(null) ? null : cells.filter(Boolean).join(" and ");
    const before = content.hitPolicy === "collect" ? [] : above.map((each) => `not (${each})`);
    const unread = when === null || (blind && content.hitPolicy !== "collect");
    if (when === null) blind = true;
    else above.push(when || "true");
    if (unread) return null;
    return {
      when: [...before, when].filter(Boolean),
      values: new Map(
        (content.outputs ?? []).map((output) => [
          String(output.field ?? ""),
          String(row[output.id] ?? "").trim(),
        ])
      ),
    };
  });
}

const text = (cell: string | undefined): string =>
  /^(["'])(.*)\1$/s.exec((cell ?? "").trim())?.[2] ?? (cell ?? "").trim();

export function readGraph(jdmContent: string): GraphReading {
  const graph = JSON.parse(jdmContent) as {
    nodes?: GraphNode[];
    edges?: Array<{ sourceId: string; targetId: string; sourceHandle?: string }>;
  };
  const nodes = new Map((graph.nodes ?? []).map((node) => [node.id, node]));
  const outcomes: GraphOutcome[] = [];
  let complete = true;

  const arrive = (when: string[], values: Map<string, string>) => {
    // An expression keeps EML's own word for a refusal, and the engine reads it as one.
    const said = text(values.get("action"));
    const action = said === "validation-error" ? "prevent" : said;
    if (!values.has("action") || !(ACTS.has(action) || /^[\w-]*$/.test(action))) {
      if (values.has("action")) complete = false;
      return;
    }
    if (!ACTS.has(action)) return;
    if (!when.every(isPlain)) {
      complete = false;
      return;
    }
    const data = values.get("transformData") ?? "";
    outcomes.push({
      action,
      when: when.map((each) => `(${unwrap(each)})`).join(" and ") || "true",
      workflow: text(values.get("workflowName")),
      columns:
        action === "transform"
          ? [
              ...new Set([
                text(values.get("field")),
                ...[...data.matchAll(/["']?([A-Za-z_]\w*)["']?\s*:/g)].map(
                  (found) => found[1] ?? ""
                ),
              ]),
            ].filter(Boolean)
          : [],
    });
  };

  const walk = (id: string, when: string[], values: Map<string, string>, seen: string[]) => {
    const node = nodes.get(id);
    if (!node || seen.includes(id)) return;
    const next = (more: string[], written: Map<string, string>, handle?: string) => {
      for (const edge of graph.edges ?? []) {
        if (edge.sourceId !== id || (handle && edge.sourceHandle !== handle)) continue;
        walk(edge.targetId, [...when, ...more], written, [...seen, id]);
      }
    };
    const content = (typeof node.content === "object" ? node.content : null) as Content | null;
    if (node.type === "outputNode") return arrive(when, values);
    if (node.type === "inputNode") return next([], values);
    if (node.type === "switchNode") {
      const above: string[] = [];
      for (const statement of content?.statements ?? []) {
        const condition = (statement.condition ?? "").trim();
        if (values.size > 0 && condition) complete = false;
        else {
          const before =
            content?.hitPolicy === "collect" ? [] : above.map((each) => `not (${each})`);
          next([...before, ...(condition ? [condition] : [])], values, statement.id);
        }
        if (condition) above.push(condition);
      }
      return;
    }
    const isTable = node.type === "decisionTableNode";
    // A node that reads what another worked out is not about the record any more.
    if ((!isTable && node.type !== "expressionNode") || !content || values.size > 0) {
      complete = false;
      return;
    }
    for (const answer of isTable ? tableAnswers(content) : expressionAnswers(content)) {
      if (answer) next(answer.when, answer.values);
      else complete = false;
    }
  };

  for (const node of nodes.values())
    if (node.type === "inputNode") walk(node.id, [], new Map(), []);
  return { outcomes, complete };
}
