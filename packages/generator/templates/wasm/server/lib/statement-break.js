/**
 * Is there a second statement in a report's SQL?
 *
 * The JavaScript twin of packages/generator/src/reports/statement-break.ts, which says why it
 * reads comments as well as quotes. `reports/__tests__/statement-break.test.ts` runs the same cases
 * through both. Change the TypeScript first, then this.
 */
export function hasStatementBreak(sql) {
  const body = sql.replace(/;\s*$/, "");
  return (maskCertain(body) ?? body).includes(";");
}

/**
 * The statement with quoted text blanked, or null where a quote's end is not certain: an
 * unterminated quote, a backslash before one, a dollar-quoted string, a `#`, a nested comment.
 */
function maskCertain(sql) {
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
function closingQuote(sql, start) {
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
