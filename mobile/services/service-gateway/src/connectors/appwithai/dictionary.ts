import { AppError, type ServicePrincipal } from "@lap/agent-domain";
import { type Clock, systemClock } from "@lap/shared-kernel";
import { PersonSessions, unwrap } from "./products.js";

/**
 * ADR-0014 — the Application Dictionary, read as one person.
 *
 * AppWithAI's dictionary has two layers: storage (`sys_table`, `sys_column`) and screen
 * (`sys_window`, `sys_tab`, `sys_field`). A person is shown the screen layer — labels, order,
 * which fields appear at all — and so is the model here: an entity is named by its label and a
 * record is returned as the list grid draws it. Storage keys (`bus_fee_invoice`, `amount_due`)
 * travel only as values the connector uses to build a path.
 *
 * Two reads, both served by the generated backend with the person's own session:
 *  - `GET /api/sys/tables?prefix=bus_` — the record types this person may read (role-scoped);
 *  - `GET /api/bus/:table/fields/{grid|form}` — `sys_field` joined to `sys_column`, already
 *    filtered to the displayed fields, with Reference Type Override and Active applied.
 */

/** A record type as the person sees it. */
export interface EntityInfo {
  /** Storage key, e.g. `bus_fee_invoice`. Never shown; used only to build a path. */
  table: string;
  label: string;
  description: string;
}

/** The parts of the backend's `FieldMetadata` this connector reads (bus.service.ts.hbs). */
export interface FieldInfo {
  name: string;
  column_name: string;
  description?: string | null;
  help?: string | null;
  is_mandatory?: boolean;
  is_identifier?: boolean;
  is_key?: boolean;
  is_state_field?: boolean;
  is_encrypted?: boolean;
  obscure_type?: string | null;
  ref_table_name?: string | null;
  options?: { value: string; label: string }[];
  /** Placement, as the screen draws it (sys_field). */
  seq_no?: number | null;
  seq_no_grid?: number | null;
  group_name?: string | null;
  is_displayed?: boolean;
  is_displayed_grid?: boolean;
  /** ADR-0017: what decides whether, and how, the phone may offer the field for editing. */
  sys_reference_id?: number | null;
  is_read_only?: boolean;
  is_updateable?: boolean;
  computed_kind?: string | null;
  default_value?: string | null;
  num_lines?: number | null;
}

/** A record as the screen shows it, plus what names it (the dictionary's display value). */
export interface ProjectedRecord {
  id: string | undefined;
  /** The record's display value (`_label`), e.g. "ADM-0002". */
  title?: string;
  /** The lifecycle status, as its label. */
  status?: string;
  fields: Record<string, unknown>;
}

/** One headed section of the record's form (`sys_field_group`), its fields in order. */
export interface FormSection {
  title: string;
  fields: string[];
}

/** column → referenced record id → that record's display value, read as the person. */
export type ReferenceLabels = ReadonlyMap<string, ReadonlyMap<string, string>>;

export type FieldView = "grid" | "form";

/** What the model is told about a field: names it may use, never a column it may not see. */
export interface FieldDescription {
  label: string;
  description?: string;
  required?: true;
  /** The record's lifecycle status, moved only by its action buttons. */
  status?: true;
  /** Names the record (the dictionary's display value). */
  identifier?: true;
  /** Points at another record type, by its label when the person can see it. */
  refersTo?: string;
  /** The closed vocabulary (`sys_ref_list`), by label. */
  values?: string[];
}

export const SAFE_NAME = /^[a-z][a-z0-9_]{0,62}$/;
export const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/** Columns no person-facing answer needs (the grid shows none of them either). */
export const SYSTEM_COLUMNS = new Set([
  "id", "version", "created_at", "updated_at", "created_by", "updated_by", "is_active",
  "tenant_id", "doc_status_message",
]);

const DICTIONARY_TTL_MS = 10 * 60_000;
/**
 * Roles change, and an administrator switches record types on and off for the phone (ADR-0019),
 * while people work. What is offered follows within this; the application refuses at once.
 */
const ACCESS_TTL_MS = 60_000;
/** ADR-0019: an application whose administrator, and model, have put nothing on the phone yet. */
export const NOTHING_ON_THE_PHONE =
  "Nothing you can see is in the phone app yet. An administrator chooses what is, in the application's Windows screen.";
/** The most ids the application takes in one `filter.id=in:` (bus.service). */
const REFERENCE_IDS = 500;
const MAX_CACHED = 2_000;

interface Cached<T> { value: T; until: number }

/** A lifecycle state as a model writes it (`approved`, `TRANSFER_PENDING`); it names a `<state>_at` column. */
const STATE_VALUE = /^[A-Za-z][A-Za-z0-9_]{0,62}$/;

/** A record type's lifecycle as the phone needs it (ADR-0017). */
export interface LifecycleInfo {
  /** The status column, when the type has a flow. */
  column?: string;
  /** What the screen calls it ("Status", "Stage"). */
  label?: string;
  /** Every value the status may hold. */
  states: string[];
  /** The states a record is locked in; only Reopen leaves one. */
  terminal: string[];
  /** Whether the record type's window takes new records, and changes to the ones it has. */
  takesNew: boolean;
  takesChanges: boolean;
}

/** What a person's roles allow on one record type (ADR-0018): decides what the phone offers. */
export interface EntityAccess {
  create: boolean;
  update: boolean;
}

/** `GET /api/me/permissions` → `access`: the grants a person holds, and which are restricted at all. */
interface GrantsView {
  isMaster: boolean;
  grants: ReadonlySet<string>;
  restricted: ReadonlySet<string>;
}

export class ApplicationDictionary {
  private readonly entityCache = new Map<string, Cached<EntityInfo[]>>();
  private readonly fieldCache = new Map<string, Cached<FieldInfo[]>>();
  private readonly lifecycleCache = new Map<string, Cached<LifecycleInfo>>();
  private readonly accessCache = new Map<string, Cached<GrantsView | undefined>>();

  constructor(
    private readonly sessions: PersonSessions,
    private readonly clock: Clock = systemClock,
  ) {}

  /** The record types this person may read, as the application lists them. */
  async entities(principal: ServicePrincipal | undefined): Promise<EntityInfo[]> {
    const email = PersonSessions.emailOf(principal);
    return this.cached(this.entityCache, email, async () => {
      const body = unwrap(await this.sessions.callApp(principal, "/sys/tables", {
        prefix: "bus_", limit: "500",
      }));
      const rows = Array.isArray(body) ? body as unknown[] : [];
      return rows.flatMap((row) => {
        const r = row as Record<string, unknown>;
        const table = r["table_name"];
        if (typeof table !== "string" || !SAFE_NAME.test(table)) return [];
        return [{
          table,
          label: typeof r["name"] === "string" && r["name"] !== "" ? r["name"] : table,
          description: typeof r["description"] === "string" ? r["description"] : "",
        }];
      });
    }, ACCESS_TTL_MS);
  }

  /**
   * Resolves what the model named — a label ("Fee Invoice"), a plural ("fee invoices") or the
   * table itself — to one of *this person's* entities. Anything else is `not_found`, never a
   * guess, and never a name that reaches a URL unvalidated.
   */
  async resolve(principal: ServicePrincipal | undefined, named: string): Promise<EntityInfo> {
    const entities = await this.entities(principal);
    const wanted = normalise(named);
    const match = entities.find((e) => normalise(e.table) === wanted || normalise(e.label) === wanted)
      ?? entities.find((e) => sameWord(normalise(e.label), wanted)
        || sameWord(normalise(e.table.replace(/^bus_/, "")), wanted));
    if (match === undefined) {
      if (entities.length === 0) throw AppError.of("not_found", NOTHING_ON_THE_PHONE);
      throw AppError.of("not_found",
        `no record type called "${named.slice(0, 60)}" that you can see in the phone app. ` + (entities.length <= 8
          ? `You can see: ${entities.map((e) => e.label).join(", ")}`
          : `Say what kind of record you mean, as in "find ${entities[0]?.label ?? ""} …", ` +
            `or ask "what records can I see?" for all ${entities.length}`));
    }
    return match;
  }

  /**
   * A record type named together with what to look for — "patients Mary Johnson", "admissions that
   * are AUTHORIZED". The longest run of leading words that names one of *this person's* record
   * types is the type; the rest, less a joining word ("that are", "named"), is returned as typed.
   * A sentence that starts with no such type is `not_found`, exactly as `resolve` refuses it.
   */
  async resolveWithRest(
    principal: ServicePrincipal | undefined,
    named: string,
  ): Promise<{ entity: EntityInfo; rest: string }> {
    const words = named.trim().split(/\s+/);
    for (let n = words.length; n >= 1; n--) {
      try {
        const entity = await this.resolve(principal, words.slice(0, n).join(" "));
        const rest = words.slice(n).join(" ").replace(GENERIC_NOUN, "").replace(JOINING_WORDS, "").trim();
        return { entity, rest };
      } catch (error) {
        if (n === 1) throw error;
      }
    }
    return { entity: await this.resolve(principal, named), rest: "" };
  }

  /** The fields of a record type, in the order the screen draws them. */
  async fields(principal: ServicePrincipal | undefined, entity: EntityInfo, view: FieldView): Promise<FieldInfo[]> {
    const email = PersonSessions.emailOf(principal);
    return this.cached(this.fieldCache, `${email}|${entity.table}|${view}`, async () => {
      const body = unwrap(await this.sessions.callApp(principal, `/bus/${entity.table}/fields/${view}`));
      const rows = Array.isArray(body) ? body as unknown[] : [];
      const valid = rows.filter((f): f is FieldInfo => {
        const c = (f as Partial<FieldInfo>).column_name;
        return typeof c === "string" && SAFE_NAME.test(c) && typeof (f as Partial<FieldInfo>).name === "string";
      });
      // The dictionary decides what is shown and in what order, for the list and the form alike.
      const shown = valid.filter((f) => (view === "grid" ? f.is_displayed_grid : f.is_displayed) !== false);
      const order = (f: FieldInfo): number => {
        const n = view === "grid" ? f.seq_no_grid ?? f.seq_no : f.seq_no;
        return typeof n === "number" ? n : Number.MAX_SAFE_INTEGER;
      };
      return shown.map((f, i) => ({ f, i }))
        .sort((a, b) => order(a.f) - order(b.f) || a.i - b.i)
        .map(({ f }) => f);
    });
  }

  /**
   * The record type's lifecycle, from `GET /api/bus/:table/meta`: the column its status is stored
   * in, what the screen calls it, and every state it can hold. The form's field list leaves the
   * status off (a form never writes it), so this is where the phone learns it. An application that
   * does not answer (older, or the type has no flow) has none: nothing is assumed.
   */
  async lifecycle(principal: ServicePrincipal | undefined, entity: EntityInfo): Promise<LifecycleInfo> {
    const email = PersonSessions.emailOf(principal);
    return this.cached(this.lifecycleCache, `${email}|${entity.table}`, async () => {
      const body = await this.sessions.callApp(principal, `/bus/${entity.table}/meta`)
        .then(unwrap, () => undefined);
      const meta = (body ?? {}) as {
        table?: { state_field?: unknown; lifecycle?: { values?: unknown; terminal?: unknown; hasMachine?: unknown } };
        columns?: unknown;
        window?: { tab_is_read_only?: unknown; tab_is_insert_record?: unknown } | null;
      };
      const takesChanges = meta.window?.tab_is_read_only !== true;
      const window = { takesChanges, takesNew: takesChanges && meta.window?.tab_is_insert_record !== false };
      const column = meta.table?.state_field;
      if (typeof column !== "string" || !SAFE_NAME.test(column)) return { states: [], terminal: [], ...window };
      const lifecycle = meta.table?.lifecycle;
      const named = (values: unknown): string[] => (Array.isArray(values) ? values : [])
        .filter((v): v is string => typeof v === "string" && STATE_VALUE.test(v));
      const states = named(lifecycle?.values);
      // A record with no flow is never locked: "final" there is where every save leaves it.
      const terminal = lifecycle?.hasMachine === true ? named(lifecycle.terminal) : [];
      const columns = Array.isArray(meta.columns) ? meta.columns as { column_name?: unknown; name?: unknown }[] : [];
      const label = columns.find((c) => c.column_name === column)?.name;
      return { column, ...(typeof label === "string" && label !== "" ? { label } : {}), states, terminal, ...window };
    });
  }

  /**
   * ADR-0018: whether this person's roles let them add or change this type of record, read the way
   * the generated front end reads it (`use-user-access.ts`): an operation no grant names is open.
   * It decides only which buttons the phone draws. An application that does not answer offers
   * neither, and every write is judged by the application whatever was drawn.
   */
  async access(principal: ServicePrincipal | undefined, entity: EntityInfo): Promise<EntityAccess> {
    const email = PersonSessions.emailOf(principal);
    const view = await this.cached(this.accessCache, email, async (): Promise<GrantsView | undefined> => {
      const body = await this.sessions.callApp(principal, "/me/permissions").then(unwrap, () => undefined);
      const access = (body as { access?: { isMaster?: unknown; grants?: unknown; restricted?: unknown } } | undefined)?.access;
      if (access === undefined || access === null) return undefined;
      const keys = (v: unknown): ReadonlySet<string> =>
        new Set((Array.isArray(v) ? v : []).filter((k): k is string => typeof k === "string"));
      return { isMaster: access.isMaster === true, grants: keys(access.grants), restricted: keys(access.restricted) };
    }, ACCESS_TTL_MS);
    if (view === undefined) return { create: false, update: false };
    const may = (operation: string): boolean => {
      const key = `op:${entity.table}:${operation}`;
      return view.isMaster || !view.restricted.has(key) || view.grants.has(key);
    };
    return { create: may("create"), update: may("update") };
  }

  /**
   * The display value of every record these rows refer to, the way the generated grid finds
   * them: the referenced records by id, read **as this person**, keyed by id → `_label`. A table
   * the person may not read is refused by the application and stays unnamed (I-7); its ids are
   * then left out of the answer rather than shown raw.
   */
  async referenceLabels(
    principal: ServicePrincipal | undefined,
    fields: readonly FieldInfo[],
    rows: readonly Record<string, unknown>[],
  ): Promise<ReferenceLabels> {
    const byTable = new Map<string, { columns: string[]; ids: Set<string> }>();
    for (const f of fields) {
      const table = f.ref_table_name;
      if (typeof table !== "string" || !SAFE_NAME.test(table)) continue;
      const ids = rows.map((r) => r[f.column_name])
        .filter((v): v is string => typeof v === "string" && SAFE_ID.test(v));
      if (ids.length === 0) continue;
      const wanted = byTable.get(table) ?? { columns: [], ids: new Set<string>() };
      wanted.columns.push(f.column_name);
      for (const id of ids) wanted.ids.add(id);
      byTable.set(table, wanted);
    }
    const out = new Map<string, Map<string, string>>();
    await Promise.all([...byTable].map(async ([table, { columns, ids }]) => {
      const asked = [...ids].slice(0, REFERENCE_IDS);
      let listed: unknown;
      try {
        listed = unwrap(await this.sessions.callApp(principal, `/bus/${table}`, {
          "filter.id": `in:${asked.join(",")}`, limit: String(asked.length),
        }));
      } catch {
        return; // refused, or not reachable: the reference is not named, never guessed
      }
      const labels = new Map<string, string>();
      for (const r of Array.isArray(listed) ? listed as Record<string, unknown>[] : []) {
        if (typeof r["id"] === "string" && typeof r["_label"] === "string" && r["_label"] !== "") {
          labels.set(r["id"], r["_label"]);
        }
      }
      for (const column of columns) out.set(column, labels);
    }));
    return out;
  }

  /** `describe_entity`: what the model may ask about, in the person's words. */
  async describe(principal: ServicePrincipal | undefined, entity: EntityInfo): Promise<FieldDescription[]> {
    const entities = await this.entities(principal);
    const fields = await this.fields(principal, entity, "form");
    // The record's own key column (`bus_fee_invoice.fee_invoice_id`) names nothing a person asks about.
    const ownKey = `${entity.table.replace(/^bus_/, "")}_id`;
    return fields.filter((f) => !SYSTEM_COLUMNS.has(f.column_name) && f.is_key !== true
      && f.column_name !== ownKey).map((f) => {
      const ref = typeof f.ref_table_name === "string"
        ? entities.find((e) => e.table === f.ref_table_name)?.label : undefined;
      const text = f.help ?? f.description;
      return {
        label: f.name,
        ...(typeof text === "string" && text !== "" ? { description: text.slice(0, 300) } : {}),
        ...(f.is_mandatory === true ? { required: true as const } : {}),
        ...(f.is_state_field === true ? { status: true as const } : {}),
        ...(f.is_identifier === true ? { identifier: true as const } : {}),
        ...(ref === undefined ? {} : { refersTo: ref }),
        ...(Array.isArray(f.options) && f.options.length > 0
          ? { values: f.options.map((o) => o.label).slice(0, 50) } : {}),
      };
    });
  }

  private async cached<T>(
    cache: Map<string, Cached<T>>, key: string, load: () => Promise<T>, ttlMs: number = DICTIONARY_TTL_MS,
  ): Promise<T> {
    const now = this.clock.now().getTime();
    const hit = cache.get(key);
    if (hit !== undefined && hit.until > now) return hit.value;
    const value = await load();
    if (cache.size >= MAX_CACHED) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(key, { value, until: now + ttlMs });
    return value;
  }
}

const AMOUNT = 12;

/**
 * An amount as the application's record screen writes it. The API answers a numeric column as text
 * at the column's scale ("0.500000"); only the decimals the value has are kept past the second.
 */
function amount(value: unknown): unknown {
  if (typeof value !== "number" && typeof value !== "string") return value;
  if (value === "" || Number.isNaN(Number(value))) return value;
  return Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 6 });
}

/**
 * A record as the screen shows it: label → value, displayed fields only, in screen order.
 * The record's `id` is kept apart so the model can name the record again; an encrypted field is
 * never returned, and an obscured one is masked as the list masks it (F8). A reference shows the
 * referenced record's display value from `refs`; one the person cannot name is left out — a bare
 * uuid tells nobody anything. The record's own key column (`<entity>_id` = `id`) is not a field.
 */
export function projectRecord(
  row: Record<string, unknown>,
  fields: readonly FieldInfo[],
  refs: ReferenceLabels = new Map(),
): ProjectedRecord {
  const out: Record<string, unknown> = {};
  const rowId = row["id"];
  let status: string | undefined;
  for (const field of fields) {
    if (SYSTEM_COLUMNS.has(field.column_name) || field.is_key === true) continue;
    if (field.is_encrypted === true) continue;
    if (field.is_displayed === false && field.is_displayed_grid === false) continue;
    if (!(field.column_name in row)) continue;
    let value = row[field.column_name];
    if (value !== null && value !== undefined && value === rowId) continue;
    if (typeof field.ref_table_name === "string" && value !== null && value !== undefined) {
      const label = refs.get(field.column_name)?.get(String(value));
      if (label === undefined) continue;
      value = label;
    }
    if (value !== null && value !== undefined && typeof field.obscure_type === "string") {
      value = obscureValue(value, field.obscure_type);
    }
    const option = Array.isArray(field.options)
      ? field.options.find((o) => o.value === value) : undefined;
    const shown = option !== undefined ? option.label
      : field.sys_reference_id === AMOUNT ? amount(value) : value;
    out[field.name] = shown;
    if (field.is_state_field === true && typeof shown === "string" && shown !== "") status = shown;
  }
  const label = row["_label"];
  return {
    id: typeof rowId === "string" ? rowId : undefined,
    ...(typeof label === "string" && label !== "" ? { title: label } : {}),
    ...(status === undefined ? {} : { status }),
    fields: out,
  };
}

/** The form's sections (`%%section` → `sys_field_group`), holding the fields this record shows. */
export function formSections(fields: readonly FieldInfo[], shown: Record<string, unknown>): FormSection[] {
  const sections: FormSection[] = [];
  for (const field of fields) {
    if (!(field.name in shown)) continue;
    const title = typeof field.group_name === "string" && field.group_name !== "" ? field.group_name : "Details";
    let section = sections.find((s) => s.title === title);
    if (section === undefined) {
      section = { title, fields: [] };
      sections.push(section);
    }
    if (!section.fields.includes(field.name)) section.fields.push(field.name);
  }
  return sections;
}

/**
 * iDempiere's obscure types, as the generated application masks them
 * (app-with-ai `templates/common/field-values.ts` `obscureValue`; the cases there are the tests here).
 */
export function obscureValue(value: unknown, obscureType: string): string {
  const text = value === null || value === undefined ? "" : String(value);
  const type = obscureType.trim().toUpperCase();
  if (!["904", "944", "A04", "A44"].includes(type) || text === "") return text;
  const masked = type.startsWith("9") ? /[0-9]/ : /[A-Za-z0-9]/;
  const positions: number[] = [];
  for (let i = 0; i < text.length; i += 1) if (masked.test(text[i] ?? "")) positions.push(i);
  const keep = new Set<number>(positions.slice(-4));
  if (type.endsWith("44")) for (const i of positions.slice(0, 4)) keep.add(i);
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] ?? "";
    out += masked.test(ch) && !keep.has(i) ? "*" : ch;
  }
  return out;
}

/**
 * "Case records" is the whole list, not a search for the word "records". Only when nothing but a
 * joining word follows, so a name such as "Records Office" is still searched for.
 */
const GENERIC_NOUN =
  /^records?(?=$|\s+(?:that|which|who|are|is|in|with|named|called|for|matching|about)\b)\s*/i;

/** What joins a record type to what is looked for: "admissions *that are* authorized". */
const JOINING_WORDS =
  /^(?:(?:that|which|who)\s+(?:are|is)|(?:are|is)|in|with(?:\s+(?:status|state))?|named|called|for|matching|about)\s+/i;

function normalise(text: string): string {
  return text.trim().toLowerCase().replace(/[\s_-]+/g, " ");
}

/**
 * Every singular a word could be the plural of. English cannot be read backwards from the ending
 * alone — "cases" is Case, "statuses" is Status — so both readings are kept.
 */
function singulars(text: string): string[] {
  const forms = [text];
  if (text.endsWith("ies")) forms.push(`${text.slice(0, -3)}y`);
  if (/(?:s|x|z|ch|sh)es$/.test(text)) forms.push(text.slice(0, -2));
  if (text.endsWith("s") && !text.endsWith("ss")) forms.push(text.slice(0, -1));
  return forms;
}

function sameWord(a: string, b: string): boolean {
  const forms = singulars(a);
  return singulars(b).some((form) => forms.includes(form));
}
