/**
 * The directives that state the rest of the generated application — the
 * entity's tab, its roles' descriptions, the application's own settings, and
 * the labels of an enum's values.
 *
 *   %%tab Admission order: admitted_on DESC
 *   %%tab Admission where: status=notEquals:cancelled
 *   %%tab AuditEntry readOnly: true
 *   %%tab Payment insert: false
 *   %%tab Payment help: Where money received is recorded against an invoice.
 *   %%role billing_clerk help: Raises invoices and records payments at the front desk.
 *   %%role chief_medical_officer master: true
 *   %%config CHAT_ENABLED: false
 *   %%config CHAT_ONLY_MODE: true
 *   %%enum AdmissionStatus: admitted=Admitted, discharged=Discharged home
 *
 * The checker, the generator and the composer all read through this module.
 * Every key lands somewhere the running application acts on: the tab's
 * clauses filter and order every list (window-list-defaults.ts), a read-only
 * tab refuses every write and an insert-less tab every create (bus.service),
 * a role's help is what its sign-in card and the Roles window say, a master
 * role bypasses access the way the administrator does, and a setting is the
 * sys_system row the application reads at start and on every change.
 *
 *   %%entity Patient mobile: true
 *
 * `mobile:` (also a key of %%report and %%dashboard) switches a record type, a
 * report or a dashboard on in the phone app. Everything starts off; an
 * administrator turns it on and off afterwards in the Window screen, or on the
 * reporting platform's own lists.
 *
 * Pure — no node:fs — because the browser bundles reach it.
 */

// ---------------------------------------------------------------------------
// %%tab
// ---------------------------------------------------------------------------

export const TAB_KEYS = ["order", "where", "readOnly", "insert", "help"] as const;
export type TabKey = (typeof TAB_KEYS)[number];

export interface TabSettings {
  /** sys_tab.order_by_clause — `column [ASC|DESC]`, comma-separated. */
  order?: string;
  /** sys_tab.where_clause — `column=operator:value`, comma-separated. */
  where?: string;
  /** sys_tab.is_read_only — every write refused (403). */
  readOnly?: boolean;
  /** sys_tab.is_insert_record — false: every create refused (403). */
  insert?: boolean;
  /** sys_tab.help — written by `help.ts`, which reads every paragraph. */
  help?: string;
}

export interface TabLine {
  entity: string;
  key: string;
  raw: string;
}

const TAB_LINE = /^\s*%%tab\s+([A-Za-z_]\w*)\s+([A-Za-z_]\w*)\s*:\s*(.*)$/;

export function parseTabLine(line: string): TabLine | null {
  const match = line.match(TAB_LINE);
  if (!match?.[1] || !match[2]) return null;
  return { entity: match[1], key: match[2], raw: (match[3] ?? "").trim() };
}

/** The where-clause operators the runtime understands (window-list-defaults.ts). */
export const WHERE_OPERATORS = [
  "equals",
  "notEquals",
  "contains",
  "startsWith",
  "endsWith",
  "gt",
  "gte",
  "lt",
  "lte",
  "isNull",
  "isNotNull",
] as const;

const OPERATOR_SET = new Set(WHERE_OPERATORS.map((op) => op.toLowerCase()));

/** Split on commas outside quotes — the runtime's own splitting. */
export function splitClauses(source: string): string[] {
  const out: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (const char of source) {
    if (quote) {
      if (char === quote) quote = null;
      current += char;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      current += char;
      continue;
    }
    if (char === ",") {
      out.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  out.push(current);
  return out.map((clause) => clause.trim()).filter((clause) => clause.length > 0);
}

/** What is wrong with an order clause, term by term; empty when it reads. */
export function orderClauseProblems(clause: string, columns: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  const terms = splitClauses(clause);
  if (terms.length === 0) problems.push("order: names no column");
  for (const term of terms) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)(?:\s+(ASC|DESC))?$/i.exec(term);
    if (!match?.[1]) {
      problems.push(`"${term}" is not a column and an optional ASC or DESC`);
    } else if (!columns.has(match[1])) {
      problems.push(`no column "${match[1]}"`);
    }
  }
  if (terms.length > 1) {
    problems.push("only the first term orders the list; the rest are dropped");
  }
  return problems;
}

/** What is wrong with a where clause, term by term; empty when it reads. */
export function whereClauseProblems(clause: string, columns: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  const terms = splitClauses(clause);
  if (terms.length === 0) problems.push("where: names no condition");
  for (const term of terms) {
    const eq = term.indexOf("=");
    if (eq <= 0) {
      problems.push(`"${term}" is not column=operator:value`);
      continue;
    }
    const column = term.slice(0, eq).trim();
    if (!columns.has(column)) {
      problems.push(`no column "${column}"`);
      continue;
    }
    const rest = term.slice(eq + 1).trim();
    const colon = rest.indexOf(":");
    const operator = (colon >= 0 ? rest.slice(0, colon) : rest).trim();
    if (!OPERATOR_SET.has(operator.toLowerCase())) {
      problems.push(`"${operator}" is not one of ${WHERE_OPERATORS.join(", ")}`);
      continue;
    }
    const nullary = /^is(not)?null$/i.test(operator);
    const value = colon >= 0 ? rest.slice(colon + 1).trim() : "";
    if (!nullary && value === "") problems.push(`"${term}" has no value`);
  }
  return problems;
}

/** Read one `%%tab` key, or say why not (the columns check is the caller's). */
export function readTabValue(
  key: string,
  raw: string
): { ok: true; value: string | boolean } | { ok: false; reason: string } {
  if (key === "order" || key === "where" || key === "help") {
    return raw ? { ok: true, value: raw } : { ok: false, reason: `${key}: needs a value` };
  }
  if (key === "readOnly" || key === "insert") {
    const bool = readBoolean(raw);
    return bool === undefined
      ? { ok: false, reason: `${key}: takes true or false, not "${raw}"` }
      : { ok: true, value: bool };
  }
  return { ok: false, reason: `"${key}" is not a %%tab key (${TAB_KEYS.join(", ")})` };
}

// ---------------------------------------------------------------------------
// %%role
// ---------------------------------------------------------------------------

export const ROLE_KEYS = ["help", "master"] as const;

export interface RoleSettings {
  /** sys_role.description — the sentence the Roles window and the sign-in card show. */
  help?: string;
  /** sys_role.is_master_role — bypasses access restrictions, as the administrator does. */
  master?: boolean;
}

const ROLE_LINE = /^\s*%%role\s+([A-Za-z][A-Za-z0-9_]*)\s+([A-Za-z_]\w*)\s*:\s*(.*)$/;

export function parseRoleLine(line: string): { role: string; key: string; raw: string } | null {
  const match = line.match(ROLE_LINE);
  if (!match?.[1] || !match[2]) return null;
  return { role: match[1], key: match[2], raw: (match[3] ?? "").trim() };
}

// ---------------------------------------------------------------------------
// %%config
// ---------------------------------------------------------------------------

export type ConfigKind = "boolean";

/**
 * The sys_system settings a model may state. Every one is non-secret and read
 * from sys_system by the running application while it runs (an administrator
 * changes it on Admin → System Config without a restart). Settings read from
 * the process environment at start — the rate limit, the log level — are not
 * here: a sys_system row for them would be shown and change nothing. A secret (a key, a token, a password) has no
 * place in a document that is committed, shared and published (EML661).
 */
export const CONFIG_KEYS: Readonly<Record<string, { kind: ConfigKind; effect: string }>> = {
  CHAT_ENABLED: {
    kind: "boolean",
    effect: "Whether people may use the chat assistant deployed beside the application.",
  },
  CHAT_ONLY_MODE: {
    kind: "boolean",
    effect: "Whether non-administrators may work only through the chat assistant.",
  },
  AUDIT_READS: {
    kind: "boolean",
    effect: "Whether reads are written to the audit trail, as well as every write.",
  },
};

const SECRET_WORDS = /(SECRET|PASSWORD|TOKEN|API_KEY|_KEY$|^KEY$|CREDENTIAL|PRIVATE)/;

/** Whether a setting's name says it holds a secret. */
export function isSecretConfigKey(key: string): boolean {
  return SECRET_WORDS.test(key.toUpperCase());
}

const CONFIG_LINE = /^\s*%%config\s+([A-Za-z_][A-Za-z0-9_]*)\s*:\s*(.*)$/;

export function parseConfigLine(line: string): { key: string; raw: string } | null {
  const match = line.match(CONFIG_LINE);
  if (!match?.[1]) return null;
  return { key: match[1], raw: (match[2] ?? "").trim() };
}

/** The setting's value as sys_system stores it, or why it cannot be. */
export function readConfigValue(
  key: string,
  raw: string
): { ok: true; value: string } | { ok: false; reason: string } {
  const spec = CONFIG_KEYS[key];
  if (!spec) {
    return {
      ok: false,
      reason: `"${key}" is not a setting a model may state (${Object.keys(CONFIG_KEYS).join(", ")})`,
    };
  }
  const bool = readBoolean(raw);
  return bool === undefined
    ? { ok: false, reason: `${key} takes true or false, not "${raw}"` }
    : { ok: true, value: String(bool) };
}

// ---------------------------------------------------------------------------
// %%enum labels
// ---------------------------------------------------------------------------

export interface EnumValue {
  value: string;
  /** What the dropdown shows; the value itself when no label is written. */
  label?: string;
}

/**
 * `admitted=Admitted, discharged=Discharged home` — a value, and optionally
 * `=` and the words a person sees. The stored value never changes; only the
 * dropdown, the list and the reports read the label.
 */
export function parseEnumValues(raw: string): EnumValue[] {
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const eq = part.indexOf("=");
      if (eq <= 0) return { value: part };
      const value = part.slice(0, eq).trim();
      const label = part.slice(eq + 1).trim();
      return label ? { value, label } : { value };
    });
}

// ---------------------------------------------------------------------------
// mobile: — what the phone app offers
// ---------------------------------------------------------------------------

const ENTITY_MOBILE_LINE = /^\s*%%entity\s+([A-Za-z_]\w*)\s+mobile\s*:\s*(.*)$/;

export interface EntityMobileLine {
  entity: string;
  raw: string;
}

export function parseEntityMobileLine(line: string): EntityMobileLine | null {
  const match = line.match(ENTITY_MOBILE_LINE);
  if (!match?.[1]) return null;
  return { entity: match[1], raw: (match[2] ?? "").trim() };
}

/** `true` or `false`, in the spellings every yes/no key takes; undefined when it is neither. */
export function readMobileValue(raw: string): boolean | undefined {
  return readBoolean(raw);
}

// ---------------------------------------------------------------------------
// The whole document
// ---------------------------------------------------------------------------

export interface ApplicationDirectives {
  tabs: Map<string, TabSettings>;
  /** Keyed by role name, lower-case — roles are matched case-insensitively. */
  roles: Map<string, RoleSettings>;
  config: Record<string, string>;
  /** Entity name → whether the phone app offers it. Only what the model states. */
  mobile: Map<string, boolean>;
}

/**
 * Every readable `%%tab`, `%%role` and `%%config` line in a document, the last
 * declaration of a key winning. What does not read is left out: the checker
 * reports it, and the generator writes what it always wrote.
 */
export function readApplicationDirectives(source: string): ApplicationDirectives {
  const tabs = new Map<string, TabSettings>();
  const roles = new Map<string, RoleSettings>();
  const config: Record<string, string> = {};
  const mobile = new Map<string, boolean>();
  for (const line of source.split("\n")) {
    const onPhone = parseEntityMobileLine(line);
    if (onPhone) {
      const value = readMobileValue(onPhone.raw);
      if (value !== undefined) mobile.set(onPhone.entity, value);
      continue;
    }
    const tab = parseTabLine(line);
    if (tab) {
      const reading = readTabValue(tab.key, tab.raw);
      if (reading.ok) {
        const settings = tabs.get(tab.entity) ?? {};
        (settings as Record<string, unknown>)[tab.key] = reading.value;
        tabs.set(tab.entity, settings);
      }
      continue;
    }
    const role = parseRoleLine(line);
    if (role) {
      const settings = roles.get(role.role.toLowerCase()) ?? {};
      if (role.key === "help" && role.raw) settings.help = role.raw;
      if (role.key === "master") {
        const bool = readBoolean(role.raw);
        if (bool !== undefined) settings.master = bool;
      }
      roles.set(role.role.toLowerCase(), settings);
      continue;
    }
    const setting = parseConfigLine(line);
    if (setting && !isSecretConfigKey(setting.key)) {
      const reading = readConfigValue(setting.key, setting.raw);
      if (reading.ok) config[setting.key] = reading.value;
    }
  }
  return { tabs, roles, config, mobile };
}

function readBoolean(raw: string): boolean | undefined {
  const lower = raw.trim().toLowerCase();
  if (lower === "true" || lower === "yes" || lower === "y") return true;
  if (lower === "false" || lower === "no" || lower === "n") return false;
  return undefined;
}
