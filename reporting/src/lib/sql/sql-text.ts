/**
 * Reading SQL as text without mistaking data for code.
 *
 * The checks in this directory look for words and punctuation: a write keyword, a comment, a
 * semicolon. Applied to the raw statement they also find them inside text values, so a report
 * holding `'Grant'` was refused as a GRANT. `maskLiterals` blanks what sits inside quotes, and the
 * checks read the result.
 *
 * Nothing here decides who may read a table. That is `extractTablesStrict` and the access check.
 */

/**
 * The statement with the contents of every quoted value and quoted name replaced by spaces. Same
 * length as the input, so a position in one is a position in the other.
 *
 * It fails closed. Where databases disagree about where a quote ends, a hostile statement could
 * hide code in what this function takes for data, so the statement is returned as it came and the
 * caller's checks see all of it. That is: an unterminated quote, a backslash before a quote, a
 * dollar-quoted string, a `#`, and a comment opened inside a comment.
 *
 * Comments are kept, but a quote inside one opens nothing: `/* ' *\/` used to hide the code after it.
 */
export function maskLiterals(sql: string): string {
  return maskCertain(sql) ?? sql;
}

/** The masked statement, or null where a quote's end is not certain. */
function maskCertain(sql: string): string | null {
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];

    if (ch === "'" || ch === '"') {
      const end = closingQuote(sql, i);
      if (end === -1) return null;
      out += ch + " ".repeat(end - i - 1) + ch;
      i = end + 1;
      continue;
    }

    if (sql.startsWith("--", i)) {
      const newline = sql.indexOf("\n", i);
      const end = newline === -1 ? sql.length : newline;
      out += sql.slice(i, end);
      i = end;
      continue;
    }

    if (sql.startsWith("/*", i)) {
      const close = sql.indexOf("*/", i + 2);
      if (close === -1) return null;
      if (sql.slice(i + 2, close).includes("/*")) return null;
      out += sql.slice(i, close + 2);
      i = close + 2;
      continue;
    }

    if (ch === "#" || (ch === "$" && /^\$(?:[A-Za-z_]\w*)?\$/.test(sql.slice(i, i + 65)))) {
      return null;
    }

    out += ch;
    i += 1;
  }
  return out;
}

/** Where the quote opened at `start` closes, or -1 when that is not certain. */
function closingQuote(sql: string, start: number): number {
  const quote = sql[start];
  for (let i = start + 1; i < sql.length; i++) {
    if (sql[i] !== quote) continue;
    // An escape in MySQL and in E'' strings, an ordinary character elsewhere.
    if (sql[i - 1] === "\\") return -1;
    // Doubling is how both quote styles escape themselves.
    if (sql[i + 1] === quote) i += 1;
    else return i;
  }
  return -1;
}

/**
 * The statement with its bare column labels quoted: `AS case,` becomes `AS "case",`.
 *
 * PostgreSQL accepts any word as a label after AS, reserved or not; `node-sql-parser` refuses the
 * reserved ones. This is for reading a statement, never for running it. A
 * label names no table, so quoting one cannot hide a table from an access check.
 */
export function quoteReservedLabels(sql: string): string {
  const masked = maskCertain(sql);
  if (masked === null) return sql;
  const label = /\bAS\s+([A-Za-z_]\w*)(?=\s*,|\s+FROM\b)/gi;
  let out = "";
  let copied = 0;
  for (const match of masked.matchAll(label)) {
    const end = match.index + match[0].length;
    const start = end - match[1].length;
    out += `${sql.slice(copied, start)}"${sql.slice(start, end)}"`;
    copied = end;
  }
  return out + sql.slice(copied);
}

/**
 * Run `parse` on a statement, and once more with its labels quoted if it could not be read. A
 * statement neither form parses throws the first error, whose position fits the text as written.
 */
export function parseWithLabels<T>(sql: string, parse: (sql: string) => T): T {
  try {
    return parse(sql);
  } catch (error) {
    const quoted = quoteReservedLabels(sql);
    if (quoted === sql) throw error;
    try {
      return parse(quoted);
    } catch {
      throw error;
    }
  }
}
