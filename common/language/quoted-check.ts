/**
 * A column check saved as a piece of text inside a `%%jdm-graph`.
 *
 * A decision-table cell such as `account_type == null` is a check. Wrapped in
 * quotes (`'account_type == null'`) it is a text the column never equals, so
 * the row never fires and nothing says so. An earlier rule editor saved a
 * generated validation rule that way. One reading, for the checker (EML288) and
 * the fixer.
 */

const PREFIX = /^(\s*%%jdm-graph\s+)(\{.*\})\s*$/;

export interface QuotedCheck {
  /** The table node's name. */
  table: string;
  /** The column the cell sits under. */
  field: string;
  /** The check, without its quotes. */
  check: string;
}

interface TableNode {
  type?: string;
  name?: string;
  content?: {
    inputs?: Array<{ id?: string; field?: string }>;
    rules?: Array<Record<string, unknown>>;
  };
}

/** The check a cell holds as text, or null when the cell is what it should be. */
function unquoted(cell: unknown, field: string): string | null {
  if (typeof cell !== "string") return null;
  const inner = /^'([\s\S]*)'$/.exec(cell.trim())?.[1]?.replace(/\\'/g, "'");
  if (!inner) return null;
  const named = /^([A-Za-z_]\w*)\s*(?:==|!=|>=|<=|>|<)\s*\S/.exec(inner)?.[1];
  return named === field ? inner : null;
}

/** The line with every such cell given back as a check, and what was found. */
export function repairQuotedChecks(line: string): { line: string; found: QuotedCheck[] } {
  const found: QuotedCheck[] = [];
  const match = PREFIX.exec(line);
  if (!match) return { line, found };
  let graph: { nodes?: TableNode[] };
  try {
    graph = JSON.parse(match[2]!);
  } catch {
    return { line, found };
  }
  for (const node of Array.isArray(graph?.nodes) ? graph.nodes : []) {
    if (node?.type !== "decisionTableNode") continue;
    for (const input of node.content?.inputs ?? []) {
      if (!input.id || !input.field) continue;
      for (const row of node.content?.rules ?? []) {
        const check = unquoted(row[input.id], input.field);
        if (check === null) continue;
        row[input.id] = check;
        found.push({ table: node.name ?? "Decision table", field: input.field, check });
      }
    }
  }
  return found.length ? { line: match[1]! + JSON.stringify(graph), found } : { line, found };
}
