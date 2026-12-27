/**
 * What an enhancement kept of the model it started from.
 *
 * A person who hands over an existing `.mmd` and asks for a change is owed their
 * own model back with the change in it. Every other check reads one document, so
 * none of them can see a loss: a model with half its reports deleted is still a
 * valid model. This reads two, the file as it was uploaded (the base) and the file
 * about to be handed back, and says what the second no longer has, says
 * differently, or newly restricts.
 *
 * Each document becomes a flat list of *facts*: a column with its type, one value
 * of an enum, one role on one operation, one clause of one report. Order,
 * indentation and plain comments are not facts, and a list is compared by member,
 * so adding a value to an enum is an addition and not a change of the enum.
 * A `%%` keyword this file has never heard of is compared as a whole line, so a
 * directive added to the language later is covered before anybody teaches it here.
 *
 *   EML700  the base and this model have nothing in common: probably the wrong file
 *   EML701  something the base has is missing
 *   EML702  something the base has now says something else
 *   EML703  an addition restricts what the base left open
 *   EML704  a change that repairs a fault the checker reported on the base (info)
 *
 * These are kept apart from the document's own diagnostics: `check` counts the
 * faults of one document, and a removal the user asked for is not a fault of it.
 *
 * Pure (no `node:` imports), and the checker and fixer are handed in rather than
 * imported, so either of them can use this without a cycle.
 */

import type { Issue } from "./checker";
import { parseEnumValues } from "./dictionary-directives";
import { formatRows, parseRows, parseSectionDirectives } from "./sections";
import { normalizeEvent } from "./state-field";

// ---------------------------------------------------------------------------
// Facts
// ---------------------------------------------------------------------------

interface Fact {
  /** The further lines of a help text written a paragraph to a line. */
  more?: number[];
  id: string;
  kind: string;
  /** What a person calls it, and what `--restore` is given: `column Customer.fax`. */
  label: string;
  value: string;
  /** 1-based. */
  line: number;
  /** Last line of the block, for an entity. */
  endLine?: number;
  /** The fact this one is part of. A lost parent is reported once, not per child. */
  parent?: string;
  /** Two facts that differ in `id` and share this are one thing, changed. */
  loose?: string;
  /** The rule, workflow or diagram whose section this line belongs to. */
  owner?: string;
  /** The clause of the parent's line that holds it. */
  clause?: string;
  /** The member of that clause's list. */
  member?: string;
  /** `Entity` or `Entity.column`, matched against a diagnostic's message. */
  subject?: string;
}

interface Clause {
  key: string;
  raw: string;
  start: number;
  end: number;
}

interface Document {
  lines: string[];
  facts: Map<string, Fact>;
  /** Owner id → the entity its section is about. */
  entityOf: Map<string, string>;
  counts: Record<string, number>;
}

const squash = (text: string): string => text.replace(/\s+/g, " ").trim();

const REPORT_KEYS = new Set(["title", "entity", "chart", "x", "y", "mobile", "help", "sql"]);
const DASHBOARD_KEYS = new Set(["title", "role", "reports", "mobile", "help"]);
const SEMI_KEYS = new Set([
  "name",
  "code",
  "description",
  "icon",
  "color",
  "seq",
  "default",
  "entities",
  "entity",
  "help",
  "rows",
  "collapsed",
]);

/** The `key: value` clauses of a line, with where each value sits in it. */
function clausesOf(text: string, keyword: string): Clause[] {
  const semi = keyword === "category" || keyword === "section";
  const known =
    keyword === "report" ? REPORT_KEYS : keyword === "dashboard" ? DASHBOARD_KEYS : undefined;
  const from = (text.match(/^\s*%%+\s*[a-z-]+/)?.[0] ?? "").length;
  const pattern = semi ? /(?:;|\s(?=[A-Za-z]+\s*:))\s*([A-Za-z]+)\s*:/g : /\s([A-Za-z_]\w*):(?!:)/g;
  pattern.lastIndex = from;
  const marks: Array<{ key: string; at: number; value: number }> = [];
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    const key = m[1] as string;
    if (semi && (!SEMI_KEYS.has(key.toLowerCase()) || (marks.length > 0 && m[0][0] !== ";"))) {
      continue;
    }
    if (known && (!known.has(key) || marks.some((mark) => mark.key === key))) continue;
    marks.push({ key: semi ? key.toLowerCase() : key, at: m.index, value: m.index + m[0].length });
    // SQL runs to the end of the line, colons and all.
    if (key === "sql") break;
  }
  return marks.map((mark, i) => {
    const end = marks[i + 1]?.at ?? text.length;
    return { key: mark.key, raw: text.slice(mark.value, end).trim(), start: mark.value, end };
  });
}

/** The comma list of a clause, trimmed. */
const listOf = (raw: string): string[] =>
  raw
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

const OPENER = /^(erDiagram|flowchart|graph|stateDiagram-v2|stateDiagram)\b/;
const NODE =
  "([A-Za-z_]\\w*)(\\(\\[[^\\]]*\\]\\)|\\(\\([^)]*\\)\\)|\\{[^}]*\\}|\\[[^\\]]*\\]|\\([^)]*\\))?";
const EDGE = new RegExp(`^${NODE}\\s*(?:-->|---|-\\.->|==>)\\s*(?:\\|([^|]*)\\|)?\\s*${NODE}\\s*$`);
const LONE_NODE = new RegExp(`^${NODE}$`);
const TRANSITION = /^(\[\*\]|\w+)\s*-->\s*(\[\*\]|\w+)\s*(?::\s*(.+))?$/;
const RELATIONSHIP =
  /^([A-Za-z_]\w*)\s+([|}][|o](?:--|\.\.)[|o][|{])\s+([A-Za-z_]\w*)\s*(?::\s*(.+))?$/;
const CRUD = new Set(["create", "read", "update", "delete", "*", "all", "any"]);

/** A `%%` line that is a directive. `%% entity …` with a space is one only in full form. */
function directiveOf(text: string): { keyword: string; body: string } | undefined {
  const tight = text.match(/^%%+([a-z][a-z-]*)\b\s*(.*)$/);
  if (tight) return { keyword: tight[1] as string, body: (tight[2] ?? "").trim() };
  const loose = text.match(
    /^%%+\s+(meta\s+[A-Za-z_]\w*\s*:.+|entity\s+\w+\s+[A-Za-z_]\w*\s*:.+|field\s+\w+\.\w+\s+[A-Za-z_]\w*\s*:.+|index\s+\w+\s*\([^)]*\)(?:\s+unique)?)$/i
  );
  if (!loose) return undefined;
  const [, whole = ""] = loose;
  const at = whole.search(/\s/);
  return { keyword: whole.slice(0, at).toLowerCase(), body: whole.slice(at).trim() };
}

/** Column modifiers in one spelling and one order, so `UNIQUE` and `UK` are the same column. */
function modifiersOf(tokens: string[]): string {
  const canonical = tokens.map((token) => {
    const upper = token.toUpperCase().replace(/,$/, "");
    if (upper === "UNIQUE") return "UK";
    return upper === "NULL" ? "OPTIONAL" : upper;
  });
  return [...new Set(canonical)].filter(Boolean).sort().join(" ");
}

/** A rule graph without the canvas positions, which decide nothing. */
function graphValue(body: string): string {
  try {
    return JSON.stringify(JSON.parse(body), (key, value) =>
      key === "position" ? undefined : value
    );
  } catch {
    return squash(body);
  }
}

function readDocument(source: string): Document {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const facts = new Map<string, Fact>();
  const entityOf = new Map<string, string>();

  /** First wins, or last where the language reads the last (`%%field`, `%%entity` …). */
  const add = (fact: Fact, duplicate: "first" | "last" | "number" = "number"): Fact => {
    if (facts.has(fact.id)) {
      if (duplicate === "first") return facts.get(fact.id) as Fact;
      if (duplicate === "number") {
        let n = 2;
        while (facts.has(`${fact.id} #${n}`)) n++;
        fact.id = `${fact.id} #${n}`;
        fact.label = `${fact.label} #${n}`;
      }
    }
    facts.set(fact.id, fact);
    return fact;
  };

  /** One fact for the line's subject and one for each clause and list member on it. */
  const addClauses = (
    item: Fact,
    text: string,
    keyword: string,
    lists: string[] = [],
    skip: string[] = []
  ): void => {
    const seen = new Map<string, number>();
    for (const clause of clausesOf(text, keyword)) {
      if (skip.includes(clause.key)) continue;
      const n = (seen.get(clause.key) ?? 0) + 1;
      seen.set(clause.key, n);
      const base = { line: item.line, parent: item.id, owner: item.owner, clause: clause.key };
      if (lists.includes(clause.key)) {
        for (const member of listOf(clause.raw)) {
          add(
            {
              ...base,
              id: `${item.id} / ${clause.key} / ${member}`,
              kind: `${item.kind} ${clause.key}`,
              label: `${item.label} ${clause.key} ${member}`,
              value: "",
              member,
              subject: member,
            },
            "first"
          );
        }
        continue;
      }
      const suffix = n > 1 ? ` #${n}` : "";
      add({
        ...base,
        id: `${item.id} / ${clause.key}${suffix}`,
        kind: `${item.kind} ${clause.key}`,
        label: `${item.label} ${clause.key}${suffix}`,
        value: squash(clause.raw),
        subject: item.subject,
      });
    }
  };

  let section: "erd" | "flow" | "state" | undefined;
  let owner: string | undefined;
  /** A `%%rule` or `%%workflow` line is waiting for the diagram it names. */
  let fresh = false;
  let metaName: { value: string; line: number } | undefined;
  let metaKind: { value: string; line: number } | undefined;
  let entity: Fact | undefined;
  let named = false;
  let unnamed = 0;

  lines.forEach((raw, index) => {
    const text = raw.trim();
    const line = index + 1;
    if (!text) return;

    if (text.startsWith("%%")) {
      const directive = directiveOf(text);
      if (!directive) return;
      const { keyword, body } = directive;

      if (keyword === "meta") {
        const m = body.match(/^([A-Za-z_]\w*)\s*:\s*(.+)$/);
        const key = m?.[1];
        const value = squash(m?.[2] ?? "");
        if (key === "name") {
          metaName = { value, line };
          fresh = false;
          if (!named) {
            named = true;
            add({ id: "meta name", kind: "meta", label: "meta name", value, line });
          }
        } else if (key === "kind") metaKind = { value, line };
        // A version is expected to move with an enhancement.
        else if (key && key !== "version") {
          add({ id: `meta ${key}`, kind: "meta", label: `meta ${key}`, value, line }, "last");
        }
        return;
      }

      if (keyword === "rule" || keyword === "workflow") {
        const automation = body.match(/^name:\s*(.+)$/);
        const m = body.match(/^([\w-]+)\s*(?:on\s+(\w+))?/);
        const name = squash(automation?.[1] ?? m?.[1] ?? body);
        const item = add({
          id: `${keyword} ${name}`,
          kind: keyword,
          label: `${keyword} ${name}`,
          value: m?.[2] && !automation ? `on ${m[2]}` : "",
          line,
        });
        item.owner = item.id;
        owner = item.id;
        fresh = true;
        if (!automation) addClauses(item, raw, keyword);
        const about = m?.[2] ?? body.match(/\bentity:\s*(\w+)/)?.[1];
        if (about) entityOf.set(item.id, about);
        return;
      }

      readDirective(keyword, body, raw, line);
      return;
    }

    const opener = text.match(OPENER)?.[1];
    if (opener) {
      entity = undefined;
      section = opener === "erDiagram" ? "erd" : opener.startsWith("state") ? "state" : "flow";
      if (section === "erd") {
        owner = "erDiagram";
        if (!facts.has("diagram erDiagram")) {
          add({ id: "diagram erDiagram", kind: "diagram", label: "erDiagram", value: "", line });
        }
      } else {
        if (!fresh) owner = `diagram ${metaName?.value ?? `without a name ${++unnamed}`}`;
        const parent = fresh ? owner : undefined;
        const common = { kind: "diagram", owner, parent };
        add({
          ...common,
          id: `diagram of ${owner}`,
          label: `diagram of ${owner}`,
          value: section,
          line,
        });
        if (metaName && metaName.value !== facts.get("meta name")?.value) {
          add({
            ...common,
            id: `diagram name of ${owner}`,
            label: `section name of ${owner}`,
            value: metaName.value,
            line: metaName.line,
          });
        }
      }
      if (metaKind) {
        add(
          {
            id: `diagram kind of ${owner}`,
            kind: "diagram",
            label: `section kind of ${owner}`,
            value: metaKind.value,
            line: metaKind.line,
            parent: section !== "erd" && fresh ? owner : undefined,
          },
          "first"
        );
      }
      fresh = false;
      metaName = undefined;
      metaKind = undefined;
      return;
    }

    if (section === "erd") readErd(text, line);
    else if (section === "state") readState(text, line);
    else if (section === "flow") readFlow(text, line);
  });

  // `%%section` has one reading in the language; this uses it.
  for (const directive of parseSectionDirectives(lines.join("\n"))) {
    const { line, entity: about, name, help, rows, collapsed } = directive;
    if (!about || !name) {
      add(wholeLine(line));
      continue;
    }
    const id = `section ${about}/${name.toLowerCase()}`;
    const label = `section ${about}/${name}`;
    const parent = `entity ${about}`;
    add({ id, kind: "section", label, value: "", line, parent, subject: about }, "first");
    if (help) {
      const fact = { id: `${id} / help`, kind: "section help", label: `${label} help` };
      add({ ...fact, value: squash(help), line, parent: id, clause: "help" }, "first");
    }
    if (collapsed) {
      const fact = {
        id: `${id} / collapsed`,
        kind: "section collapsed",
        label: `${label} collapsed`,
      };
      add({ ...fact, value: "true", line, parent: id, clause: "collapsed" }, "first");
    }
    for (const column of (rows ?? []).flat()) {
      add(
        {
          id: `placement ${about}.${column}`,
          kind: "placement",
          label: `form place of ${about}.${column}`,
          value: name,
          line,
          parent: `column ${about}.${column}`,
          clause: "rows",
          member: column,
          subject: `${about}.${column}`,
        },
        "first"
      );
    }
  }

  function wholeLine(line: number, owned?: string): Fact {
    const text = squash(lines[line - 1] ?? "");
    return {
      id: `line ${owned ? `${owned}: ` : ""}${text}`,
      kind: "line",
      label: `line "${text}"`,
      value: "",
      line,
      parent: owned && owned !== "erDiagram" ? owned : undefined,
      owner: owned,
    };
  }

  function readDirective(keyword: string, body: string, raw: string, line: number): void {
    switch (keyword) {
      case "section":
        return; // read above, by the language's own parser
      case "entity":
      case "field":
      case "tab":
      case "role":
      case "config": {
        const m =
          keyword === "config"
            ? body.match(/^(\w+)()\s*:\s*(.*)$/)
            : body.match(/^([\w.]+)\s+([A-Za-z_]\w*)\s*:\s*(.*)$/);
        if (!m) break;
        const [, subject = "", rawKey = "", value = ""] = m;
        const key = rawKey === "description" ? "help" : rawKey;
        const label = squash(`${keyword} ${subject} ${key}`);
        // A help text is written a paragraph to a line, so its lines are one fact.
        const before = key === "help" ? facts.get(label) : undefined;
        if (before) {
          before.value = `${before.value}\n${squash(value)}`;
          before.more = [...(before.more ?? []), line];
          return;
        }
        add(
          {
            id: label,
            kind: keyword,
            label,
            value: squash(value),
            line,
            subject,
            parent:
              keyword === "field"
                ? `column ${subject}`
                : keyword === "config" || keyword === "role"
                  ? undefined
                  : `entity ${subject}`,
          },
          "last"
        );
        return;
      }
      case "enum": {
        const m = body.match(/^(\w+)\s*:\s*(.+)$/);
        if (!m) break;
        const [, name = "", values = ""] = m;
        const id = `enum ${name}`;
        if (facts.has(id)) return; // the parser reads the first declaration only
        add({ id, kind: "enum", label: id, value: "", line, subject: name });
        for (const { value, label } of parseEnumValues(values)) {
          add(
            {
              id: `enum value ${name}.${value}`,
              kind: "enum value",
              label: `enum value ${name}.${value}`,
              value: label ?? "",
              line,
              parent: id,
              member: label ? `${value}=${label}` : value,
              subject: name,
            },
            "first"
          );
        }
        return;
      }
      case "index": {
        const m = body.match(/^(\w+)\s*\(([^)]*)\)\s*(unique)?/i);
        if (!m) break;
        const [, about = "", columns = "", unique] = m;
        const id = `index ${about}(${listOf(columns).join(", ")})`;
        const value = unique ? "unique" : "";
        add(
          { id, kind: "index", label: id, value, line, parent: `entity ${about}`, subject: about },
          "last"
        );
        return;
      }
      case "rbac": {
        const m = body.match(/^(\S+)\s+on\s+(\w+)\.(\S+)$/);
        if (!m) break;
        const [, expression = "", about = "", operation = ""] = m;
        for (const part of expression.split("|")) {
          const role = part.replace(/^role:/, "").trim();
          if (!role) continue;
          const id = `rbac ${role} on ${about}.${operation}`;
          add(
            {
              id,
              kind: "rbac",
              label: id,
              value: "",
              line,
              parent: `entity ${about}`,
              member: role,
              clause: `${about}.${operation}`,
              subject: about,
            },
            "first"
          );
        }
        return;
      }
      case "category": {
        const name = clausesOf(raw, keyword).find((clause) => clause.key === "name")?.raw;
        if (!name) break;
        const id = `category ${squash(name)}`;
        const item = add({ id, kind: "category", label: id, value: "", line });
        addClauses(item, raw, keyword, ["entities"], ["name"]);
        return;
      }
      case "report":
      case "dashboard": {
        const name = body.match(/^([A-Za-z_][\w-]*)(?=\s|$)/)?.[1];
        if (!name) break;
        const id = `${keyword} ${name}`;
        const item = add({ id, kind: keyword, label: id, value: "", line });
        addClauses(item, raw, keyword, keyword === "dashboard" ? ["reports"] : []);
        return;
      }
      case "action":
      case "step":
      case "loop": {
        const m = body.match(/^([\w-]+)(?:\s+([A-Za-z][\w-]*)(?=\s|$))?/);
        if (!m) break;
        const parent = owner;
        const id = `${keyword} ${owner ?? ""}/${m[1]}`;
        const label = `${keyword} ${(owner ?? "").replace(/^\w+ /, "")}/${m[1]}`;
        // The builder writes a step over several lines, one property on each.
        const property = m[2] ? undefined : body.match(/^[\w-]+\s+([A-Za-z_]\w*):\s*(.*)$/);
        if (keyword === "step" && property) {
          const [, key = "", value = ""] = property;
          const fact = { kind: "step", line, parent, owner };
          add({ ...fact, id: `${id} / ${key}`, label: `${label} ${key}`, value: squash(value) });
          return;
        }
        const item = add({ id, kind: keyword, label, value: m[2] ?? "", line, parent, owner });
        addClauses(item, raw, keyword);
        return;
      }
      case "hook": {
        const m = body.match(/^(\w+)\s+(?:(\w+)\s+)?on\s+(\w+)\s*(\[[^\]]*\])?/);
        if (!m) break;
        const [, type = "", handler, about = "", params = ""] = m;
        const label = squash(`hook ${type} ${handler ?? ""} on ${about}`);
        const own = handler ? undefined : owner; // with no handler it is an automation's trigger
        add({
          id: own ? `${label} in ${own}` : label,
          kind: "hook",
          label,
          value: squash(params),
          line,
          parent: own ?? `entity ${about}`,
          owner: own,
        });
        return;
      }
      case "guard": {
        const id = `guard ${owner ?? ""}: ${squash(body)}`;
        const loose = `guard ${owner ?? ""}: ${body.split(/\s/)[0]}`;
        add({
          id,
          kind: "guard",
          label: `guard ${squash(body)}`,
          value: "",
          line,
          loose,
          parent: owner,
          owner,
        });
        return;
      }
      case "trigger": {
        const m = body.match(/^(.+?)\s*->\s*(\w+)\s+on\s+(\w+)/);
        if (!m) break;
        const label = `trigger ${m[2]} on ${m[3]}`;
        add({ id: label, kind: "trigger", label, value: squash(m[1] ?? ""), line });
        return;
      }
      case "jdm-graph": {
        const label = `rule graph of ${owner ?? "the model"}`;
        add({
          id: label,
          kind: "rule graph",
          label,
          value: graphValue(body),
          line,
          parent: owner,
          owner,
        });
        return;
      }
    }
    // Not a shape this file knows: the line itself is the fact.
    add(wholeLine(line));
  }

  function readErd(text: string, line: number): void {
    if (text === "}") {
      if (entity) entity.endLine = line;
      entity = undefined;
      return;
    }
    const start = text.match(/^([A-Za-z]\w*)\s*\{$/);
    if (start) {
      const id = `entity ${start[1]}`;
      entity = add({ id, kind: "entity block", label: id, value: "", line, subject: start[1] });
      entity.endLine = line;
      return;
    }
    const relation = text.match(RELATIONSHIP);
    if (relation) {
      const [, from = "", operator = "", to = "", label = ""] = relation;
      const loose = `relationship ${from} to ${to}`;
      const words = squash(label.replace(/^"|"$/g, ""));
      add({
        id: `${loose}: ${words}`,
        kind: "relationship",
        label: `${loose}${words ? ` (${words})` : ""}`,
        value: operator.replace("..", "--"),
        line,
        loose,
        parent: `entity ${from}`,
      });
      return;
    }
    if (!entity) {
      add(wholeLine(line, "erDiagram"));
      return;
    }
    const described = text.match(/"([^"]*)"\s*$/);
    const parts = (described ? text.slice(0, described.index) : text).trim().split(/\s+/);
    const [type = "", name = "", ...modifiers] = parts;
    if (!/^[A-Za-z]\w*$/.test(name)) {
      add(wholeLine(line, "erDiagram"));
      return;
    }
    const subject = `${entity.subject}.${name}`;
    const column = add({
      id: `column ${subject}`,
      kind: "column",
      label: `column ${subject}`,
      value: squash(`${type.toLowerCase()} ${modifiersOf(modifiers)}`),
      line,
      parent: entity.id,
      subject,
    });
    if (described?.[1]) {
      const label = `description of ${column.label}`;
      add({
        id: label,
        kind: "description",
        label,
        value: squash(described[1]),
        line,
        parent: column.id,
      });
    }
  }

  function readState(text: string, line: number): void {
    const m = text.match(TRANSITION);
    if (!m) {
      add(wholeLine(line, owner));
      return;
    }
    const [, from = "", to = "", event = ""] = m;
    const loose = `transition ${owner}: ${from} --> ${to}`;
    const words = squash(event);
    add({
      id: `${loose} : ${words}`,
      kind: "transition",
      label: `transition ${(owner ?? "").replace(/^\w+ /, "")} ${from} --> ${to}${words ? ` : ${words}` : ""}`,
      value: "",
      line,
      loose,
      parent: owner,
      owner,
    });
  }

  function readFlow(text: string, line: number): void {
    const at = (owner ?? "").replace(/^\w+ /, "");
    const node = (id: string | undefined, shape: string | undefined): void => {
      if (!id || !shape) return;
      const fact = { kind: "node", line, parent: owner, owner, member: id };
      add(
        { ...fact, id: `node ${owner}: ${id}`, label: `node ${at}/${id}`, value: squash(shape) },
        "first"
      );
    };
    const edge = text.match(EDGE);
    if (edge) {
      const [, from, fromShape, words, to, toShape] = edge;
      node(from, fromShape);
      node(to, toShape);
      const loose = `edge ${owner}: ${from} --> ${to}`;
      add({
        id: `${loose} : ${squash(words ?? "")}`,
        kind: "edge",
        label: `arrow ${at} ${from} --> ${to}${words ? ` (${squash(words)})` : ""}`,
        value: "",
        line,
        loose,
        parent: owner,
        owner,
      });
      return;
    }
    const lone = text.match(LONE_NODE);
    if (lone?.[2]) node(lone[1], lone[2]);
    else add(wholeLine(line, owner));
  }

  return { lines, facts, entityOf, counts: countFacts(facts) };
}

/** What the before-and-after table shows, in the order §1.1.2's inventory lists it. */
const COUNTED: ReadonlyArray<[string, (fact: Fact) => boolean]> = [
  ["entities", (f) => f.kind === "entity block"],
  ["columns", (f) => f.kind === "column"],
  ["relationships", (f) => f.kind === "relationship"],
  ["enums", (f) => f.kind === "enum"],
  ["enum values", (f) => f.kind === "enum value"],
  [
    "help texts",
    (f) =>
      f.kind === "section help" || (/^(entity|field|role)$/.test(f.kind) && / help$/.test(f.id)),
  ],
  [
    "other properties",
    (f) => /^(entity|field|role|tab|config)$/.test(f.kind) && !/ help$/.test(f.id),
  ],
  ["sections", (f) => f.kind === "section"],
  ["placed columns", (f) => f.kind === "placement"],
  ["categories", (f) => f.kind === "category"],
  ["indexes", (f) => f.kind === "index"],
  ["rules", (f) => f.kind === "rule"],
  ["actions", (f) => f.kind === "action"],
  ["workflows", (f) => f.kind === "workflow"],
  ["transitions", (f) => f.kind === "transition"],
  ["steps", (f) => f.kind === "step"],
  ["hooks", (f) => f.kind === "hook"],
  ["triggers", (f) => f.kind === "trigger"],
  ["access grants", (f) => f.kind === "rbac"],
  ["reports", (f) => f.kind === "report"],
  ["dashboards", (f) => f.kind === "dashboard"],
];

function countFacts(facts: Map<string, Fact>): Record<string, number> {
  const all = [...facts.values()];
  return Object.fromEntries(COUNTED.map(([name, is]) => [name, all.filter(is).length]));
}

// ---------------------------------------------------------------------------
// The comparison
// ---------------------------------------------------------------------------

export type PreservationCode = "EML700" | "EML701" | "EML702" | "EML703" | "EML704";

export interface PreservationIssue extends Issue {
  code: PreservationCode;
  /** What it is about, and what `restore` is given to put back this item alone. */
  item: string;
  /** The base's line, 1-based, and its text. */
  baseLine?: number;
  baseText?: string;
  /** This model's text for the same item, when it has one. */
  text?: string;
  /** EML704: the diagnostics on the base this change clears. */
  repairs?: string[];
}

export interface PreservationReport {
  /** Nothing is missing, changed or newly restricted. */
  preserved: boolean;
  /** Worst first: what has to be put back or answered for, then the repairs. */
  issues: PreservationIssue[];
  counts: { missing: number; changed: number; restricted: number; repaired: number; added: number };
  /** The inventory of each document, by kind. */
  before: Record<string, number>;
  after: Record<string, number>;
}

/** The checker and fixer, handed in: each of them can use this module without a cycle. */
export interface PreservationTools {
  check: (source: string) => { issues: Issue[] };
  repair: (source: string) => { source: string; fixes: RepairNote[] };
}

/** What this module reads of the fixer's `FixResult`. */
export interface RepairNote {
  code: string;
  applied: boolean;
  changes: Array<{ before?: string }>;
}

interface Finding {
  fact: Fact;
  now?: Fact;
}

/** `%%field` and `%%tab` settings that only ever take something away from a person. */
function restricts(fact: Fact): boolean {
  if (fact.kind === "field") {
    if (/ (readonly|mandatory|display|min|max|length)$/.test(fact.id)) return true;
    return / (updatable|active)$/.test(fact.id) && /^(false|no|n)$/i.test(fact.value);
  }
  if (fact.kind === "tab") {
    if (/ where$/.test(fact.id)) return true;
    if (/ readOnly$/.test(fact.id)) return /^(true|yes|y)$/i.test(fact.value);
    return / insert$/.test(fact.id) && /^(false|no|n)$/i.test(fact.value);
  }
  return false;
}

/** The outermost missing ancestor stands for everything inside it. */
function hasLostParent(fact: Fact, lost: Set<string>, base: Document): boolean {
  let parent = fact.parent;
  const seen = new Set<string>();
  while (parent && !seen.has(parent)) {
    if (lost.has(parent)) return true;
    seen.add(parent);
    parent = base.facts.get(parent)?.parent;
  }
  return false;
}

/**
 * An arrow is kept when a new step was put on it: the path still leaves by the same
 * label and still arrives, and everything on the way is new.
 */
function reroutedThroughNewNodes(fact: Fact, base: Document, next: Document): boolean {
  const m = fact.id.match(/^edge (.*): (\w+) --> (\w+) : (.*)$/);
  if (!m) return false;
  const [, owner, from, to, words] = m;
  const existing = new Set<string>();
  for (const f of base.facts.values()) {
    if (f.kind !== "edge" || f.owner !== owner) continue;
    const ends = f.id.match(/: (\w+) --> (\w+) : /);
    if (ends?.[1]) existing.add(ends[1]);
    if (ends?.[2]) existing.add(ends[2]);
  }
  const edges: Array<{ from: string; to: string; words: string }> = [];
  for (const f of next.facts.values()) {
    if (f.kind !== "edge" || f.owner !== owner) continue;
    const e = f.id.match(/: (\w+) --> (\w+) : (.*)$/);
    if (e) edges.push({ from: e[1] ?? "", to: e[2] ?? "", words: e[3] ?? "" });
  }
  const queue = edges
    .filter((e) => e.from === from && e.words === words && !existing.has(e.to))
    .map((e) => e.to);
  const seen = new Set(queue);
  for (let node = queue.shift(); node !== undefined; node = queue.shift()) {
    for (const e of edges.filter((candidate) => candidate.from === node)) {
      if (e.to === to) return true;
      if (existing.has(e.to) || seen.has(e.to)) continue;
      seen.add(e.to);
      queue.push(e.to);
    }
  }
  return false;
}

interface Difference {
  base: Document;
  next: Document;
  /** Every missing fact, those inside a missing parent included. */
  allMissing: Fact[];
  missing: Fact[];
  changed: Finding[];
  added: Fact[];
}

const isHelp = (fact: Fact): boolean => fact.kind === "section help" || / help$/.test(fact.id);

function difference(baseSource: string, nextSource: string): Difference {
  const base = readDocument(baseSource);
  const next = readDocument(nextSource);
  const changed: Finding[] = [];
  let missing: Fact[] = [];
  for (const fact of base.facts.values()) {
    const now = next.facts.get(fact.id);
    if (!now) missing.push(fact);
    // A sentence added to a help text leaves every word of the base's own in place.
    else if (
      now.value !== fact.value &&
      !(isHelp(fact) && fact.value.split("\n").every((paragraph) => now.value.includes(paragraph)))
    )
      changed.push({ fact, now });
  }
  let added = [...next.facts.values()].filter((fact) => !base.facts.has(fact.id));

  // One thing under a new name of its own (an arrow's event, a guard's value) is a change.
  const paired = new Set<Fact>();
  missing = missing.filter((fact) => {
    if (!fact.loose) return true;
    const now = added.find((candidate) => candidate.loose === fact.loose && !paired.has(candidate));
    if (!now) return true;
    paired.add(now);
    changed.push({ fact, now });
    return false;
  });
  added = added.filter((fact) => !paired.has(fact));
  missing = missing.filter((fact) => !reroutedThroughNewNodes(fact, base, next));

  const lost = new Set(missing.map((fact) => fact.id));
  return {
    base,
    next,
    allMissing: missing,
    missing: missing.filter((fact) => !hasLostParent(fact, lost, base)),
    changed,
    added,
  };
}

/**
 * The roles that could set this entity's status in the base and are not given a move of
 * the flow drawn for it now. Before there was a flow, whoever could edit the record could
 * change its status: the roles its update lines name, else those that may read it, else all.
 */
function shutOut(base: Document, next: Document, entity: string, move: string): string[] {
  const hasFlow = [...base.facts.values()].some(
    (f) => f.kind === "transition" && base.entityOf.get(f.owner ?? "") === entity
  );
  if (hasFlow) return [];
  const roles = (doc: Document, clause?: RegExp): string[] => [
    ...new Set(
      [...doc.facts.values()]
        .filter((f) => f.kind === "rbac" && (!clause || clause.test(f.clause ?? "")))
        .map((f) => f.member ?? "")
    ),
  ];
  const on = (operations: string): string[] =>
    roles(base, new RegExp(`^${entity}\\.(${operations})$`));
  const before = [on("update|edit|write|modify|\\*|all|any"), on("read|view|list"), roles(base)];
  const now = new Set(
    [...next.facts.values()]
      .filter((f) => f.kind === "rbac" && f.clause === move)
      .map((f) => (f.member ?? "").toLowerCase())
  );
  return (before.find((list) => list.length > 0) ?? []).filter(
    (role) => !/^admin(istrator)?$/i.test(role) && !now.has(role.toLowerCase())
  );
}

/** What the additions close that the base left open, one line of explanation each. */
function restrictions({
  base,
  next,
  added,
}: Difference): Array<{ fact: Fact; why: string; hint?: string }> {
  const found: Array<{ fact: Fact; why: string; hint?: string }> = [];
  const baseFacts = [...base.facts.values()];
  const closed = new Set<string>();

  for (const fact of added) {
    if (fact.kind === "rbac" && fact.clause && base.facts.has(`entity ${fact.subject}`)) {
      if (closed.has(fact.clause)) continue;
      const about = fact.subject ?? "";
      const operation = fact.clause.slice(about.length + 1);
      if (operation === "reopen") continue; // with no grant it is the administrator's alone
      const isCrud = CRUD.has(operation);
      const already = baseFacts.some(
        (f) =>
          f.kind === "rbac" &&
          f.subject === about &&
          (f.clause === fact.clause || /\.(\*|all|any)$/.test(f.clause ?? ""))
      );
      const wasDrawn = baseFacts.some((f) => {
        if (f.kind !== "transition" || base.entityOf.get(f.owner ?? "") !== about) return false;
        const m = f.id.match(/: (\S+) --> (\S+) : (.*)$/);
        return (
          normalizeEvent(m?.[3] ?? "") === normalizeEvent(operation) ||
          operation === `${m?.[1]}->${m?.[2]}`
        );
      });
      if (!already && !isCrud && !wasDrawn) {
        const shut = shutOut(base, next, about, fact.clause);
        if (shut.length === 0) continue;
        closed.add(fact.clause);
        found.push({
          fact,
          why: `"${about}" had no state flow, so ${shut.join(", ")} could make this change; the new button leaves ${shut.length === 1 ? "that role" : "those roles"} out`,
          hint: `Add ${shut.join(", ")} to the line, unless the user asked for the restriction.`,
        });
        continue;
      }
      if (already) continue;
      closed.add(fact.clause);
      found.push({
        fact,
        why: `"${fact.clause}" had no %%rbac line, so it was open; now only the roles named may do it`,
      });
    } else if (fact.kind === "transition" && / --> \[\*\] : /.test(fact.id)) {
      const state = fact.id.match(/: (\S+) --> \[\*\] : /)?.[1];
      const existed = baseFacts.some(
        (f) =>
          f.kind === "transition" && f.owner === fact.owner && f.id.includes(` --> ${state} : `)
      );
      if (existed) {
        found.push({
          fact,
          why: `"${state}" is an end state now, so records in it are Final and locked`,
        });
      }
    } else if (
      (fact.kind === "field" && restricts(fact) && base.facts.has(`column ${fact.subject}`)) ||
      (fact.kind === "tab" && restricts(fact) && base.facts.has(`entity ${fact.subject}`))
    ) {
      found.push({
        fact,
        why: `it limits what a person could do with an existing "${fact.subject}"`,
      });
    } else if (fact.kind === "index" && fact.value === "unique") {
      const columns = listOf(fact.id.match(/\((.*)\)$/)?.[1] ?? "");
      if (columns.every((column) => base.facts.has(`column ${fact.subject}.${column}`))) {
        found.push({ fact, why: "records that shared these values are refused now" });
      }
    }
  }
  // A changed index can only be reported once; `unique` added to one is EML702.
  return found.filter(({ fact }) => next.facts.has(fact.id));
}

/** The repairs the fixer makes to the base itself, and the diagnostics it had. */
function baseFaults(baseSource: string, nextSource: string, tools: PreservationTools) {
  let repaired: { facts: Map<string, Fact>; fixes: RepairNote[] } | undefined;
  let baseIssues: Issue[] | undefined;
  let nextIssues: Set<string> | undefined;
  const key = (issue: Issue): string => `${issue.code} ${issue.message}`;
  const auto = () => {
    if (!repaired) {
      const result = tools.repair(baseSource);
      repaired = {
        facts: readDocument(result.source).facts,
        fixes: result.fixes.filter((fix) => fix.applied),
      };
    }
    return repaired;
  };
  const cleared = (): Issue[] => {
    baseIssues ??= tools.check(baseSource).issues;
    nextIssues ??= new Set(tools.check(nextSource).issues.map(key));
    const still = nextIssues;
    return baseIssues.filter((issue) => !still.has(key(issue)));
  };
  const lineOf = (fact: Fact): string => (baseSource.split(/\r?\n/)[fact.line - 1] ?? "").trim();

  /**
   * What drawing an entity's state flow, or binding a workflow to a state, takes along with it:
   * the state leaves the form body (it is in the header), and the action or the trigger that
   * used to start the workflow makes way for the state that starts it now.
   */
  const flowGiven = (fact: Fact): string | undefined => {
    const text = lineOf(fact);
    const [about = "", column = ""] =
      fact.label.match(/^form place of (\w+)\.(status|state|stage)$/)?.slice(1) ?? [];
    const started =
      fact.kind === "action"
        ? text.match(/\btrigger-workflow\b.*\bworkflow:\s*(\w+)/)?.[1]
        : / trigger$/.test(fact.label)
          ? text.match(/^%%workflow\s+(\w+)/)?.[1]
          : undefined;
    if (!column && !started) return undefined;
    const now = started
      ? nextSource.match(
          new RegExp(
            `^\\s*%%workflow\\s+${started}\\s+entity:\\s*(\\w+)\\s+kind:\\s*saga\\b(.*)$`,
            "m"
          )
        )
      : undefined;
    if (started && !/\bstatus:|\boperation:\s*CREATE\b/.test(now?.[2] ?? "")) return undefined;
    const entity = column ? about : (now?.[1] ?? "");
    return cleared().find(
      (issue) =>
        (issue.code === "EML247" && Boolean(started) && issue.message.includes(`"${started}"`)) ||
        (issue.code === "EML246" && issue.message.startsWith(`"${entity}" keeps`))
    )?.code;
  };

  /**
   * A machine that no business runs as drawn (§5.2.2) is repaired as a whole: any of its moves
   * may change, and so may the `%%rbac` line that grants one, when the fault is gone.
   */
  const flowRedrawn = (fact: Fact): string[] => {
    const faulty = cleared().filter((issue) => /^EML4(29|40|41|42|43)$/.test(issue.code));
    if (faulty.length === 0) return [];
    const lines = baseSource.split("\n");
    const text = lineOf(fact);
    const granted = text.match(/^%%rbac\b.*\bon\s+(\w+)\.(\w+(?:->\w+)?)/);
    let workflow: string | undefined;
    if (granted) {
      workflow = baseSource.match(
        new RegExp(
          `^\\s*%%workflow\\s+(\\w+)\\s+entity:\\s*${granted[1]}\\s+kind:\\s*state\\b`,
          "m"
        )
      )?.[1];
    } else if (text.includes("-->")) {
      for (let at = fact.line - 1; at >= 0 && !workflow; at--) {
        workflow = lines[at]?.match(/^\s*%%workflow\s+(\w+)/)?.[1];
      }
    }
    if (!workflow) return [];
    const named = faulty.filter((issue) => issue.message.includes(`"${workflow}"`));
    return [...new Set(named.map((issue) => issue.code))].sort();
  };

  /** The codes this difference clears, or none when nothing was wrong with it. */
  const repairs = ({ fact, now }: Finding): string[] => {
    const { facts, fixes } = auto();
    const fixed = facts.get(fact.id);
    const same = now ? facts.get(now.id)?.value === now.value : fixed === undefined;
    if (fixes.length > 0 && same) {
      const text = lineOf(fact);
      const own = fixes.filter((fix) =>
        fix.changes.some((change) => change.before?.trim() === text)
      );
      return [...new Set((own.length > 0 ? own : fixes).map((fix) => fix.code))].sort();
    }
    const flow = flowGiven(fact);
    if (flow) return [flow];
    const redrawn = flowRedrawn(fact);
    if (redrawn.length > 0) return redrawn;
    const names = (issue: Issue): boolean =>
      Boolean(fact.subject?.includes(".")) && issue.message.includes(`"${fact.subject}"`);
    const codes = cleared().filter((issue) => {
      if (now) {
        return issue.severity !== "info" && (issue.line === fact.line || names(issue));
      }
      // A line item leaves its category when it is given its parent (EML149, EML150).
      if (fact.kind === "category entities") {
        return /^EML1(49|50)$/.test(issue.code) && issue.message.includes(`"${fact.member}"`);
      }
      // A deletion clears any diagnostic, so it only counts for a line nothing could read.
      return fact.kind === "line" && issue.severity === "error" && issue.line === fact.line;
    });
    return [...new Set(codes.map((issue) => issue.code))].sort();
  };
  return { repairs, repairedFacts: () => auto().facts };
}

/** Compare a model with the file it was made from. */
export function comparePreservation(
  baseSource: string,
  nextSource: string,
  tools: PreservationTools
): PreservationReport {
  const diff = difference(baseSource, nextSource);
  const { base, next, missing, changed, added } = diff;
  const issues: PreservationIssue[] = [];
  const textOf = (doc: Document, line: number): string => (doc.lines[line - 1] ?? "").trim();
  const faults = baseFaults(baseSource, nextSource, tools);

  const entities = [...base.facts.values()].filter((f) => f.kind === "entity block");
  const content = [...base.facts.values()].filter((f) => f.kind !== "meta");
  const shared = (entities.length > 0 ? entities : content).some((f) => next.facts.has(f.id));
  if (!shared) {
    issues.push({
      severity: "warning",
      code: "EML700",
      item: "the base",
      message:
        content.length === 0
          ? "The base holds no model, so nothing could be compared."
          : "The base and this model have nothing in common.",
      hint: "Give the file exactly as the user uploaded it. If this is that file, the model was rewritten rather than enhanced: start again from a copy of the base.",
    });
  }

  for (const fact of missing) {
    const codes = faults.repairs({ fact });
    const common = { item: fact.label, baseLine: fact.line, baseText: textOf(base, fact.line) };
    if (codes.length > 0) {
      issues.push({
        ...common,
        severity: "info",
        code: "EML704",
        message: /^form place of \w+\.(status|state|stage)$/.test(fact.label)
          ? `The ${fact.label} is gone: the form shows it in its header now that a state flow moves it (${codes.join(", ")} on the base).`
          : `The ${fact.label} is gone because it repairs ${codes.join(", ")} on the base.`,
        repairs: codes,
      });
      continue;
    }
    const siblings = added.filter(
      (candidate) =>
        candidate.kind === fact.kind &&
        candidate.parent === fact.parent &&
        candidate.value === fact.value
    );
    const rename =
      /^(column|entity block|rule|workflow|report|dashboard|enum value)$/.test(fact.kind) &&
      siblings.length === 1
        ? ` The ${siblings[0]?.label} is new: a rename is a removal, so keep the old name.`
        : "";
    issues.push({
      ...common,
      severity: "warning",
      code: "EML701",
      message: `The ${fact.label} is in the base and missing here.`,
      hint: `Put it back as the base has it, unless the user asked for it to go.${rename}`,
    });
  }

  for (const { fact, now } of changed) {
    if (!now) continue;
    const codes = faults.repairs({ fact, now });
    const show = (f: Fact): string => f.value || f.label;
    const common = {
      item: fact.label,
      line: now.line,
      baseLine: fact.line,
      baseText: textOf(base, fact.line),
      text: textOf(next, now.line),
    };
    if (codes.length > 0) {
      issues.push({
        ...common,
        severity: "info",
        code: "EML704",
        message: `The ${fact.label} changed, which repairs ${codes.join(", ")} on the base.`,
        repairs: codes,
      });
      continue;
    }
    issues.push({
      ...common,
      severity: "warning",
      code: "EML702",
      message: `The ${fact.label} is not what the base says: was "${clip(show(fact))}", is "${clip(show(now))}".`,
      hint: "Put the base's own text back and add beside it, unless the user asked for this change.",
    });
  }

  for (const { fact, why, hint } of restrictions(diff)) {
    if (faults.repairedFacts().has(fact.id)) continue;
    issues.push({
      severity: "warning",
      code: "EML703",
      item: fact.label,
      line: fact.line,
      text: textOf(next, fact.line),
      message: `The new ${fact.label} restricts something that already worked: ${why}.`,
      hint: hint ?? "Remove it, unless the user asked for the restriction.",
    });
  }

  const count = (code: PreservationCode): number => issues.filter((i) => i.code === code).length;
  return {
    preserved: issues.every((issue) => issue.code === "EML704"),
    issues: [
      ...issues.filter((issue) => issue.code !== "EML704"),
      ...issues.filter((issue) => issue.code === "EML704"),
    ],
    counts: {
      missing: count("EML701"),
      changed: count("EML702"),
      restricted: count("EML703"),
      repaired: count("EML704"),
      added: added.length,
    },
    before: base.counts,
    after: next.counts,
  };
}

const clip = (text: string): string => (text.length > 120 ? `${text.slice(0, 117)}...` : text);

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------

/** One phrase for the end of a verdict line. */
export function preservationVerdict(report: PreservationReport): string {
  if (report.issues.some((issue) => issue.code === "EML700")) {
    return "existing model: not the same model";
  }
  const { missing, changed, restricted, repaired } = report.counts;
  const parts = [
    missing > 0 ? `${missing} missing` : "",
    changed > 0 ? `${changed} changed` : "",
    restricted > 0 ? `${restricted} newly restricted` : "",
  ].filter(Boolean);
  const repairs =
    repaired > 0 ? ` (${repaired} old fault${repaired === 1 ? "" : "s"} repaired)` : "";
  return `existing model: ${parts.length > 0 ? parts.join(", ") : "preserved"}${repairs}`;
}

/** The before-and-after table, every difference with the base's text, and the verdict. */
export function formatPreservation(report: PreservationReport): string {
  const out: string[] = ["existing model, before and after"];
  for (const [name] of COUNTED) {
    const before = report.before[name] ?? 0;
    const after = report.after[name] ?? 0;
    if (before === 0 && after === 0) continue;
    const change = after === before ? "" : `  (${after > before ? "+" : ""}${after - before})`;
    out.push(
      `  ${name.padEnd(17)} ${String(before).padStart(5)} -> ${String(after).padStart(5)}${change}`
    );
  }
  out.push("");
  for (const issue of report.issues) {
    out.push(
      `${issue.severity}${issue.line ? `:${issue.line}` : ""} [${issue.code}] ${issue.message}`
    );
    if (issue.baseText !== undefined) out.push(`  base:${issue.baseLine} │ ${issue.baseText}`);
    if (issue.text !== undefined) out.push(`  now:${issue.line} │ ${issue.text}`);
    if (issue.hint) out.push(`  └ fix: ${issue.hint}`);
    out.push("");
  }
  if (!report.preserved) {
    out.push(
      "Each warning above is something the user had. Put it back, or quote the words in which",
      "the user asked for it. `node check-model.mjs <file>.mmd --baseline <base>.mmd --restore --write`",
      'puts back everything missing or changed; `--restore "<item>"` one item, named as above.',
      ""
    );
  }
  return out.join("\n");
}

// ---------------------------------------------------------------------------
// Putting it back
// ---------------------------------------------------------------------------

/** `restore: true` is every missing or changed item; a list is only those named. */
export type RestoreRequest = boolean | string[];

export interface RestoreResult {
  source: string;
  /** The items put back, by label. */
  restored: string[];
}

const PASSES = 8;

/**
 * Put back, in the base's own words, what the comparison says is missing or changed.
 *
 * Never run unasked: a removal the user requested looks exactly like a loss. Whatever
 * was added stays, so a member goes back into the list it left and a clause into its
 * line; only a line with nothing left of it is reinserted whole. What repairs an old
 * fault is left repaired.
 */
export function restoreFromBase(
  baseSource: string,
  nextSource: string,
  request: RestoreRequest,
  tools: PreservationTools
): RestoreResult {
  const restored = new Set<string>();
  if (!request) return { source: nextSource, restored: [] };
  const wanted = Array.isArray(request) ? request.map((item) => squash(item).toLowerCase()) : null;
  let source = nextSource;

  // Each pass edits against one reading of the document, then reads it again.
  for (let pass = 0; pass < PASSES; pass++) {
    const report = comparePreservation(baseSource, source, tools);
    const items = new Set(
      report.issues
        .filter((issue) => issue.code === "EML701" || issue.code === "EML702")
        .filter((issue) => !wanted || wanted.includes(issue.item.toLowerCase()))
        .map((issue) => issue.item)
    );
    if (items.size === 0) break;
    const after = restorePass(difference(baseSource, source), items);
    if (after === source) break;
    source = after;
    for (const item of items) restored.add(item);
  }
  return { source, restored: [...restored] };
}

function restorePass(diff: Difference, items: Set<string>): string {
  const { base, next, allMissing, changed } = diff;
  const lines = [...next.lines];
  const inserts = new Map<number, Map<number, string>>();
  const lost = new Set(allMissing.map((fact) => fact.id));
  const surviving = [...base.facts.values()]
    .filter((fact) => next.facts.has(fact.id))
    .sort((a, b) => a.line - b.line);

  /** A missing item, and everything that went with it. */
  const selected = (fact: Fact): boolean => {
    for (let f: Fact | undefined = fact; f; f = f.parent ? base.facts.get(f.parent) : undefined) {
      if (items.has(f.label)) return true;
      if (!f.parent || !lost.has(f.parent)) return false;
    }
    return false;
  };

  /** Edit one line of the model, reading it as the edits before this one left it. */
  const edit = (line: number, change: (text: string) => string): void => {
    lines[line - 1] = change(lines[line - 1] ?? "");
  };
  const insert = (after: number, baseLine: number, text: string): void => {
    const at = inserts.get(after) ?? new Map<number, string>();
    at.set(baseLine, text);
    inserts.set(after, at);
  };

  const inErd = (f: Fact): boolean =>
    f.kind === "entity block" || f.kind === "relationship" || f.id === "diagram erDiagram";
  const endOfOwner = (owner: string | undefined, line: number): number =>
    Math.max(
      line,
      ...[...next.facts.values()].filter((f) => f.owner && f.owner === owner).map((f) => f.line)
    );

  /** The line of this model after which a line of the base belongs. */
  const anchor = (fact: Fact): number | undefined => {
    const before = surviving.filter((f) => f.line < fact.line).reverse();
    if (fact.kind === "column" || fact.kind === "description") {
      const own = before.find(
        (f) => f.id === fact.parent || (f.kind === "column" && f.parent === fact.parent)
      );
      return own && next.facts.get(own.id)?.line;
    }
    if (inErd(fact) || fact.owner === "erDiagram") {
      const own = before.find(inErd);
      const now = own && next.facts.get(own.id);
      if (now) return now.endLine ?? now.line;
      if (fact.id !== "diagram erDiagram") {
        const opener = next.facts.get("diagram erDiagram");
        return opener?.line;
      }
    }
    if (fact.owner && fact.owner !== fact.id) {
      const own = before.find((f) => f.owner === fact.owner);
      return own && next.facts.get(own.id)?.line;
    }
    const own = before[0];
    const now = own && next.facts.get(own.id);
    if (!now) return 0;
    if (now.endLine) return now.endLine;
    if (now.kind === "column" || now.kind === "description") {
      const block = next.facts.get(now.kind === "column" ? (now.parent ?? "") : "");
      return block?.endLine ?? now.line;
    }
    // A whole rule or workflow goes after the section before it, never inside it.
    return fact.owner ? endOfOwner(now.owner, now.line) : now.line;
  };

  for (const { fact, now } of changed) {
    if (!now || !items.has(fact.label)) continue;
    const baseText = base.lines[fact.line - 1] ?? "";
    if (fact.kind === "placement" && fact.member) {
      const column = fact.member;
      edit(now.line, (text) => withoutColumn(text, column));
      const home = next.facts.get(
        `section ${fact.subject?.split(".")[0]}/${fact.value.toLowerCase()}`
      );
      if (home) edit(home.line, (text) => withMember(text, "section", "rows", column, " | "));
      else insert(anchor(fact) ?? 0, fact.line, baseText);
    } else if (fact.kind === "node" && fact.member) {
      const id = fact.member;
      edit(now.line, (text) => replaceNode(text, id, fact.value));
    } else if (fact.kind === "enum value" && fact.member) {
      const member = fact.member;
      const plain = fact.id.slice(fact.id.lastIndexOf(".") + 1);
      edit(now.line, (text) => replaceEnumValue(text, plain, member));
    } else if (fact.clause) {
      const keyword = directiveOf(baseText.trim())?.keyword ?? "";
      const value =
        clausesOf(baseText, keyword).find((c) => c.key === fact.clause)?.raw ?? fact.value;
      edit(now.line, (text) => withClause(text, baseText, keyword, fact.clause ?? "", value));
    } else if (isHelp(fact)) {
      // A paragraph added on its own line stays; one the base already has is not repeated.
      const kept = new Set((now.more ?? []).map((n) => squash(next.lines[n - 1] ?? "")));
      const paragraphs = [fact.line, ...(fact.more ?? [])]
        .map((n) => base.lines[n - 1] ?? "")
        .filter((paragraph) => !kept.has(squash(paragraph)));
      edit(now.line, () => paragraphs.join("\n"));
    } else edit(now.line, () => baseText);
  }

  const blocks: Array<[number, number]> = [];
  for (const fact of allMissing) {
    if (!selected(fact)) continue;
    const baseText = base.lines[fact.line - 1] ?? "";
    const keyword = directiveOf(baseText.trim())?.keyword ?? "";
    const item = fact.parent ? next.facts.get(fact.parent) : undefined;

    if (fact.kind === "entity block" || (fact.owner && fact.owner === fact.id)) {
      const [from, to] = blockOf(fact, base);
      blocks.push([from, to]);
      const at = anchor(fact) ?? lines.length;
      insert(at, from - 0.5, "");
      for (let n = from; n <= to; n++) {
        const text = base.lines[n - 1] ?? "";
        // A line of the block that survived elsewhere is not written twice.
        const own = [...base.facts.values()].filter((f) => f.line === n);
        if (own.length > 0 && own.every((f) => next.facts.has(f.id))) continue;
        insert(at, n, text);
      }
      continue;
    }
    if (fact.kind === "rbac" && fact.member) {
      const role = fact.member;
      const line = [...next.facts.values()].find(
        (f) => f.kind === "rbac" && f.clause === fact.clause
      );
      if (line) edit(line.line, (text) => withRole(text, role));
      else insert(anchor(fact) ?? 0, fact.line, baseText);
      continue;
    }
    if (fact.kind === "placement" && fact.member) {
      const column = fact.member;
      const home = next.facts.get(
        `section ${fact.subject?.split(".")[0]}/${fact.value.toLowerCase()}`
      );
      if (home) edit(home.line, (text) => withMember(text, "section", "rows", column, " | "));
      else insert(anchor(fact) ?? 0, fact.line, baseText);
      continue;
    }
    if (item && fact.kind === "enum value" && fact.member) {
      const member = fact.member;
      edit(item.line, (text) => `${text.trimEnd()}, ${member}`);
      continue;
    }
    if (item && fact.kind === "description") {
      edit(item.line, (text) => `${text.trimEnd()} "${fact.value}"`);
      continue;
    }
    if (item && fact.clause) {
      const { clause, member } = fact;
      const value = clausesOf(baseText, keyword).find((c) => c.key === clause)?.raw ?? fact.value;
      edit(item.line, (text) =>
        member
          ? withMember(text, keyword, clause, member, ", ")
          : withClause(text, baseText, keyword, clause, value)
      );
      continue;
    }
    if (blocks.some(([from, to]) => fact.line >= from && fact.line <= to)) continue;
    const at = anchor(fact);
    // Its section is not back yet; the next pass finds it.
    if (at !== undefined) insert(at, fact.line, baseText);
  }

  const out: string[] = [];
  const flush = (after: number): void => {
    const at = inserts.get(after);
    if (at) for (const [, text] of [...at].sort((a, b) => a[0] - b[0])) out.push(text);
  };
  flush(0);
  lines.forEach((text, index) => {
    out.push(text);
    flush(index + 1);
  });
  return out.join("\n");
}

/** The lines of a whole entity, or of a rule or workflow with the `%%meta` above it. */
function blockOf(fact: Fact, base: Document): [number, number] {
  if (fact.kind === "entity block") return [fact.line, fact.endLine ?? fact.line];
  let from = fact.line;
  while (from > 1 && /^\s*%%+\s*meta\b/.test(base.lines[from - 2] ?? "")) from--;
  const owned = [...base.facts.values()].filter((f) => f.owner === fact.id).map((f) => f.line);
  return [from, Math.max(fact.line, ...owned)];
}

function withClause(
  text: string,
  baseText: string,
  keyword: string,
  key: string,
  value: string
): string {
  const clauses = clausesOf(text, keyword);
  const own = clauses.find((clause) => clause.key === key);
  const semi = keyword === "category" || keyword === "section";
  if (own) {
    const rest = text.slice(own.end);
    return `${text.slice(0, own.start)} ${value}${rest && !/^[\s;]/.test(rest) ? " " : ""}${rest}`;
  }
  const order = clausesOf(baseText, keyword).map((clause) => clause.key);
  const later = order.slice(order.indexOf(key) + 1);
  const following = clauses.find((clause) => later.includes(clause.key));
  if (!following) return `${text.trimEnd()}${semi ? ";" : ""} ${key}: ${value}`;
  const at = text.slice(0, following.start).lastIndexOf(following.key);
  return `${text.slice(0, at)}${key}: ${value}${semi ? ";" : ""} ${text.slice(at)}`;
}

function withMember(
  text: string,
  keyword: string,
  key: string,
  member: string,
  glue: string
): string {
  const own = clausesOf(text, keyword).find((clause) => clause.key === key);
  if (!own) {
    const semi = keyword === "category" || keyword === "section";
    return `${text.trimEnd()}${semi ? ";" : ""} ${key}: ${member}`;
  }
  const value = own.raw ? `${own.raw}${glue}${member}` : member;
  return `${text.slice(0, own.start)} ${value}${text.slice(own.end)}`;
}

function withoutColumn(text: string, column: string): string {
  const own = clausesOf(text, "section").find((clause) => clause.key === "rows");
  if (!own) return text;
  const rows = parseRows(own.raw).map((row) => row.filter((name) => name !== column));
  return `${text.slice(0, own.start)} ${formatRows(rows.filter((row) => row.length > 0))}${text.slice(own.end)}`;
}

const withRole = (text: string, role: string): string =>
  text.replace(/^(\s*%%+\s*rbac\s+\S+)/, (head) => `${head}|${role}`);

function replaceNode(text: string, id: string, shape: string): string {
  const m = text.trim().match(EDGE);
  const now = m ? (m[1] === id ? m[2] : m[5]) : text.trim().match(LONE_NODE)?.[2];
  return now ? text.replace(`${id}${now}`, () => `${id}${shape}`) : text;
}

function replaceEnumValue(text: string, value: string, member: string): string {
  const at = text.indexOf(":") + 1;
  const parts = text.slice(at).split(",");
  const next = parts.map((part) => (part.split("=")[0]?.trim() === value ? ` ${member}` : part));
  return `${text.slice(0, at)}${next.join(",")}`;
}
