import type { AgentResponse, ToolCallRecord } from "@lap/agent-domain";

/**
 * ADR-0016 — what an AppWithAI answer looks like on the phone: an A2UI (Agent-to-User Interface)
 * surface, drawn by CopilotKit's A2UI renderer, instead of a paragraph of `label: value` pairs.
 *
 * Built from the tools' data alone (I-6): every value on a card is one the application returned to
 * this person, so its access controls already decided what is here (I-7) — the surface adds no
 * field and no record. Its shape follows the generated application's Application Dictionary: the
 * record's display value as the title, its lifecycle status, the fields in the dictionary's order
 * and labels, and a record's form sections. Text is plain (protocol v0.9 `Text` is a React text
 * node), so a value can never become markup.
 */

/** An A2UI v0.9 server-to-client message (the basic catalog's components only). */
export type A2UIOperation =
  | { version: "v0.9"; createSurface: { surfaceId: string; catalogId: string } }
  | { version: "v0.9"; updateComponents: { surfaceId: string; components: A2UIComponent[] } };

export interface A2UIComponent {
  id: string;
  component: "Column" | "Row" | "Card" | "Text" | "Button" | "Divider";
  [prop: string]: unknown;
}

/** What a button asks for. The chat turns it into the next question (see `promptForAction`). */
export type SurfaceAction =
  | { name: "open_record"; context: { entity: string; id: string; title?: string } }
  | { name: "list_records"; context: { entity: string } }
  /** ADR-0021: this type's Pending list. */
  | { name: "list_pending"; context: { entity: string } }
  /** ADR-0021: a screen to choose who to send this record to, and one to say it has been dealt with. */
  | { name: "send_record" | "finish_received"; context: { entity: string; id: string; title?: string } }
  /** ADR-0017: opens the edit form for this record — a screen, not a question. */
  | { name: "edit_record"; context: { entity: string; id: string; title?: string } }
  /** ADR-0018: opens an empty form. */
  | { name: "new_record"; context: { entity: string } }
  /** ADR-0018: asks the person to confirm a move; only that confirmation presses it. */
  | { name: "press_action"; context: {
    entity: string; id: string; title?: string; version: number; event: string; label: string; to?: string;
  } }
  | { name: "open_item"; context: { kind: ReportingKind; id: string; title?: string } };

export type ReportingKind = "report" | "chart" | "dashboard";
const REPORTING_KINDS = new Set<string>(["report", "chart", "dashboard"]);

/** The v0.9 basic catalog — resolved inside the renderer, never fetched (I-13). */
export const BASIC_CATALOG_ID = "https://a2ui.org/specification/v0_9/basic_catalog.json";
/** The AG-UI activity type CopilotKit's A2UI renderer draws. */
export const A2UI_ACTIVITY_TYPE = "a2ui-surface";
/** The key CopilotKit's renderer reads the operations from. */
export const A2UI_OPERATIONS_KEY = "a2ui_operations";

const MAX_CARDS = 10;
const FIELDS_PER_CARD = 3;
/** Rows of a report drawn as cards; a two-column one (a chart's) is a list and holds more. */
const MAX_ROW_CARDS = 20;
const FIELDS_PER_ROW = 6;
const MAX_TEXT = 160;

/**
 * The surface for a turn, or undefined when nothing in it is better drawn than said (a refusal,
 * a knowledge answer, a shipping lookup). One surface per answer, keyed by the answer's id.
 */
export function surfaceForResponse(response: AgentResponse, answerId: string): A2UIOperation[] | undefined {
  const calls = response.toolCalls.filter((c) => c.result.ok && isRecord(c.result.data));
  const record = calls.find((c) => c.tool === "appwithai.record.get");
  const builder = new SurfaceBuilder(`answer-${answerId}`);
  let root: string | undefined;
  if (record !== undefined) {
    const actions = calls.find((c) => c.tool === "appwithai.record.actions");
    root = builder.record(data(record), actions === undefined ? undefined : data(actions));
  } else {
    const first = calls.find((c) => BUILDERS[c.tool] !== undefined);
    if (first !== undefined) root = BUILDERS[first.tool]?.(builder, data(first));
  }
  return root === undefined ? undefined : builder.operations(root);
}

/** ADR-0020: whether an answer has a card layout. When it has, the cards are the answer and its
 *  wording is not drawn; when it has none, the wording is all there is to read. */
export function hasCards(response: AgentResponse | undefined): boolean {
  return response !== undefined && surfaceForResponse(response, "probe") !== undefined;
}

/** The question a pressed button asks — the same words a person could type (ADR-0016). */
export function promptForAction(action: { name: string; context?: Record<string, unknown> }): string | undefined {
  if (action.name === "open_item") {
    const kind = text(action.context?.["kind"]);
    const id = text(action.context?.["id"]);
    return kind === undefined || id === undefined || !REPORTING_KINDS.has(kind) ? undefined : `Open ${kind} ${id}`;
  }
  const entity = text(action.context?.["entity"]);
  if (entity === undefined) return undefined;
  if (action.name === "list_records") return `Show me ${entity}`;
  if (action.name === "list_pending") return `Show my pending ${entity}`;
  if (action.name === "open_record") {
    const id = text(action.context?.["id"]);
    return id === undefined ? undefined : `Open ${entity} ${id}`;
  }
  return undefined;
}

/** What the person's bubble says for a pressed button: the thing's name, never its id. */
export function labelForAction(action: { name: string; context?: Record<string, unknown> }): string | undefined {
  const title = text(action.context?.["title"]);
  const what = text(action.context?.[action.name === "open_item" ? "kind" : "entity"]);
  return title === undefined || what === undefined ? undefined : `Open ${what} ${title}`;
}

const OPEN_BY_ID_RE = /^(open .+?) [0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A question as the person reads it. One that names something by id shows its name, or no id at all. */
export function shownQuestion(content: string, labels: ReadonlyMap<string, string>): string {
  return labels.get(content) ?? content.replace(OPEN_BY_ID_RE, "$1");
}

const RECORD_SCREENS = { edit_record: "edit", send_record: "send", finish_received: "done" } as const;

/** The screen a button opens on one record — its form (ADR-0017), Send or Mark as done (ADR-0021). */
export function recordScreen(
  action: { name: string; context?: Record<string, unknown> },
): { kind: "edit" | "send" | "done"; target: { entity: string; id: string; title?: string } } | undefined {
  if (!Object.hasOwn(RECORD_SCREENS, action.name)) return undefined;
  const kind = RECORD_SCREENS[action.name as keyof typeof RECORD_SCREENS];
  const entity = text(action.context?.["entity"]);
  const id = text(action.context?.["id"]);
  if (entity === undefined || id === undefined) return undefined;
  const title = text(action.context?.["title"]);
  return { kind, target: { entity, id, ...(title === undefined ? {} : { title }) } };
}

/** ADR-0018: the record type a New button adds to, or undefined for any other button. */
export function newTarget(action: { name: string; context?: Record<string, unknown> }): { entity: string } | undefined {
  const entity = text(action.context?.["entity"]);
  return action.name !== "new_record" || entity === undefined ? undefined : { entity };
}

export interface PressTarget {
  entity: string;
  id: string;
  title?: string;
  /** The version the button was drawn at: a record someone else moved since is refused. */
  version: number;
  event: string;
  label: string;
}

/** ADR-0018: the move an action button names, or undefined for any other button. */
export function pressTarget(
  action: { name: string; context?: Record<string, unknown> },
): PressTarget | undefined {
  if (action.name !== "press_action") return undefined;
  const c = action.context ?? {};
  const [entity, id, event, label, title] = ["entity", "id", "event", "label", "title"].map((k) => text(c[k]));
  const version = Number(c["version"]);
  if (entity === undefined || id === undefined || event === undefined || label === undefined
    || !Number.isInteger(version)) return undefined;
  return { entity, id, event, label, version, ...(title === undefined ? {} : { title }) };
}

type Builder = (b: SurfaceBuilder, d: Record<string, unknown>) => string | undefined;

const BUILDERS: Record<string, Builder> = {
  "appwithai.record.search": (b, d) => b.records(d),
  "appwithai.entities.list": (b, d) => b.recordTypes(d),
  "reporting.search": (b, d) => b.reports(d),
  "reporting.report.run": (b, d) => b.rows(d, "Report"),
  "reporting.chart.data": (b, d) => b.rows(d, "Chart"),
  "reporting.dashboard.get": (b, d) => b.dashboard(d),
};

class SurfaceBuilder {
  private readonly components: A2UIComponent[] = [];
  private next = 0;

  constructor(private readonly surfaceId: string) {}

  operations(root: string): A2UIOperation[] {
    // A2UI draws from the component called "root".
    const top = this.components.find((c) => c.id === root);
    if (top !== undefined) top.id = "root";
    for (const c of this.components) {
      if (c["child"] === root) c["child"] = "root";
    }
    return [
      { version: "v0.9", createSurface: { surfaceId: this.surfaceId, catalogId: BASIC_CATALOG_ID } },
      { version: "v0.9", updateComponents: { surfaceId: this.surfaceId, components: this.components } },
    ];
  }

  /** `search_records`: one card per record — its title, status, first fields, and Open. */
  records(d: Record<string, unknown>): string | undefined {
    const entity = text(d["entity"]) ?? "Records";
    const list = Array.isArray(d["records"]) ? d["records"].filter(isRecord) : [];
    const total = typeof d["total"] === "number" ? d["total"] : list.length;
    // ADR-0021: Pending stands beside the list, as its tab does in the application.
    const pending = d["awaiting"] === true;
    const children = [
      this.text(`${pending ? `Pending ${entity}` : entity} · ${total} ${total === 1 ? "record" : "records"}`, "h4"),
      pending ? this.button(`All ${entity}`, { name: "list_records", context: { entity } })
        : this.button("Pending", { name: "list_pending", context: { entity } }),
    ];
    if (list.length === 0) children.push(this.text(pending
      ? `No ${entity} is waiting for you.` : `No ${entity} records you can see match.`, "body"));
    for (const r of list.slice(0, MAX_CARDS)) children.push(this.recordCard(entity, r, pending));
    if (total > Math.min(list.length, MAX_CARDS)) {
      children.push(this.text(`Showing ${Math.min(list.length, MAX_CARDS)} of ${total}.`, "caption"));
    }
    // Offered only where the application lets this person add one (ADR-0018).
    if (d["canCreate"] === true && !pending) {
      children.push(this.button(`New ${entity}`, { name: "new_record", context: { entity } }));
    }
    return this.column(children);
  }

  /** `list_entities`: the record types this person may read, each with Show. */
  recordTypes(d: Record<string, unknown>): string | undefined {
    const list = Array.isArray(d["entities"]) ? d["entities"].filter(isRecord) : [];
    const children = [this.text(`Record types you can see · ${list.length}`, "h4")];
    // ADR-0019: which ones are here is an administrator's choice, off until it is made.
    if (list.length === 0) children.push(this.text("Nothing you can see is in the phone app yet. An administrator chooses what is.", "body"));
    for (const e of list) {
      const name = text(e["name"]);
      if (name === undefined) continue;
      const lines = [this.text(name, "h5")];
      const description = text(e["description"]);
      if (description !== undefined) lines.push(this.text(clip(description), "caption"));
      lines.push(this.button("Show", { name: "list_records", context: { entity: name } }));
      lines.push(this.button("Pending", { name: "list_pending", context: { entity: name } }));
      children.push(this.card(this.column(lines)));
    }
    return this.column(children);
  }

  /** `get_record` (+ `list_actions`): the form's sections, then the buttons this person may press. */
  record(d: Record<string, unknown>, actions: Record<string, unknown> | undefined): string {
    const entity = text(d["entity"]) ?? "Record";
    const fields = isRecord(d["fields"]) ? d["fields"] : {};
    const title = text(d["title"]) ?? text(d["id"]) ?? entity;
    const lines = [this.headline(`${entity} ${title}`, text(d["status"]), "h3")];
    const recordId = text(d["id"]);
    const named = text(d["title"]);
    const about = { entity, ...(named === undefined ? {} : { title: named }) };
    // ADR-0021: why it is on their Pending list, and the button that takes it off.
    const received = this.received(d["received"]);
    if (received.length > 0) {
      lines.push(...received);
      if (recordId !== undefined) {
        lines.push(this.button("Mark as done", { name: "finish_received", context: { ...about, id: recordId } }));
      }
    }
    const sections = Array.isArray(d["sections"]) ? d["sections"].filter(isRecord) : [];
    const placed = sections.length > 0
      ? sections.map((s) => ({ title: text(s["title"]), fields: Array.isArray(s["fields"]) ? s["fields"] : [] }))
      : [{ title: undefined, fields: Object.keys(fields) }];
    for (const section of placed) {
      const shown = section.fields.filter((f): f is string => typeof f === "string" && present(fields[f]));
      if (shown.length === 0) continue;
      lines.push(this.divider());
      if (section.title !== undefined) lines.push(this.text(section.title, "h5"));
      for (const label of shown) lines.push(this.field(label, fields[label]));
    }
    // ADR-0017: Edit opens a form; the application judges the save, as the person. It is left off a
    // record this person may not change, or one in an end state, which nobody can.
    if (recordId !== undefined && d["canEdit"] === true) {
      lines.push(this.button("Edit", { name: "edit_record", context: { ...about, id: recordId } }));
    }
    if (recordId !== undefined && d["canSend"] === true) {
      lines.push(this.button("Send", { name: "send_record", context: { ...about, id: recordId } }));
    }
    const moves = actions !== undefined && Array.isArray(actions["actions"]) ? actions["actions"].filter(isRecord) : [];
    if (moves.length > 0) {
      lines.push(this.divider());
      lines.push(this.text("What you can do next", "h5"));
      // ADR-0018: the application filtered them by role; tapping one asks the person to confirm.
      const version = d["version"];
      for (const m of moves) {
        const label = text(m["label"]);
        const event = text(m["event"]);
        const to = text(m["to"]);
        if (label === undefined) continue;
        if (recordId === undefined || event === undefined || typeof version !== "number") {
          lines.push(this.text(`• ${label}`, "body"));
          continue;
        }
        lines.push(this.button(label, { name: "press_action", context: {
          ...about, id: recordId, version, event, label, ...(to === undefined ? {} : { to }),
        } }));
      }
    }
    return this.card(this.column(lines));
  }

  /** `reporting.search`: the reports, charts and dashboards this person may open. */
  reports(d: Record<string, unknown>): string | undefined {
    const items = Array.isArray(d["items"]) ? d["items"].filter(isRecord) : [];
    const total = typeof d["total"] === "number" ? d["total"] : items.length;
    const heading = { report: "Reports", chart: "Charts", dashboard: "Dashboards" }[text(d["kind"]) ?? ""] ?? "Reports, charts and dashboards";
    const children = [this.text(`${heading} · ${total}`, "h4")];
    if (items.length === 0) children.push(this.text("None in the phone app that you can see. An administrator chooses which are.", "body"));
    for (const item of items.slice(0, MAX_CARDS)) {
      const name = text(item["name"]);
      if (name === undefined) continue;
      const lines = [this.headline(name, text(item["kind"]), "h5")];
      const description = text(item["description"]);
      if (description !== undefined) lines.push(this.text(clip(description), "caption"));
      this.openItem(lines, text(item["kind"]), text(item["id"]), name);
      children.push(this.card(this.column(lines)));
    }
    if (total > Math.min(items.length, MAX_CARDS)) {
      children.push(this.text(`Showing ${Math.min(items.length, MAX_CARDS)} of ${total}. Name what it is about to narrow it down.`, "caption"));
    }
    return this.column(children);
  }

  /**
   * A report's or a chart's rows, as the platform returned them. Two columns (what a chart draws)
   * read as a list; more read as one card per row, led by the first column.
   */
  rows(d: Record<string, unknown>, fallback: string): string {
    const list = Array.isArray(d["rows"]) ? d["rows"].filter(isRecord) : [];
    const total = typeof d["totalRows"] === "number" ? d["totalRows"] : list.length;
    const children = [this.text(`${text(d["name"]) ?? fallback} · ${total} ${total === 1 ? "row" : "rows"}`, "h4")];
    const columns = Object.keys(list[0] ?? {});
    let drawn = 0;
    if (list.length === 0) {
      children.push(this.text("It has no rows you can see.", "body"));
    } else if (columns.length <= 2) {
      const [label = "", value] = columns;
      const lines = value === undefined ? [] : [this.pair(columnName(label), columnName(value), "caption")];
      for (const r of list) lines.push(value === undefined
        ? this.text(cell(r[label]), "body") : this.pair(cell(r[label]), cell(r[value]), "body"));
      children.push(this.card(this.column(lines)));
      drawn = list.length;
    } else {
      const [lead = "", ...rest] = columns;
      for (const r of list.slice(0, MAX_ROW_CARDS)) {
        const lines = [this.text(cell(r[lead]), "h5")];
        for (const c of rest.filter((k) => present(r[k])).slice(0, FIELDS_PER_ROW)) {
          lines.push(this.pair(columnName(c), cell(r[c]), "body"));
        }
        children.push(this.card(this.column(lines)));
        drawn += 1;
      }
    }
    if (total > drawn && drawn > 0) children.push(this.text(`Showing ${drawn} of ${total}.`, "caption"));
    return this.column(children);
  }

  /** A dashboard: what is on it, each opened on its own. */
  dashboard(d: Record<string, unknown>): string {
    const widgets = Array.isArray(d["widgets"]) ? d["widgets"].filter(isRecord) : [];
    const children = [this.text(text(d["name"]) ?? "Dashboard", "h4")];
    const description = text(d["description"]);
    if (description !== undefined) children.push(this.text(clip(description), "caption"));
    for (const w of widgets) {
      const chart = text(w["chartId"]);
      const report = text(w["reportId"]);
      const kind = chart !== undefined ? "chart" : "report";
      const lines = [this.headline(text(w["title"]) ?? columnName(text(w["type"]) ?? kind), kind, "h5")];
      this.openItem(lines, kind, chart ?? report, text(w["title"]));
      children.push(this.card(this.column(lines)));
    }
    if (widgets.length === 0) children.push(this.text("Nothing is on this dashboard yet.", "body"));
    return this.column(children);
  }

  private openItem(lines: string[], kind: string | undefined, id: string | undefined, title?: string): void {
    if (kind === undefined || id === undefined || !REPORTING_KINDS.has(kind)) return;
    lines.push(this.button("Open", { name: "open_item", context: { kind: kind as ReportingKind, id, ...(title === undefined ? {} : { title }) } }));
  }

  private pair(left: string, right: string, variant: "caption" | "body"): string {
    return this.add({ component: "Row", justify: "spaceBetween", align: "center",
      children: [this.text(left, variant), this.text(right, variant)] });
  }

  /** Who sent it, when, and their note, one pair of lines per send. */
  private received(value: unknown): string[] {
    return (Array.isArray(value) ? value.filter(isRecord) : []).flatMap((r) => {
      const from = text(r["from"]);
      if (from === undefined) return [];
      const role = text(r["role"]);
      const at = text(r["at"]);
      const note = text(r["note"]);
      return [
        this.text(`Sent to ${role ?? "you"} by ${from}${at === undefined ? "" : ` · ${display(at)}`}`, "caption"),
        ...(note === undefined ? [] : [this.text(note, "body")]),   // the whole note: it is why the record is here
      ];
    });
  }

  private recordCard(entity: string, r: Record<string, unknown>, pending = false): string {
    const fields = isRecord(r["fields"]) ? r["fields"] : {};
    const title = text(r["title"]);
    const status = text(r["status"]);
    const lines = [this.headline(title ?? entity, status, "h5")];
    if (pending) {
      const received = this.received(r["received"]);
      lines.push(...(received.length > 0 ? received : [this.text("Its status is waiting for you.", "caption")]));
    }
    const shown = Object.entries(fields)
      .filter(([, v]) => present(v) && String(v) !== title && String(v) !== status)
      .slice(0, FIELDS_PER_CARD);
    for (const [label, value] of shown) lines.push(this.field(label, value));
    const id = text(r["id"]);
    if (id !== undefined) {
      lines.push(this.button("Open", {
        name: "open_record", context: { entity, id, ...(title === undefined ? {} : { title }) },
      }));
    }
    return this.card(this.column(lines));
  }

  /** A title with its status beside it. */
  private headline(title: string, status: string | undefined, variant: "h3" | "h5"): string {
    if (status === undefined) return this.text(title, variant);
    return this.add({ component: "Row", justify: "spaceBetween", align: "center",
      children: [this.text(title, variant), this.text(status, "caption")] });
  }

  private field(label: string, value: unknown): string {
    return this.column([this.text(label, "caption"), this.text(clip(display(value)), "body")]);
  }

  private button(label: string, action: SurfaceAction): string {
    return this.add({ component: "Button", variant: "primary", child: this.text(label, "body"),
      action: { event: action } });
  }

  private card(child: string): string {
    return this.add({ component: "Card", child });
  }

  private column(children: string[]): string {
    return this.add({ component: "Column", align: "stretch", children });
  }

  private divider(): string {
    return this.add({ component: "Divider" });
  }

  private text(value: string, variant: "h3" | "h4" | "h5" | "caption" | "body"): string {
    return this.add({ component: "Text", text: value, variant });
  }

  private add(component: Omit<A2UIComponent, "id">): string {
    const id = `c${this.next++}`;
    this.components.push({ id, ...component } as A2UIComponent);
    return id;
  }
}

function data(call: ToolCallRecord): Record<string, unknown> {
  return isRecord(call.result.data) ? call.result.data : {};
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
  if (typeof value === "number") return String(value);
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function present(value: unknown): boolean {
  return value !== null && value !== undefined && value !== "" && typeof value !== "object";
}

/** A report's column, as a query names it (`days_overdue`), in words. */
function columnName(name: string): string {
  const words = name.replace(/_+/g, " ").trim();
  return words === "" ? name : words.charAt(0).toUpperCase() + words.slice(1);
}

function cell(value: unknown): string {
  return present(value) ? clip(display(value)) : "—";
}

/** Dates as a person reads them; everything else as the application sent it. The record card and
 *  the edit form's "Not changed here" list (ADR-0017) both use it, so the two read the same. */
export function display(value: unknown): string {
  const s = String(value);
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) {
    const parsed = Date.parse(s);
    if (!Number.isNaN(parsed)) {
      const iso = new Date(parsed).toISOString();
      return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
    }
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return s;
}

function clip(s: string): string {
  return s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT - 1)}…` : s;
}
