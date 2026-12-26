/**
 * The names a `%%report` gives the columns it returns (EML308).
 *
 * A report is a view of its own, so none of its result columns may carry the
 * name of a column of an entity it reads: `status AS claim_status`, never a
 * bare `status`. This reads the outermost SELECT list of one statement (the
 * first branch of a UNION names the columns) without a database.
 */

export interface ReportOutput {
  /** The name the result column gets, `*` for a star, or "" when SQL names it itself. */
  name: string;
  /** Offsets of the select item in the statement. */
  start: number;
  end: number;
  /** Offset of the written alias, when the item has one. */
  aliasStart?: number;
}

export interface SqlToken {
  text: string;
  start: number;
  end: number;
  depth: number;
}

/** Columns every generated table has, whether or not the model declares them. */
export const MANAGED_REPORT_COLUMNS = [
  "id",
  "created_at",
  "updated_at",
  "version",
  "doc_status",
] as const;

const TOKEN =
  /\s+|'(?:[^']|'')*'|"(?:[^"]|"")*"|[A-Za-z_][A-Za-z0-9_$]*|\d+(?:\.\d+)?|::|<>|!=|<=|>=|\|\||./gs;
const IDENTIFIER = /^(?:[A-Za-z_][A-Za-z0-9_$]*|"(?:[^"]|"")*")$/;
const NOT_AN_ALIAS = new Set(["end", "null", "true", "false", "unknown"]);
const LIST_ENDS = new Set([
  "from",
  "where",
  "group",
  "order",
  "having",
  "limit",
  "offset",
  "union",
  "intersect",
  "except",
  "window",
  ";",
]);

/** The statement's tokens, without white space, each with its parenthesis depth. */
export function sqlTokens(sql: string): SqlToken[] {
  const tokens: SqlToken[] = [];
  let depth = 0;
  for (const match of sql.matchAll(TOKEN)) {
    const text = match[0];
    if (/^\s+$/.test(text)) continue;
    if (text === ")") depth--;
    tokens.push({ text, start: match.index, end: match.index + text.length, depth });
    if (text === "(") depth++;
  }
  return tokens;
}

const bare = (identifier: string): string => identifier.replace(/^"|"$/g, "").toLowerCase();

function output(item: SqlToken[]): ReportOutput {
  const first = item[0] as SqlToken;
  const last = item[item.length - 1] as SqlToken;
  const span = { start: first.start, end: last.end };
  const before = item[item.length - 2];
  if (before && before.text.toLowerCase() === "as" && IDENTIFIER.test(last.text)) {
    return { ...span, name: bare(last.text), aliasStart: last.start };
  }
  if (last.text === "*" && (item.length === 1 || before?.text === ".")) {
    return { ...span, name: "*" };
  }
  // `q.status`, and `status::text`, which keeps the column's name.
  let cast = item.length - 1;
  while (cast >= 0 && !(item[cast]?.text === "::" && item[cast]?.depth === first.depth)) cast--;
  const column = cast > 0 ? item.slice(0, cast) : item;
  if (
    column.every((token, i) => (i % 2 === 0 ? IDENTIFIER.test(token.text) : token.text === "."))
  ) {
    return { ...span, name: bare((column[column.length - 1] as SqlToken).text) };
  }
  // An alias written without AS follows a closing bracket, a name or a literal.
  if (
    cast < 0 &&
    before &&
    IDENTIFIER.test(last.text) &&
    !NOT_AN_ALIAS.has(last.text.toLowerCase()) &&
    (before.text === ")" || before.text.toLowerCase() === "end" || /^['\d]/.test(before.text))
  ) {
    return { ...span, name: bare(last.text), aliasStart: last.start };
  }
  return { ...span, name: "" };
}

/** The result columns of the statement's outermost SELECT. */
export function reportOutputs(sql: string): ReportOutput[] {
  const tokens = sqlTokens(sql);
  let i = tokens.findIndex((token) => token.depth === 0 && token.text.toLowerCase() === "select");
  if (i < 0) return [];
  i++;
  const word = (at: number) => tokens[at]?.text.toLowerCase();
  if (word(i) === "distinct") {
    i++;
    if (word(i) === "on") {
      i += 2;
      while (i < tokens.length && (tokens[i] as SqlToken).depth > 0) i++;
      i++;
    }
  } else if (word(i) === "all") i++;

  const outputs: ReportOutput[] = [];
  let item: SqlToken[] = [];
  const close = () => {
    if (item.length > 0) outputs.push(output(item));
    item = [];
  };
  for (; i < tokens.length; i++) {
    const token = tokens[i] as SqlToken;
    if (token.depth === 0) {
      if (token.text === ",") {
        close();
        continue;
      }
      // `IS DISTINCT FROM` is a comparison, not the start of the FROM clause.
      const comparison = word(i) === "from" && word(i - 1) === "distinct";
      if (LIST_ENDS.has(token.text.toLowerCase()) && !comparison) break;
    }
    item.push(token);
  }
  close();
  return outputs;
}
