import {
  AppError,
  type ServiceConnector, type ServiceContext, type ServiceOperation, type ServicePrincipal,
} from "@lap/agent-domain";
import type {
  ApplicationDictionary} from "./dictionary.js";
import { SAFE_ID, formSections, projectRecord, type EntityInfo, type FieldInfo, type LifecycleInfo, type ProjectedRecord,
} from "./dictionary.js";
import type { PersonSessions} from "./products.js";
import { unwrap } from "./products.js";
import {
  MAX_CHANGES, editKind, editableField, moveStamps, newField, storedValue, type EditableField, type FormMode,
} from "./editing.js";

/**
 * ADR-0014 — one connector per AppWithAI product, generic over the Application Dictionary.
 *
 * The tool set is fixed and versioned (I-11); what an entity is called and which fields it has
 * comes from the dictionary at call time, read as the person. The operations marked `writes` are the
 * person's own taps — Save, an action button, a new record (ADR-0017, ADR-0018) — and answer only
 * the save route; every operation a tool can name reads.
 * A cold call is four sequential requests (delegate, entities, fields, records), so these
 * operations carry their own 8 s bound (D5); a warm one is a single request.
 */

export const APPWITHAI_SERVICE = "appwithai";
export const REPORTING_SERVICE = "reporting";
export const APPWITHAI_TIMEOUT_MS = 8_000;

const MAX_ROWS = 20;
const MAX_REPORT_ROWS = 50;
/** An action's name as a model writes it; it goes into a request body, never a path. */
const EVENT = /^[A-Za-z][A-Za-z0-9_ -]{0,62}$/;

/** I-7: one AppWithAI deployment answers exactly one tenant. */
function requireTenant(context: ServiceContext, tenantId: string): void {
  if (context.tenantId !== tenantId) {
    throw AppError.of("policy_denied", "this tenant has no AppWithAI deployment", { invariant: "I-7" });
  }
}

function text(args: Record<string, unknown>, key: string, max: number, required: boolean): string | undefined {
  const value = args[key];
  if (value === undefined || value === null || value === "") {
    if (required) throw AppError.of("validation", `${key} is required`);
    return undefined;
  }
  if (typeof value !== "string" || value.length > max) {
    throw AppError.of("validation", `${key} must be text of at most ${max} characters`);
  }
  return value.trim();
}

/** A record or report id goes into a path, so it is held to the shape intelligence allows. */
function id(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  if (typeof value !== "string" || !SAFE_ID.test(value)) {
    throw AppError.of("validation", `${key} must be an id (letters, digits, - and _)`);
  }
  return value;
}

/** What a person opens on the reporting platform, and where each kind is listed. */
const KIND_PATHS = { report: "/reports", chart: "/charts", dashboard: "/dashboards" } as const;
/** The platform's own cap on one kind's matches. */
const SEARCH_LIMIT = 50;

function limitOf(args: Record<string, unknown>, max: number): number {
  const value = args["limit"];
  if (value === undefined) return Math.min(10, max);
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw AppError.of("validation", "limit must be a positive whole number");
  }
  return Math.min(value, max);
}

/** What the record's status is called on its form ("Status", "Stage"). */
function statusLabel(fields: readonly FieldInfo[], lifecycle: LifecycleInfo): string {
  return fields.find((f) => f.is_state_field === true)?.name ?? lifecycle.label ?? "Status";
}

/** The record version the application's optimistic locking compares (`If-Match`). */
function versionOf(record: Record<string, unknown>): number | undefined {
  const v = record["version"];
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : Number.NaN;
  return Number.isInteger(n) && n >= 0 ? n : undefined;
}

/** The lifecycle state `words` name ("Approved", "transfer pending"), by its value or its label. */
function stateNamed(fields: readonly FieldInfo[], words: string): { column: string; value: string } | undefined {
  const key = (t: string): string => t.trim().toLowerCase().replace(/[\s_-]+/g, " ");
  const wanted = key(words);
  for (const field of fields) {
    if (field.is_state_field !== true) continue;
    const option = field.options?.find((o) => key(o.value) === wanted || key(o.label) === wanted);
    if (option !== undefined) return { column: field.column_name, value: option.value };
  }
  return undefined;
}

export class AppWithAIConnector implements ServiceConnector {
  constructor(
    private readonly sessions: PersonSessions,
    private readonly dictionary: ApplicationDictionary,
    private readonly tenantId: string,
  ) {}

  id(): string {
    return APPWITHAI_SERVICE;
  }

  operations(): readonly ServiceOperation[] {
    const op = (opId: string, maxAgeMs: number): ServiceOperation => ({
      id: opId, permission: "appwithai:read", maxAgeMs, timeoutMs: APPWITHAI_TIMEOUT_MS,
    });
    return [
      op("list_entities", 10 * 60_000),
      op("describe_entity", 10 * 60_000),
      op("search_records", 60_000),
      op("get_record", 0),
      op("list_actions", 0),
      // ADR-0017: what the person may change, read fresh; and the save itself, which only a
      // person's Save reaches (the gateway keeps it off the read path a model's tool uses).
      op("edit_form", 0),
      op("new_form", 0),
      op("reference_search", 0),
      ...["update_record", "create_record", "press_action"].map((opId) =>
        ({ ...op(opId, 0), permission: "appwithai:write", writes: true as const })),
    ];
  }

  async execute(operation: string, input: unknown, context: ServiceContext): Promise<unknown> {
    requireTenant(context, this.tenantId);
    const args = (input ?? {}) as Record<string, unknown>;
    const who = context.principal;

    switch (operation) {
      case "list_entities": {
        const entities = await this.dictionary.entities(who);
        return { entities: entities.map((e) => ({ name: e.label, description: e.description })) };
      }
      case "describe_entity": {
        const entity = await this.entity(who, args);
        return { entity: entity.label, fields: await this.dictionary.describe(who, entity) };
      }
      case "search_records": {
        // "patients Mary Johnson", "admissions that are AUTHORIZED": the type and what to look for
        // in one phrase. Only this connector knows the person's record types, so it splits them.
        const { entity, rest } = await this.dictionary.resolveWithRest(who, text(args, "entity", 80, true) ?? "");
        const fields = await this.dictionary.fields(who, entity, "grid");
        const query: Record<string, string> = { limit: String(limitOf(args, MAX_ROWS)) };
        const state = rest === "" ? undefined : stateNamed(fields, rest);
        const search = text(args, "search", 120, false) ?? (rest === "" || state !== undefined ? undefined : rest.slice(0, 120));
        if (state !== undefined) query[state.column] = state.value;
        if (search !== undefined) query["search"] = search;
        if (args["awaiting"] === true) query["awaiting"] = "me";
        const body = await this.sessions.callApp(who, `/bus/${entity.table}`, query);
        const envelope = body as { data?: unknown; meta?: { total?: unknown } } | null;
        const rows = Array.isArray(envelope?.data) ? envelope.data as Record<string, unknown>[] : [];
        const page = rows.slice(0, MAX_ROWS);
        const [refs, mayAdd] = await Promise.all([
          this.dictionary.referenceLabels(who, fields, page), this.mayAdd(who, entity),
        ]);
        return {
          entity: entity.label,
          ...(mayAdd ? { canCreate: true } : {}),
          total: typeof envelope?.meta?.total === "number" ? envelope.meta.total : rows.length,
          records: page.map((row) => withoutUndefinedId(projectRecord(row, fields, refs))),
        };
      }
      case "get_record": {
        const recordId = id(args, "id"); // before any request: it becomes part of a path
        const entity = await this.entity(who, args);
        const row = unwrap(await this.sessions.callApp(who, `/bus/${entity.table}/${recordId}`));
        if (row === null || typeof row !== "object") {
          throw AppError.of("not_found", `${entity.label}: nothing you can see`);
        }
        const fields = await this.dictionary.fields(who, entity, "form");
        const record = row as Record<string, unknown>;
        const [refs, access, lifecycle] = await Promise.all([
          this.dictionary.referenceLabels(who, fields, [record]),
          this.dictionary.access(who, entity), this.dictionary.lifecycle(who, entity),
        ]);
        const projected = projectRecord(record, fields, refs);
        const state = lifecycle.column === undefined ? undefined : record[lifecycle.column];
        const final = typeof state === "string" && lifecycle.terminal.includes(state);
        // The form's fields leave the status off (nobody types it); a reader still needs it.
        const status = projected.status ?? (typeof state === "string" && state !== "" && lifecycle.states.length > 0
          ? await this.stateShown(who, entity, state) : undefined);
        const version = versionOf(record);
        return {
          entity: entity.label,
          ...withoutUndefinedId({ ...projected, id: projected.id ?? recordId }),
          ...(status === undefined ? {} : { status }),
          ...(version === undefined ? {} : { version }),
          ...(access.update && lifecycle.takesChanges && !final ? { canEdit: true } : {}),
          sections: formSections(fields, projected.fields),
        };
      }
      case "list_actions": {
        const recordId = id(args, "id"); // before any request: it becomes part of a path
        const entity = await this.entity(who, args);
        const body = unwrap(await this.sessions.callApp(who, `/bus/${entity.table}/${recordId}/actions`));
        const rows = Array.isArray(body) ? body as Record<string, unknown>[] : [];
        // The moves this person may press from where the record is; `press_action` presses one.
        return {
          entity: entity.label,
          id: recordId,
          actions: rows.flatMap((r) => {
            const event = r["event"];
            if (typeof event !== "string" || !EVENT.test(event)) return [];
            const to = r["to"];
            return [{
              event,
              label: typeof r["label"] === "string" && r["label"] !== "" ? r["label"] : event,
              ...(typeof to === "string" && EVENT.test(to) ? { to } : {}),
            }];
          }),
        };
      }
      case "edit_form": {
        const recordId = id(args, "id"); // before any request: it becomes part of a path
        const entity = await this.entity(who, args);
        const row = unwrap(await this.sessions.callApp(who, `/bus/${entity.table}/${recordId}`));
        if (row === null || typeof row !== "object") {
          throw AppError.of("not_found", `${entity.label}: nothing you can see`);
        }
        const record = row as Record<string, unknown>;
        const fields = await this.dictionary.fields(who, entity, "form");
        const lifecycle = await this.dictionary.lifecycle(who, entity);
        const stamped = moveStamps(fields, lifecycle);
        const refs = await this.dictionary.referenceLabels(who, fields, [record]);
        const editable = fields.flatMap((f) => {
          const kind = editKind(f, stamped);
          // The record's own key column (`<entity>_id`, holding its id) is not a field to edit.
          const own = record[f.column_name] !== undefined && record[f.column_name] === record["id"];
          return kind === undefined || own || !(f.column_name in record)
            ? [] : [editableField(f, kind, record[f.column_name], refs)];
        });
        const labels = new Set(editable.map((f) => f.label));
        const projected = projectRecord(record, fields, refs);
        const stored = lifecycle.column === undefined ? undefined : record[lifecycle.column];
        const status = projected.status !== undefined
          ? { label: statusLabel(fields, lifecycle), value: projected.status }
          : typeof stored === "string" && stored !== ""
            ? { label: statusLabel(fields, lifecycle), value: await this.stateShown(who, entity, stored) }
            : undefined;
        return {
          entity: entity.label,
          id: recordId,
          ...(projected.title === undefined ? {} : { title: projected.title }),
          version: versionOf(record),
          fields: editable,
          // The status first: where the record stands, moved only by its buttons.
          fixed: [
            ...(status === undefined ? [] : [status]),
            ...Object.entries(projected.fields)
              .filter(([label]) => !labels.has(label) && label !== status?.label)
              .map(([label, value]) => ({ label, value })),
          ],
        };
      }
      case "update_record": {
        const recordId = id(args, "id"); // before any request: it becomes part of a path
        const version = args["version"];
        if (typeof version !== "number" || !Number.isInteger(version) || version < 0) {
          throw AppError.of("validation", "version must be the record version the form was opened at");
        }
        const entries = namedValues(args["changes"], "changes");
        if (entries.length === 0) throw AppError.of("validation", "There is nothing to save.");
        const entity = await this.entity(who, args);
        const body = await this.stored(who, entity, entries, "edit");
        const saved = unwrap(await this.sessions.patchApp(who, `/bus/${entity.table}/${recordId}`, body, version));
        const record = (saved !== null && typeof saved === "object" ? saved : {}) as Record<string, unknown>;
        const label = record["_label"];
        return {
          entity: entity.label,
          id: recordId,
          ...(typeof label === "string" && label !== "" ? { title: label } : {}),
          version: versionOf(record) ?? version + 1,
          saved: entries.map(([l]) => l),
        };
      }
      case "new_form": {
        const entity = await this.entity(who, args);
        if (!await this.mayAdd(who, entity)) {
          throw AppError.of("policy_denied", `You cannot add ${entity.label} records in the application.`);
        }
        const fields = await this.dictionary.fields(who, entity, "form");
        const stamped = moveStamps(fields, await this.dictionary.lifecycle(who, entity));
        return {
          entity: entity.label,
          fields: fields.flatMap((f): EditableField[] => {
            const kind = editKind(f, stamped, "new");
            return kind === undefined || f.column_name === ownKey(entity) ? [] : [newField(f, kind)];
          }),
        };
      }
      case "create_record": {
        const entries = namedValues(args["values"], "values");
        const entity = await this.entity(who, args);
        const body = await this.stored(who, entity, entries, "new");
        const saved = unwrap(await this.sessions.createApp(who, `/bus/${entity.table}`, body));
        const record = (saved !== null && typeof saved === "object" ? saved : {}) as Record<string, unknown>;
        const recordId = record["id"];
        if (typeof recordId !== "string" || !SAFE_ID.test(recordId)) {
          throw AppError.of("unavailable", "The application did not say which record it added.", { invariant: "I-9" });
        }
        const label = record["_label"];
        return {
          entity: entity.label,
          id: recordId,
          ...(typeof label === "string" && label !== "" ? { title: label } : {}),
        };
      }
      case "reference_search": {
        const label = text(args, "field", 120, true) ?? "";
        const search = text(args, "search", 120, false);
        const entity = await this.entity(who, args);
        const field = (await this.dictionary.fields(who, entity, "form")).find((f) => f.name === label);
        if (field === undefined || editKind(field, new Set(), "new") !== "reference") {
          throw AppError.of("validation", `${label.slice(0, 60)} is not chosen from a list`);
        }
        // Read as the person: what they may not see is not offered (I-7).
        const body = await this.sessions.callApp(who, `/bus/${field.ref_table_name}`, {
          limit: String(MAX_ROWS), ...(search === undefined ? {} : { search }),
        }).catch((e: unknown) => {
          // Said of the field, not of a path: a role that adds records may still not see every type
          // they point at, and then the application would refuse the record from them as well.
          const error = AppError.from(e);
          throw error.kind === "not_found"
            ? AppError.of("not_found", `Your role does not let you see any ${field.name} records, so none can be chosen here.`)
            : error;
        });
        const envelope = body as { data?: unknown; meta?: { total?: unknown } } | null;
        const rows = Array.isArray(envelope?.data) ? envelope.data as Record<string, unknown>[] : [];
        return {
          choices: rows.slice(0, MAX_ROWS).flatMap((r) =>
            typeof r["id"] === "string" && typeof r["_label"] === "string" && r["_label"] !== ""
              ? [{ value: r["id"], label: r["_label"] }] : []),
          total: typeof envelope?.meta?.total === "number" ? envelope.meta.total : rows.length,
        };
      }
      case "press_action": {
        const recordId = id(args, "id"); // before any request: it becomes part of a path
        const version = args["version"];
        if (typeof version !== "number" || !Number.isInteger(version) || version < 0) {
          throw AppError.of("validation", "version must be the record version the button was shown at");
        }
        const event = args["event"];
        if (typeof event !== "string" || !EVENT.test(event)) {
          throw AppError.of("validation", "event must name one of the record's actions");
        }
        const entity = await this.entity(who, args);
        const moved = unwrap(await this.sessions.moveApp(
          who, `/bus/${entity.table}/${recordId}/transition`, { event }, version));
        const record = (moved !== null && typeof moved === "object" ? moved : {}) as Record<string, unknown>;
        const label = record["_label"];
        return {
          entity: entity.label,
          id: recordId,
          ...(typeof label === "string" && label !== "" ? { title: label } : {}),
          version: versionOf(record) ?? version + 1,
        };
      }
      default:
        throw AppError.of("not_found", `Unsupported operation: ${operation}`);
    }
  }

  /** What the person typed, by label, as the application's own columns (validated before any write). */
  private async stored(
    who: ServicePrincipal | undefined, entity: EntityInfo, entries: readonly [string, unknown][], mode: FormMode,
  ): Promise<Record<string, unknown>> {
    const fields = await this.dictionary.fields(who, entity, "form");
    const stamped = moveStamps(fields, await this.dictionary.lifecycle(who, entity));
    const body: Record<string, unknown> = {};
    for (const [label, typed] of entries) {
      const field = fields.find((f) => f.name === label);
      const kind = field === undefined ? undefined : editKind(field, stamped, mode);
      if (field === undefined || kind === undefined || field.column_name === ownKey(entity)) {
        throw AppError.of("validation", `${label.slice(0, 60)} cannot be ${mode === "new" ? "set" : "changed"} here`);
      }
      body[field.column_name] = storedValue(field, kind, typed);
    }
    return body;
  }

  /** Whether the phone offers this person a new record of this type. */
  private async mayAdd(who: ServicePrincipal | undefined, entity: EntityInfo): Promise<boolean> {
    const [access, lifecycle] = await Promise.all([
      this.dictionary.access(who, entity), this.dictionary.lifecycle(who, entity),
    ]);
    return access.create && lifecycle.takesNew;
  }

  /** A state as the list shows it: the option label the grid's status field carries, else the value. */
  private async stateShown(who: ServicePrincipal | undefined, entity: EntityInfo, value: string): Promise<string> {
    const grid = await this.dictionary.fields(who, entity, "grid").catch(() => [] as FieldInfo[]);
    const option = grid.find((f) => f.is_state_field === true)?.options?.find((o) => o.value === value);
    return option?.label ?? value;
  }

  /** Validated before any request; resolved against *this person's* entities only. */
  private async entity(who: ServicePrincipal | undefined, args: Record<string, unknown>): Promise<EntityInfo> {
    return this.dictionary.resolve(who, text(args, "entity", 80, true) ?? "");
  }
}

/** The record's own key column (`<entity>_id`), which holds its id and is never typed. */
const ownKey = (entity: EntityInfo): string => `${entity.table.replace(/^bus_/, "")}_id`;

/** Values by field label, bounded. */
function namedValues(value: unknown, name: string): [string, unknown][] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw AppError.of("validation", `${name} must name fields by their labels`);
  }
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > MAX_CHANGES) throw AppError.of("validation", `at most ${MAX_CHANGES} fields at once`);
  return entries;
}

export class ReportingConnector implements ServiceConnector {
  constructor(
    private readonly sessions: PersonSessions,
    private readonly tenantId: string,
  ) {}

  id(): string {
    return REPORTING_SERVICE;
  }

  operations(): readonly ServiceOperation[] {
    const op = (opId: string): ServiceOperation => ({
      id: opId, permission: "reporting:read", maxAgeMs: 5 * 60_000, timeoutMs: APPWITHAI_TIMEOUT_MS,
    });
    return [op("search"), op("run_report"), op("chart_data"), op("get_dashboard")];
  }

  async execute(operation: string, input: unknown, context: ServiceContext): Promise<unknown> {
    requireTenant(context, this.tenantId);
    const args = (input ?? {}) as Record<string, unknown>;
    const who = context.principal;

    switch (operation) {
      case "search": {
        const kind = text(args, "kind", 20, false);
        if (kind !== undefined && !Object.hasOwn(KIND_PATHS, kind)) {
          throw AppError.of("validation", "kind must be report, chart or dashboard");
        }
        const query = text(args, "query", 120, false);
        const path = query === undefined ? KIND_PATHS[(kind ?? "report") as keyof typeof KIND_PATHS] : undefined;
        let found: Record<string, unknown>[];
        let total: number;
        if (path !== undefined) {
          const page = await this.sessions.callReport(who, path, { page: "0", pageSize: String(MAX_ROWS) }) as
            { data?: { items?: unknown; meta?: { total?: unknown } } } | null;
          found = (Array.isArray(page?.data?.items) ? page.data.items as Record<string, unknown>[] : [])
            .map((i) => ({ ...i, kind: kind ?? "report" }));
          total = typeof page?.data?.meta?.total === "number" ? page.data.meta.total : found.length;
        } else {
          // The platform matches the text as typed, so "beds" would miss "BED occupancy". It caps each
          // kind at SEARCH_LIMIT, so the kind asked for is picked out here and never crowded out.
          const q = (query ?? "").replace(/([^s])s$/i, "$1");
          const body = await this.sessions.callReport(who, "/search", { q, limit: String(SEARCH_LIMIT) }) as
            { items?: unknown } | null;
          found = (Array.isArray(body?.items) ? body.items as Record<string, unknown>[] : [])
            .filter((i) => kind === undefined ? Object.hasOwn(KIND_PATHS, String(i["kind"])) : i["kind"] === kind);
          total = found.length;
        }
        // Names and ids only: a saved report's SQL and layout stay in the platform.
        return {
          ...(kind === undefined ? {} : { kind }), total,
          items: found.slice(0, MAX_ROWS).flatMap((i) => typeof i["id"] === "string" ? [{
            kind: String(i["kind"] ?? ""), id: i["id"], name: String(i["name"] ?? ""),
            ...(typeof i["description"] === "string" ? { description: i["description"] } : {}),
          }] : []),
        };
      }
      case "run_report": {
        const reportId = id(args, "reportId");
        const [name, rows] = await Promise.all([
          this.nameOf(who, `/reports/${reportId}`),
          this.sessions.callReport(who, `/reports/${reportId}/data`, { page: "0", pageSize: String(MAX_REPORT_ROWS) }),
        ]);
        return { ...(name === undefined ? {} : { name }), ...rowsOf(rows) };
      }
      case "chart_data": {
        const chartId = id(args, "chartId");
        const [name, rows] = await Promise.all([
          this.nameOf(who, `/charts/${chartId}`),
          this.sessions.callReport(who, `/charts/${chartId}/data`, { pageSize: String(MAX_REPORT_ROWS) }),
        ]);
        return { ...(name === undefined ? {} : { name }), ...rowsOf(rows) };
      }
      case "get_dashboard": {
        const dashboardId = id(args, "dashboardId");
        // The layout row (`/dashboards/:id`) carries the name; its widgets are a separate list
        // (`/dashboards/:id/widgets` → `{ items }`), each naming the chart or report it draws.
        const body = unwrap(await this.sessions.callReport(who, `/dashboards/${dashboardId}`)) as
          Record<string, unknown> | null;
        const listed = unwrap(await this.sessions.callReport(who, `/dashboards/${dashboardId}/widgets`)) as
          { items?: unknown } | null;
        const widgets = Array.isArray(listed?.items) ? listed.items as Record<string, unknown>[] : [];
        // A widget is drawn under its own title, else under the name of what it draws.
        const titles = await Promise.all(widgets.slice(0, MAX_WIDGETS).map(async (w) => {
          const own = widgetTitle(w["widget_config"]);
          if (own !== undefined) return own;
          const [kind, target] = typeof w["chart_id"] === "string" ? ["charts", w["chart_id"]] as const
            : ["reports", w["report_id"]] as const;
          return typeof target === "string" && SAFE_ID.test(target) ? this.nameOf(who, `/${kind}/${target}`) : undefined;
        }));
        return {
          name: String(body?.["name"] ?? ""),
          ...(typeof body?.["description"] === "string" ? { description: body["description"] } : {}),
          widgets: widgets.slice(0, MAX_WIDGETS).map((w, i) => {
            const title = titles[i];
            return {
              type: String(w["widget_type"] ?? ""),
              ...(title === undefined ? {} : { title }),
              ...(typeof w["chart_id"] === "string" ? { chartId: w["chart_id"] } : {}),
              ...(typeof w["report_id"] === "string" ? { reportId: w["report_id"] } : {}),
            };
          }),
        };
      }
      default:
        throw AppError.of("not_found", `Unsupported operation: ${operation}`);
    }
  }

  /** What the platform calls it; a name that cannot be read is left off, the rows still answer. */
  private async nameOf(who: ServicePrincipal | undefined, path: string): Promise<string | undefined> {
    const found = await this.sessions.callReport(who, path).then(unwrap, () => undefined) as { name?: unknown } | undefined;
    return typeof found?.name === "string" && found.name !== "" ? found.name.slice(0, 200) : undefined;
  }
}

const MAX_WIDGETS = 40;

/** `widget_config` is stored as JSON text (sometimes already parsed); a title is optional. */
function widgetTitle(config: unknown): string | undefined {
  let parsed: unknown = config;
  if (typeof config === "string") {
    try {
      parsed = JSON.parse(config) as unknown;
    } catch {
      return undefined;
    }
  }
  const title = (parsed as { title?: unknown } | null)?.title;
  return typeof title === "string" && title !== "" ? title.slice(0, 200) : undefined;
}

/** A report's or chart's rows, bounded: the answer cites them, it does not page through them. */
function rowsOf(body: unknown): Record<string, unknown> {
  const data = unwrap(body) as { rows?: unknown; totalRows?: unknown } | null;
  const rows = Array.isArray(data?.rows) ? data.rows as Record<string, unknown>[] : [];
  return {
    rows: rows.slice(0, MAX_REPORT_ROWS),
    totalRows: typeof data?.totalRows === "number" ? data.totalRows : rows.length,
    truncated: rows.length > MAX_REPORT_ROWS
      || (typeof data?.totalRows === "number" && data.totalRows > MAX_REPORT_ROWS),
  };
}

/** `exactOptionalPropertyTypes`: an id the application did not send is left out, not `undefined`. */
function withoutUndefinedId(record: ProjectedRecord): Omit<ProjectedRecord, "id"> & { id?: string } {
  const { id: recordId, ...rest } = record;
  return recordId === undefined ? rest : { id: recordId, ...rest };
}
