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
  /** ADR-0017: opens the edit form for this record — a screen, not a question. */
  | { name: "edit_record"; context: { entity: string; id: string; title?: string } };

/** The v0.9 basic catalog — resolved inside the renderer, never fetched (I-13). */
export const BASIC_CATALOG_ID = "https://a2ui.org/specification/v0_9/basic_catalog.json";
/** The AG-UI activity type CopilotKit's A2UI renderer draws. */
export const A2UI_ACTIVITY_TYPE = "a2ui-surface";
/** The key CopilotKit's renderer reads the operations from. */
export const A2UI_OPERATIONS_KEY = "a2ui_operations";

const MAX_CARDS = 10;
const FIELDS_PER_CARD = 3;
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

/** The question a pressed button asks — the same words a person could type (ADR-0016). */
export function promptForAction(action: { name: string; context?: Record<string, unknown> }): string | undefined {
  const entity = text(action.context?.["entity"]);
  if (entity === undefined) return undefined;
  if (action.name === "list_records") return `Show me ${entity}`;
  if (action.name === "open_record") {
    const id = text(action.context?.["id"]);
    return id === undefined ? undefined : `Open ${entity} ${id}`;
  }
  return undefined;
}

/** ADR-0017: the record an Edit button names, or undefined for any other button. */
export function editTarget(
  action: { name: string; context?: Record<string, unknown> },
): { entity: string; id: string; title?: string } | undefined {
  if (action.name !== "edit_record") return undefined;
  const entity = text(action.context?.["entity"]);
  const id = text(action.context?.["id"]);
  if (entity === undefined || id === undefined) return undefined;
  const title = text(action.context?.["title"]);
  return { entity, id, ...(title === undefined ? {} : { title }) };
}

type Builder = (b: SurfaceBuilder, d: Record<string, unknown>) => string | undefined;

const BUILDERS: Record<string, Builder> = {
  "appwithai.record.search": (b, d) => b.records(d),
  "appwithai.entities.list": (b, d) => b.recordTypes(d),
  "reporting.search": (b, d) => b.reports(d),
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
    const children = [this.text(`${entity} · ${total} ${total === 1 ? "record" : "records"}`, "h4")];
    if (list.length === 0) children.push(this.text(`No ${entity} records you can see match.`, "body"));
    for (const r of list.slice(0, MAX_CARDS)) children.push(this.recordCard(entity, r));
    if (total > Math.min(list.length, MAX_CARDS)) {
      children.push(this.text(`Showing ${Math.min(list.length, MAX_CARDS)} of ${total}.`, "caption"));
    }
    return this.column(children);
  }

  /** `list_entities`: the record types this person may read, each with Show. */
  recordTypes(d: Record<string, unknown>): string | undefined {
    const list = Array.isArray(d["entities"]) ? d["entities"].filter(isRecord) : [];
    const children = [this.text(`Record types you can see · ${list.length}`, "h4")];
    for (const e of list) {
      const name = text(e["name"]);
      if (name === undefined) continue;
      const lines = [this.text(name, "h5")];
      const description = text(e["description"]);
      if (description !== undefined) lines.push(this.text(clip(description), "caption"));
      lines.push(this.button("Show", { name: "list_records", context: { entity: name } }));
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
    // ADR-0017: Edit opens a form; the application judges the save, as the person.
    const recordId = text(d["id"]);
    if (recordId !== undefined) {
      const named = text(d["title"]);
      lines.push(this.button("Edit", {
        name: "edit_record", context: { entity, id: recordId, ...(named === undefined ? {} : { title: named }) },
      }));
    }
    const moves = actions !== undefined && Array.isArray(actions["actions"]) ? actions["actions"].filter(isRecord) : [];
    if (moves.length > 0) {
      lines.push(this.divider());
      lines.push(this.text("What you can do next", "h5"));
      // D1 (ADR-0014): listed, never pressed from here — the application filtered them by role.
      for (const m of moves) {
        const label = text(m["label"]);
        if (label !== undefined) lines.push(this.text(`• ${label}`, "body"));
      }
      lines.push(this.text("Press it in the application.", "caption"));
    }
    return this.card(this.column(lines));
  }

  /** `reporting.search`: the reports, charts and dashboards this person may open. */
  reports(d: Record<string, unknown>): string | undefined {
    const items = Array.isArray(d["items"]) ? d["items"].filter(isRecord) : [];
    const children = [this.text(`Reports · ${items.length}`, "h4")];
    for (const item of items.slice(0, MAX_CARDS)) {
      const name = text(item["name"]);
      if (name === undefined) continue;
      const lines = [this.headline(name, text(item["kind"]), "h5")];
      const description = text(item["description"]);
      if (description !== undefined) lines.push(this.text(clip(description), "caption"));
      children.push(this.card(this.column(lines)));
    }
    return this.column(children);
  }

  private recordCard(entity: string, r: Record<string, unknown>): string {
    const fields = isRecord(r["fields"]) ? r["fields"] : {};
    const title = text(r["title"]);
    const status = text(r["status"]);
    const lines = [this.headline(title ?? entity, status, "h5")];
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
