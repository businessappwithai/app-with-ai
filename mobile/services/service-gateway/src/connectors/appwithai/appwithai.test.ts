import { describe, expect, it } from "vitest";
import { type DataRequest, type ServicePrincipal } from "@lap/agent-domain";
import { TEST_AGENT, TEST_TENANT } from "@lap/agent-domain/testing";
import { nullLogger, type Clock } from "@lap/shared-kernel";
import { createServiceRegistry, loadAppWithAIConfig } from "../../registry.js";
import { ApplicationDictionary, obscureValue, projectRecord, type EntityInfo } from "./dictionary.js";
import { hmacSha256, signStatement, toBase64Url, type AppWithAIConfig } from "./products.js";

const MOBILE = "mobile-secret-0123456789abcdef0123456789";
const CHAT = "chat-secret-0123456789abcdef01234567890";
const ADA: ServicePrincipal = { subjectId: "sub-ada", email: "ada@example.com" };

/**
 * A protocol-faithful fake of the generated backend and the reporting platform: the paths, the
 * envelopes and the refusals the real ones give (bus.controller, sys.controller, reporting api).
 */
class FakeProducts {
  delegations: { app: string[]; report: { sub: string; roles: unknown; channel: unknown }[] } = { app: [], report: [] };
  requests: string[] = [];
  /** People the application knows, by e-mail; `false` = deactivated. */
  people = new Map<string, boolean>([["ada@example.com", true], ["gone@example.com", false]]);
  validCookies = new Set<string>();
  shippingKeySeen = false;
  /** ADR-0019: the record types switched on for the phone; the application lists no others. */
  onPhone: string[] = ["bus_fee_invoice", "bus_account"];
  /** The person's roles do not admit the referenced table. */
  accountsRefused = false;
  failNext: number | undefined;
  /** ADR-0017: the form's fields and the record, when a test edits. */
  formFields: unknown[] | undefined;
  meta: unknown;
  /** The record is in an end state: the application locks it (409 RECORD_FINAL). */
  final = false;
  record: Record<string, unknown> = { ...INVOICE };
  patches: { ifMatch: string | null; body: unknown }[] = [];
  /** ADR-0018: records added, moves pressed, and how the application answers them. */
  posts: { path: string; ifMatch: string | null; body: unknown }[] = [];
  refusePost: { status: number; body: unknown } | undefined;
  /** ADR-0021: what was sent to this person; undefined: an application with no such route. */
  received: unknown[] | undefined;
  /** `GET /me/permissions` → `access`; undefined: the application does not answer it. */
  access: { isMaster: boolean; grants: string[]; restricted: string[] } | undefined;

  readonly fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const u = new URL(url);
    const headers = new Headers(init.headers);
    if (headers.get("authorization") !== null) this.shippingKeySeen = true;
    this.requests.push(`${init.method ?? "GET"} ${u.host}${u.pathname}${u.search}`);
    if (this.failNext !== undefined) {
      const status = this.failNext;
      this.failNext = undefined;
      return json(status, { error: "scripted" });
    }
    const isApp = u.host === "app.test";
    const path = u.pathname.replace(/^\/api/, "");

    if (path === "/chat/delegate" && init.method === "POST") {
      const { assertion } = JSON.parse(String(init.body)) as { assertion: string };
      const [body = "", mac = ""] = assertion.split(".");
      const claims = JSON.parse(Buffer.from(body ?? "", "base64url").toString()) as
        { aud: string; sub: string; roles?: unknown; channel?: unknown };
      const expected = isApp ? { aud: "app-delegate", secret: MOBILE } : { aud: "report-delegate", secret: CHAT };
      const genuine = toBase64Url(await hmacSha256(expected.secret, body)) === mac;
      if (!genuine || claims.aud !== expected.aud) return json(401, { error: "bad assertion" });
      if (isApp) {
        if (this.people.get(claims.sub) !== true) return json(403, { error: "no active account" });
        this.delegations.app.push(claims.sub);
      } else {
        this.delegations.report.push({ sub: claims.sub, roles: claims.roles, channel: claims.channel });
      }
      const cookie = `${isApp ? "crm_app" : "ers"}.session_token=${claims.sub}-${this.validCookies.size}`;
      this.validCookies.add(cookie);
      return json(200, { success: true, setCookie: [`${cookie}; Path=/; HttpOnly`], expiresAt: 4_102_444_800_000 });
    }

    const cookie = headers.get("cookie") ?? "";
    if (!this.validCookies.has(cookie)) return json(401, { error: "signed out" });

    if (isApp) {
      if (headers.get("x-chat-bridge") === null) return json(403, { code: "CHAT_ONLY" });
      if (path === "/me") return json(200, { data: { email: "ada@example.com", name: "Ada", sysRoles: ["Sales Manager"] } });
      if (path === "/sys/tables") {
        return json(200, { data: [
          { table_name: "bus_fee_invoice", name: "Fee Invoice", description: "An invoice for fees" },
          { table_name: "bus_account", name: "Account", description: "" },
        ].filter((t) => this.onPhone.includes(t.table_name)) });
      }
      if (path === "/bus/bus_fee_invoice/meta" && this.meta !== undefined) return json(200, this.meta);
      if (path === "/bus/bus_fee_invoice/fields/form" && this.formFields !== undefined) {
        return json(200, { data: this.formFields });
      }
      if (path === "/bus/bus_fee_invoice/fields/grid" || path === "/bus/bus_fee_invoice/fields/form") {
        return json(200, { data: FIELDS });
      }
      // The generated bus.controller's PATCH: If-Match, then the dictionary's validation.
      if (path === "/bus/bus_fee_invoice/inv-1" && init.method === "PATCH") {
        const ifMatch = headers.get("if-match");
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        this.patches.push({ ifMatch, body });
        if (this.final) {
          return json(409, { statusCode: 409, message: "This record is final and cannot be changed.",
            details: { code: "RECORD_FINAL" } });
        }
        if (ifMatch !== `"${String(this.record["version"])}"`) {
          return json(409, { statusCode: 409, message: "This record was changed by someone else after you opened it.",
            details: { code: "VERSION_CONFLICT" } });
        }
        if (body["invoice_no"] === "") {
          return json(400, { statusCode: 400, message: "Validation failed",
            details: { code: "VALIDATION_FAILED" }, errors: ["Field 'Invoice No' (invoice_no) is required"] });
        }
        this.record = { ...this.record, ...body, version: Number(this.record["version"]) + 1 };
        return json(200, this.record);
      }
      if (path === "/me/permissions" && this.access !== undefined) return json(200, { data: { access: this.access } });
      if (this.received !== undefined && path.startsWith("/bus/bus_fee_invoice/inv-1/")) {
        if (path.endsWith("/received")) return json(200, { data: this.received });
        if (path.endsWith("/recipients")) {
          return json(200, { data: [{ id: "u-2", name: "Bob", email: "bob@example.com", roles: ["Sales Manager"] }], more: true,
            roles: [{ key: "sales_manager", name: "Sales Manager", people: 2 }] });
        }
        if (init.method === "POST" && /\/(send|received\/done)$/.test(path)) {
          this.posts.push({ path, ifMatch: headers.get("if-match"), body: JSON.parse(String(init.body)) });
          if (this.refusePost !== undefined) return json(this.refusePost.status, this.refusePost.body);
          return path.endsWith("/send") ? json(201, { sentTo: { id: "u-2", name: "Bob" } }) : json(200, { done: 1 });
        }
      }
      if (init.method === "POST" && /^\/bus\/bus_fee_invoice(\/inv-1\/transition)?$/.test(path)) {
        this.posts.push({ path, ifMatch: headers.get("if-match"), body: JSON.parse(String(init.body)) });
        if (this.refusePost !== undefined) return json(this.refusePost.status, this.refusePost.body);
        return path.endsWith("/transition")
          ? json(200, { ...this.record, status: "approved", version: 4, lifecycle: {} })
          : json(201, { id: "inv-2", _label: "INV-002", version: 1 });
      }
      if (path === "/bus/bus_fee_invoice") {
        return json(200, { data: [u.searchParams.get("awaiting") === "me"
          ? { ...INVOICE, _received: this.received ?? [] } : INVOICE], meta: { total: 1 } });
      }
      if (path === "/bus/bus_fee_invoice/inv-1") return json(200, { data: this.record });
      // The referenced table, read as the person: the grid names references from its `_label`.
      if (path === "/bus/bus_account") {
        if (this.accountsRefused) return json(403, { code: "FORBIDDEN" });
        return json(200, { data: [{ id: "acc-9", _label: "Acme Ltd" }], meta: { total: 1 } });
      }
      if (path === "/bus/bus_fee_invoice/inv-1/actions") {
        return json(200, { data: [{ event: "approve", label: "Approved", to: "approved" }] });
      }
      return json(404, { error: "not found" });
    }

    if (path === "/search") {
      return json(200, { success: true, items: [{ kind: "report", id: "rep-1", name: "Open invoices", sql: "SELECT secret" }] });
    }
    if (path === "/reports/rep-1") return json(200, { success: true, data: { id: "rep-1", name: "Open invoices" } });
    if (path === "/reports/rep-1/data") {
      const rows = Array.from({ length: 60 }, (_, i) => ({ n: i }));
      return json(200, { success: true, data: { rows, totalRows: 75, pageIndex: 0, pageSize: 50 } });
    }
    if (path === "/dashboards") {
      return json(200, { success: true, data: { items: [{ id: "dash-1", name: "Sales", description: null, layout_config: "{}" }], meta: { total: 31 } } });
    }
    if (path === "/dashboards/dash-1") return json(200, { success: true, data: { name: "Sales", layout_config: "{}" } });
    if (path === "/dashboards/dash-1/widgets") {
      return json(200, { success: true, data: { items: [
        { widget_type: "chart", chart_id: "ch-1", report_id: null, widget_config: JSON.stringify({ title: "Pipeline" }) },
      ] } });
    }
    return json(404, { success: false });
  };
}

const FIELDS = [
  { name: "Status", column_name: "status", is_state_field: true, seq_no: 20, group_name: "Billing",
    options: [{ value: "draft", label: "Draft" }, { value: "approved", label: "Approved" }] },
  { name: "Invoice No", column_name: "invoice_no", is_identifier: true, is_mandatory: true, seq_no: 10,
    group_name: "Billing" },
  { name: "Card", column_name: "card_number", obscure_type: "904", seq_no: 30, group_name: "Payment" },
  { name: "PIN", column_name: "pin", is_encrypted: true, seq_no: 40, group_name: "Payment" },
  { name: "Account", column_name: "account_id", ref_table_name: "bus_account", seq_no: 50,
    group_name: "Billing" },
  { name: "Fee Invoice", column_name: "fee_invoice_id", seq_no: 90 },
  { name: "Hidden", column_name: "internal_note", seq_no: 5, is_displayed: false, is_displayed_grid: false },
  { name: "Version", column_name: "version" },
];
const INVOICE = {
  id: "inv-1", version: 3, invoice_no: "INV-001", status: "draft", card_number: "4111111111111111",
  pin: "1234", account_id: "acc-9", fee_invoice_id: "inv-1", internal_note: "not a displayed field",
  _label: "INV-001",
};

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const CONFIG: AppWithAIConfig = {
  appUrl: "http://app.test", reportUrl: "http://report.test", tenantId: TEST_TENANT,
  mobileBridgeSecret: MOBILE, chatBridgeSecret: CHAT,
};

function setup(config: AppWithAIConfig = CONFIG, clock?: Clock) {
  const fake = new FakeProducts();
  const gateway = createServiceRegistry({
    logger: nullLogger, appwithai: config, fetchImpl: fake.fetch, shippingApiKey: "SHIPPING-KEY",
    ...(clock === undefined ? {} : { clock }),
  });
  const call = (service: string, operation: string, args: Record<string, unknown> = {},
    principal: ServicePrincipal | undefined = ADA, tenantId = TEST_TENANT, writes = false) => {
    const request: DataRequest = { tenantId, agentId: TEST_AGENT, service, operation, arguments: args };
    return gateway.registry.call(request, {
      tenantId, agentId: TEST_AGENT, http: gateway.httpFor(service), ...(writes ? { writes } : {}),
      ...(principal === undefined ? {} : { principal }),
    });
  };
  return { fake, gateway, call };
}

describe("statement signing (F4)", () => {
  it("matches a statement intelligence's verifyStatement accepts, byte for byte", async () => {
    // Signed here with jti fixed, then verified by app-with-ai intelligence/src/server/signing.ts
    // (verifyStatement → the claims; under another secret → null). Re-pin only after re-verifying.
    const signed = await signStatement("fixture-secret-0123456789abcdef0123456789", {
      aud: "report-delegate", sub: "ada@example.com", name: "Ada", roles: ["Sales Manager"], admin: false,
    }, 60, 4_102_444_800_000 - 60_000, "fixture-jti-0001");
    expect(signed).toBe(
      "eyJhdWQiOiJyZXBvcnQtZGVsZWdhdGUiLCJzdWIiOiJhZGFAZXhhbXBsZS5jb20iLCJuYW1lIjoiQWRhIiwicm9sZXMiOlsiU2FsZXMgTWFuYWdlciJdLCJhZG1pbiI6ZmFsc2UsImV4cCI6NDEwMjQ0NDgwMCwianRpIjoiZml4dHVyZS1qdGktMDAwMSJ9" +
      ".BSxnThvR36uY-M0FaTdBrKuTTjG24FjyF5rPUviTIMM",
    );
  });
});

describe("createServiceRegistry (F2, F6)", () => {
  it("registers neither AppWithAI connector without configuration", () => {
    const gateway = createServiceRegistry({ logger: nullLogger });
    expect(gateway.connectors).toEqual(["shipping"]);
  });

  it("registers both with configuration, and reporting only with its secret", () => {
    expect(setup().gateway.connectors).toEqual(["appwithai", "reporting"]);
    const { chatBridgeSecret: _drop, ...appOnly } = CONFIG;
    expect(setup(appOnly).gateway.connectors).toEqual(["appwithai"]);
    // A real application is never answered beside the fixture's example containers (ADR-0018); a
    // shipping service of its own still is.
    expect(createServiceRegistry({ logger: nullLogger, appwithai: CONFIG, shippingBaseUrl: "http://ship.test" }).connectors)
      .toEqual(["shipping", "appwithai", "reporting"]);
  });

  it("never hands the shipping credential to an AppWithAI call", async () => {
    const { fake, call } = setup();
    const result = await call("appwithai", "list_entities");
    expect(result.ok).toBe(true);
    expect(fake.shippingKeySeen).toBe(false);
  });

  it("gives AppWithAI connectors no gateway HTTP surface", async () => {
    const { gateway } = setup();
    await expect(gateway.httpFor("appwithai").get("/anything")).rejects.toMatchObject({ kind: "internal" });
  });
});

describe("AppWithAIConnector", () => {
  it("lists the person's record types by label, never by table", async () => {
    const { call } = setup();
    const result = await call("appwithai", "list_entities");
    expect(result.ok && result.value.data).toEqual({ entities: [
      { name: "Fee Invoice", description: "An invoice for fees" }, { name: "Account", description: "" },
    ] });
  });

  it("describes an entity in the person's words, referring to other entities by label", async () => {
    const { call } = setup();
    const result = await call("appwithai", "describe_entity", { entity: "fee invoices" });
    if (!result.ok) throw result.error;
    expect(result.value.data).toEqual({ entity: "Fee Invoice", fields: [
      { label: "Invoice No", required: true, identifier: true },
      { label: "Status", status: true, values: ["Draft", "Approved"] },
      { label: "Card" },
      { label: "PIN" },
      { label: "Account", refersTo: "Account" },
    ] });
  });

  it("searches as the person and projects rows through the grid fields (F8)", async () => {
    const { fake, call } = setup();
    const result = await call("appwithai", "search_records", { entity: "Fee Invoice", search: "INV", limit: 500 });
    if (!result.ok) throw result.error;
    expect(result.value.data).toEqual({ entity: "Fee Invoice", total: 1, records: [{
      id: "inv-1", title: "INV-001", status: "Draft",
      fields: { "Invoice No": "INV-001", Status: "Draft", Card: "************1111", Account: "Acme Ltd" },
    }] });
    // Dictionary order (seq_no), not the order the API listed the fields in.
    const record = (result.value.data as { records: { fields: object }[] }).records[0];
    expect(Object.keys(record?.fields ?? {})).toEqual(["Invoice No", "Status", "Card", "Account"]);
    expect(fake.requests).toContain("GET app.test/api/bus/bus_fee_invoice?limit=20&search=INV");
  });

  // Found by QA of the generated hospital phone app: "Find patient Mary Johnson" and "Show
  // admissions that are AUTHORIZED" were refused as unknown record types. Only the connector knows
  // the person's record types, so it reads the sentence: the longest record type it starts with is
  // the type, and the rest is one of that type's states, else words to search for.
  describe("a record type named together with what to look for", () => {
    it("filters by a state the rest of the sentence names", async () => {
      const { fake, call } = setup();
      const result = await call("appwithai", "search_records", { entity: "fee invoices that are Approved" });
      if (!result.ok) throw result.error;
      expect((result.value.data as { entity: string }).entity).toBe("Fee Invoice");
      expect(fake.requests).toContain("GET app.test/api/bus/bus_fee_invoice?limit=10&status=approved");
    });

    it("searches for the rest when it names no state", async () => {
      const { fake, call } = setup();
      const named = await call("appwithai", "search_records", { entity: "fee invoice INV-001" });
      expect(named.ok).toBe(true);
      expect(fake.requests).toContain("GET app.test/api/bus/bus_fee_invoice?limit=10&search=INV-001");
      await call("appwithai", "search_records", { entity: "fee invoices called Acme Ltd" });
      expect(fake.requests).toContain("GET app.test/api/bus/bus_fee_invoice?limit=10&search=Acme+Ltd");
    });

    it("still refuses a sentence that starts with no record type the person can see", async () => {
      const { fake, call } = setup();
      const result = await call("appwithai", "search_records", { entity: "widgets named Acme" });
      expect(!result.ok && result.error.kind).toBe("not_found");
      expect(fake.requests.some((r) => r.includes("/bus/"))).toBe(false);
    });
  });

  it("names a reference only as far as the person may read its table (I-7)", async () => {
    const { fake, call } = setup();
    fake.accountsRefused = true;
    const result = await call("appwithai", "get_record", { entity: "Fee Invoice", id: "inv-1" });
    if (!result.ok) throw result.error;
    const data = result.value.data as { fields: Record<string, unknown> };
    expect(data.fields).not.toHaveProperty("Account");
    expect(JSON.stringify(data)).not.toContain("acc-9");
  });

  it("gives one record's form sections, as the dictionary groups them", async () => {
    const { call } = setup();
    const result = await call("appwithai", "get_record", { entity: "Fee Invoice", id: "inv-1" });
    if (!result.ok) throw result.error;
    expect(result.value.data).toEqual({
      entity: "Fee Invoice", id: "inv-1", title: "INV-001", status: "Draft",
      version: 3, fields: { "Invoice No": "INV-001", Status: "Draft", Card: "************1111", Account: "Acme Ltd" },
      sections: [
        { title: "Billing", fields: ["Invoice No", "Status", "Account"] },
        { title: "Payment", fields: ["Card"] },
      ],
    });
  });

  it("delegates once per person and reuses the session", async () => {
    const { fake, call } = setup();
    await call("appwithai", "list_entities");
    await call("appwithai", "get_record", { entity: "Fee Invoice", id: "inv-1" });
    await call("appwithai", "list_actions", { entity: "Fee Invoice", id: "inv-1" });
    expect(fake.delegations.app).toEqual(["ada@example.com"]);
  });

  it("re-delegates exactly once when the product signs the session out", async () => {
    const { fake, call } = setup();
    await call("appwithai", "list_entities");
    fake.validCookies.clear();
    const result = await call("appwithai", "get_record", { entity: "Fee Invoice", id: "inv-1" });
    expect(result.ok).toBe(true);
    expect(fake.delegations.app).toHaveLength(2);
  });

  it("lists the moves without pressing one (D1)", async () => {
    const { fake, call } = setup();
    const result = await call("appwithai", "list_actions", { entity: "Fee Invoice", id: "inv-1" });
    expect(result.ok && result.value.data).toEqual({
      entity: "Fee Invoice", id: "inv-1", actions: [{ event: "approve", label: "Approved", to: "approved" }],
    });
    expect(fake.requests.every((r) => r.startsWith("GET") || r.includes("/chat/delegate"))).toBe(true);
  });

  it.each([
    ["no verified e-mail", { subjectId: "sub-x" }, "unauthorized"],
    ["no account in the application", { subjectId: "sub-n", email: "nobody@example.com" }, "policy_denied"],
    ["a deactivated account", { subjectId: "sub-g", email: "gone@example.com" }, "policy_denied"],
  ] as const)("refuses %s", async (_label, principal, kind) => {
    const { call } = setup();
    const result = await call("appwithai", "list_entities", {}, principal);
    expect(!result.ok && result.error.kind).toBe(kind);
  });

  it("refuses another tenant before any request (I-7)", async () => {
    const { fake, call } = setup();
    const result = await call("appwithai", "list_entities", {}, ADA, "00000000-0000-4000-8000-000000000999");
    expect(!result.ok && result.error.kind).toBe("policy_denied");
    expect(fake.requests).toEqual([]);
  });

  it("refuses an unknown entity as not found, naming the ones the person can see", async () => {
    const { call } = setup();
    const result = await call("appwithai", "search_records", { entity: "Payroll" });
    expect(!result.ok && result.error.kind).toBe("not_found");
    expect(!result.ok && result.error.message).toContain("Fee Invoice");
  });

  // "Show me cases" answered "no record type called cases": stripping "es" gave "cas".
  it.each([
    ["cases", "Case", ""], ["Cases", "Case", ""], ["statuses", "Status", ""], ["boxes", "Box", ""],
    ["expenses", "Expense", ""], ["branches", "Branch", ""], ["opportunities", "Opportunity", ""],
    ["Case records", "Case", ""], ["cases records that are working", "Case", "working"],
    ["case records office", "Case", "records office"],
  ])("reads %j as the record type %s", async (named, label, rest) => {
    const dictionary = new ApplicationDictionary(undefined as never);
    const types: EntityInfo[] = ["Case", "Status", "Box", "Expense", "Branch", "Opportunity"]
      .map((name) => ({ table: `bus_${name.toLowerCase()}`, label: name, description: "" }));
    dictionary.entities = () => Promise.resolve(types);
    const found = await dictionary.resolveWithRest(ADA, named);
    expect([found.entity.label, found.rest]).toEqual([label, rest]);
  });

  it("refuses an id that could change the path before any request", async () => {
    const { fake, call } = setup();
    const result = await call("appwithai", "get_record", { entity: "Fee Invoice", id: "../sys/users" });
    expect(!result.ok && result.error.kind).toBe("validation");
    expect(fake.requests).toEqual([]);
  });

  it.each([[403, "not_found"], [404, "not_found"], [422, "validation"], [503, "unavailable"]] as const)(
    "maps a product %i to %s (F7)", async (status, kind) => {
      const { fake, call } = setup();
      await call("appwithai", "list_entities");
      fake.failNext = status;
      const result = await call("appwithai", "get_record", { entity: "Fee Invoice", id: "inv-1" });
      expect(!result.ok && result.error.kind).toBe(kind);
    },
  );

  it("does not open the circuit for everyone because one person has no account", async () => {
    const { call } = setup();
    for (let i = 0; i < 8; i += 1) {
      await call("appwithai", "list_entities", {}, { subjectId: "n", email: "nobody@example.com" });
    }
    expect((await call("appwithai", "list_entities")).ok).toBe(true);
  });
});

// ADR-0017 — a person edits a record from the phone, through the application, as themselves.
const EDIT_FIELDS = [
  ...FIELDS,
  { name: "Notes", column_name: "notes", sys_reference_id: 14, seq_no: 60, group_name: "Billing", help: "Anything the payer said" },
  { name: "Due", column_name: "due_date", sys_reference_id: 15, seq_no: 70 },
  { name: "Paid", column_name: "is_paid", sys_reference_id: 20, seq_no: 75 },
  { name: "Amount", column_name: "amount", sys_reference_id: 12, is_mandatory: true, seq_no: 80 },
  { name: "Priority", column_name: "priority", sys_reference_id: 17, seq_no: 85,
    options: [{ value: "LOW", label: "Low" }, { value: "HIGH", label: "High" }] },
  { name: "Approved By", column_name: "approved_by", sys_reference_id: 10, is_read_only: true, seq_no: 95 },
  { name: "Total", column_name: "total", sys_reference_id: 12, computed_kind: "formula", seq_no: 96 },
  // Stamped by the Approve button (`<state>_at`): the record's history, not a person's input.
  { name: "Approved At", column_name: "approved_at", sys_reference_id: 16, seq_no: 97 },
];

function editing() {
  const t = setup();
  t.fake.formFields = EDIT_FIELDS;
  t.fake.record = {
    ...INVOICE, notes: "call first", due_date: "2026-12-31T00:00:00.000Z", is_paid: false,
    amount: "120.50", priority: "LOW", approved_by: "Grace", total: "120.50",
    approved_at: "2026-11-30T09:00:00.000Z",
  };
  return t;
}

describe("editing a record (ADR-0017)", () => {
  it("offers the fields the person may change, with their values, and the version read", async () => {
    const { call } = editing();
    const result = await call("appwithai", "edit_form", { entity: "Fee Invoice", id: "inv-1" });
    if (!result.ok) throw result.error;
    const form = result.value.data as { fields: { label: string }[]; fixed: { label: string }[] };
    expect(form).toMatchObject({ entity: "Fee Invoice", id: "inv-1", title: "INV-001", version: 3 });
    expect(form.fields).toEqual([
      { label: "Invoice No", kind: "text", value: "INV-001", required: true },
      { label: "Account", kind: "reference", value: "acc-9", shown: "Acme Ltd" },
      { label: "Notes", kind: "long-text", value: "call first", help: "Anything the payer said" },
      { label: "Due", kind: "date", value: "2026-12-31" },
      { label: "Paid", kind: "yesno", value: false },
      { label: "Amount", kind: "number", value: "120.50", required: true },
      { label: "Priority", kind: "choice", value: "LOW", options: [{ value: "LOW", label: "Low" }, { value: "HIGH", label: "High" }] },
    ]);
    // Status moves by its buttons; a masked, an encrypted, a read-only and a computed
    // field are shown, never offered for editing; the encrypted one is not shown at all.
    const fixed = form.fixed.map((f) => f.label);
    expect(fixed).toEqual(expect.arrayContaining(["Status", "Card", "Approved By", "Total", "Approved At"]));
    expect(fixed).not.toContain("PIN");
    // Where the record stands comes first, by its own label and value.
    expect(form.fixed[0]).toEqual({ label: "Status", value: "Draft" });
    expect(fixed.filter((l) => l === "Status")).toHaveLength(1);
  });

  it("reads the status from the type's lifecycle when the form leaves it off, and offers no time a move stamps", async () => {
    // As the generated application answers: the form's fields have no status (a form never writes
    // it); /meta names the column, its label and every state.
    const { fake, call } = editing();
    fake.formFields = EDIT_FIELDS.filter((f) => f.column_name !== "status");
    fake.meta = { table: { state_field: "stage", lifecycle: { values: ["draft", "SUBMITTED", "approved"] } },
      columns: [{ column_name: "stage", name: "Stage" }] };
    fake.record = { ...fake.record, stage: "approved", submitted_at: "2026-11-29T08:00:00.000Z" };
    fake.formFields = [...fake.formFields, { name: "Submitted At", column_name: "submitted_at", sys_reference_id: 16, seq_no: 98 }];
    const result = await call("appwithai", "edit_form", { entity: "Fee Invoice", id: "inv-1" });
    if (!result.ok) throw result.error;
    const form = result.value.data as { fields: { label: string }[]; fixed: { label: string; value: unknown }[] };
    expect(form.fields.map((f) => f.label)).not.toContain("Submitted At");
    expect(form.fields.map((f) => f.label)).not.toContain("Approved At");
    // Named as the list names it: the grid's option label.
    expect(form.fixed[0]).toEqual({ label: "Stage", value: "Approved" });
    const save = await call("appwithai", "update_record", {
      entity: "Fee Invoice", id: "inv-1", version: 3, changes: { "Submitted At": "2026-01-01T00:00" },
    }, ADA, TEST_TENANT, true);
    expect(!save.ok && save.error.message).toMatch(/Submitted At cannot be changed here/);
    expect(fake.patches).toEqual([]);
  });

  it("passes on a final record's lock as a refusal, not as someone else's change", async () => {
    const { fake, call } = editing();
    fake.final = true;
    const result = await call("appwithai", "update_record", {
      entity: "Fee Invoice", id: "inv-1", version: 3, changes: { Notes: "late" },
    }, ADA, TEST_TENANT, true);
    expect(!result.ok && result.error.kind).toBe("policy_denied");
    expect(!result.ok && result.error.message).toBe("This record is final and can no longer be changed.");
  });

  it("saves the changes as the person, against the version they read", async () => {
    const { fake, call } = editing();
    const result = await call("appwithai", "update_record", {
      entity: "fee invoices", id: "inv-1", version: 3,
      changes: { Notes: "  paid by phone ", Due: "2027-01-15", Paid: true, Amount: "99.5", Priority: "HIGH" },
    }, ADA, TEST_TENANT, true);
    if (!result.ok) throw result.error;
    expect(fake.patches).toEqual([{ ifMatch: "\"3\"", body: {
      notes: "paid by phone", due_date: "2027-01-15", is_paid: true, amount: 99.5, priority: "HIGH",
    } }]);
    expect(result.value.data).toMatchObject({ entity: "Fee Invoice", id: "inv-1", version: 4, saved: ["Notes", "Due", "Paid", "Amount", "Priority"] });
  });

  it("empties an optional number or date as null, as the application's form does", async () => {
    const { fake, call } = editing();
    await call("appwithai", "update_record", {
      entity: "Fee Invoice", id: "inv-1", version: 3, changes: { Due: "", Amount: "" },
    }, ADA, TEST_TENANT, true);
    expect(fake.patches[0]?.body).toEqual({ due_date: null, amount: null });
  });

  it.each([
    [{ Status: "Approved" }, /Status/],
    [{ Total: "1" }, /Total/],
    [{ "Approved At": "2026-01-01T00:00" }, /Approved At/],
    [{ "Approved By": "me" }, /Approved By/],
    [{ PIN: "0000" }, /PIN/],
    [{ Priority: "URGENT" }, /Priority/],
    [{ Amount: "a lot" }, /Amount/],
    [{ Due: "next week" }, /Due/],
    [{}, /nothing/i],
  ])("refuses %j before anything is sent", async (changes, reason) => {
    const { fake, call } = editing();
    const result = await call("appwithai", "update_record", {
      entity: "Fee Invoice", id: "inv-1", version: 3, changes,
    }, ADA, TEST_TENANT, true);
    expect(!result.ok && result.error.kind).toBe("validation");
    expect(!result.ok && result.error.message).toMatch(reason);
    expect(fake.patches).toEqual([]);
  });

  it("says someone else saved first, in plain words", async () => {
    const { call } = editing();
    const result = await call("appwithai", "update_record", {
      entity: "Fee Invoice", id: "inv-1", version: 2, changes: { Notes: "x" },
    }, ADA, TEST_TENANT, true);
    expect(!result.ok && result.error.kind).toBe("conflict");
    expect(!result.ok && result.error.message).toBe("This record was changed by someone else after you opened it.");
  });

  it("passes on the application's own reason for refusing a value", async () => {
    const { call } = editing();
    const result = await call("appwithai", "update_record", {
      entity: "Fee Invoice", id: "inv-1", version: 3, changes: { "Invoice No": "" },
    }, ADA, TEST_TENANT, true);
    expect(!result.ok && result.error.kind).toBe("validation");
    expect(!result.ok && result.error.message).toContain("Invoice No");
    expect(!result.ok && result.error.message).not.toContain("invoice_no");
  });

  it("is never run from the read path a model's tool uses", async () => {
    const { fake, call } = editing();
    const result = await call("appwithai", "update_record", {
      entity: "Fee Invoice", id: "inv-1", version: 3, changes: { Notes: "x" },
    });
    expect(!result.ok && result.error.kind).toBe("policy_denied");
    expect(fake.patches).toEqual([]);
  });
});

// ADR-0018 — a person adds a record, chooses a reference and presses a button from the phone.
const REQUESTED = { table: { state_field: "status", lifecycle: {
  values: ["draft", "approved"], terminal: ["approved"], hasMachine: true } }, columns: [] };

describe("using a record type (ADR-0018)", () => {
  const OPEN = { isMaster: false, grants: [], restricted: [] };
  const say = (data: unknown) => data as Record<string, unknown>;

  it.each([
    ["nothing restricts it", OPEN, true],
    ["the person's roles are granted it",
      { isMaster: false, restricted: ["op:bus_fee_invoice:create"], grants: ["op:bus_fee_invoice:create"] }, true],
    ["other roles are", { isMaster: false, restricted: ["op:bus_fee_invoice:create"], grants: [] }, false],
    ["an administrator asks", { isMaster: true, restricted: ["op:bus_fee_invoice:create"], grants: [] }, true],
    ["the application does not say", undefined, false],
  ])("offers New when %s: %#", async (_why, access, offered) => {
    const { fake, call } = editing();
    fake.access = access;
    const list = await call("appwithai", "search_records", { entity: "Fee Invoice" });
    expect(list.ok && say(list.value.data)["canCreate"]).toBe(offered ? true : undefined);
    const form = await call("appwithai", "new_form", { entity: "Fee Invoice" });
    expect(form.ok).toBe(offered);
  });

  it("offers no New where the window takes no new records", async () => {
    const { fake, call } = editing();
    fake.access = OPEN;
    fake.meta = { ...REQUESTED, window: { tab_is_insert_record: false } };
    const list = await call("appwithai", "search_records", { entity: "Fee Invoice" });
    expect(list.ok && say(list.value.data)["canCreate"]).toBeUndefined();
  });

  it("offers Edit only where the person may change the record and it is not final", async () => {
    const { fake, call } = editing();
    fake.access = OPEN;
    fake.meta = REQUESTED;
    const canEdit = async () => {
      const r = await call("appwithai", "get_record", { entity: "Fee Invoice", id: "inv-1" });
      return r.ok && say(r.value.data)["canEdit"];
    };
    expect(await canEdit()).toBe(true);
    fake.record = { ...fake.record, status: "approved" };
    expect(await canEdit()).toBeUndefined();
  });

  it("gives an empty form: defaults filled in, what is fixed after saving included, status left out", async () => {
    const { fake, call } = editing();
    fake.access = OPEN;
    fake.formFields = [
      ...EDIT_FIELDS,
      { name: "Region", column_name: "region", sys_reference_id: 10, default_value: "'North'", seq_no: 98 },
      { name: "Raised On", column_name: "raised_on", sys_reference_id: 15, default_value: "@#Date@", is_mandatory: true, seq_no: 99 },
      { name: "Code", column_name: "code", sys_reference_id: 10, is_updateable: false, is_mandatory: true, seq_no: 100 },
    ];
    const result = await call("appwithai", "new_form", { entity: "Fee Invoice" });
    if (!result.ok) throw result.error;
    const fields = say(result.value.data)["fields"] as { label: string }[];
    const of = (label: string) => fields.find((f) => f.label === label);
    expect(of("Region")).toMatchObject({ value: "North" });
    expect(of("Raised On")).toEqual({ label: "Raised On", kind: "date", value: null, help: "Filled in by the application if left empty." });
    expect(of("Code")).toMatchObject({ required: true });
    expect(of("PIN")).toMatchObject({ secret: true, value: null });
    for (const absent of ["Status", "Approved At", "Total", "Fee Invoice"]) expect(of(absent)).toBeUndefined();
  });

  it("adds a record as the person, and says which", async () => {
    const { fake, call } = editing();
    const result = await call("appwithai", "create_record", {
      entity: "Fee Invoice", values: { "Invoice No": "INV-002", Account: "acc-9", Amount: "10" },
    }, ADA, TEST_TENANT, true);
    if (!result.ok) throw result.error;
    expect(fake.posts).toEqual([{ path: "/bus/bus_fee_invoice", ifMatch: null,
      body: { invoice_no: "INV-002", account_id: "acc-9", amount: 10 } }]);
    expect(result.value.data).toEqual({ entity: "Fee Invoice", id: "inv-2", title: "INV-002" });
  });

  it.each([
    [400, { message: "Validation failed", errors: ["Field 'Amount' (amount) is required"] }, "validation", "Field 'Amount' is required"],
    [409, { message: "Invoice No is already in use" }, "validation", "Invoice No is already in use"],
    [403, { message: "New Fee Invoice records cannot be created here." }, "policy_denied", "New Fee Invoice records cannot be created here."],
    [422, { message: "Amount is over the limit" }, "validation", "Amount is over the limit"],
  ])("passes on a %i to a new record in the application's words", async (status, body, kind, words) => {
    const { fake, call } = editing();
    fake.refusePost = { status, body };
    const result = await call("appwithai", "create_record", { entity: "Fee Invoice", values: { Notes: "x" } }, ADA, TEST_TENANT, true);
    expect(!result.ok && result.error.kind).toBe(kind);
    expect(!result.ok && result.error.message).toBe(words);
  });

  it("refuses a value for a field no form offers, before anything is sent", async () => {
    const { fake, call } = editing();
    for (const values of [{ Status: "approved" }, { "Approved At": "2026-01-01T00:00" }, { Account: "../users" }]) {
      const result = await call("appwithai", "create_record", { entity: "Fee Invoice", values }, ADA, TEST_TENANT, true);
      expect(!result.ok && result.error.kind).toBe("validation");
    }
    expect(fake.posts).toEqual([]);
  });

  it("lists what a reference may point at, by display value, as the person sees it", async () => {
    const { fake, call } = editing();
    const result = await call("appwithai", "reference_search", { entity: "Fee Invoice", field: "Account", search: "acme" });
    expect(result.ok && result.value.data).toEqual({ choices: [{ value: "acc-9", label: "Acme Ltd" }], total: 1 });
    expect(fake.requests.at(-1)).toBe("GET app.test/api/bus/bus_account?limit=20&search=acme");
    const text = await call("appwithai", "reference_search", { entity: "Fee Invoice", field: "Notes" });
    expect(!text.ok && text.error.kind).toBe("validation");
  });

  it("says who can put something on the phone when nothing is (ADR-0019)", async () => {
    const { fake, call } = editing();
    fake.onPhone = [];
    const listed = await call("appwithai", "list_entities", {});
    expect(listed.ok && listed.value.data).toEqual({ entities: [] });
    const named = await call("appwithai", "search_records", { entity: "invoices" });
    expect(!named.ok && named.error.message).toContain("An administrator chooses what is");
  });

  it("says why nothing can be chosen when the person may not see the referenced type", async () => {
    const { fake, call } = editing();
    fake.accountsRefused = true;
    const result = await call("appwithai", "reference_search", { entity: "Fee Invoice", field: "Account" });
    expect(!result.ok && result.error.message)
      .toContain("You cannot see any Account records on the phone, so none can be chosen here.");
  });

  it("presses a button at the version the person saw", async () => {
    const { fake, call } = editing();
    const result = await call("appwithai", "press_action", { entity: "Fee Invoice", id: "inv-1", version: 3, event: "approve" }, ADA, TEST_TENANT, true);
    if (!result.ok) throw result.error;
    expect(fake.posts).toEqual([{ path: "/bus/bus_fee_invoice/inv-1/transition", ifMatch: "\"3\"", body: { event: "approve" } }]);
    expect(result.value.data).toMatchObject({ id: "inv-1", version: 4 });
  });

  it.each([
    [403, { message: "\"Approved\" can be pressed by: Doctor.", details: { code: "TRANSITION_FORBIDDEN" } }, "policy_denied", "\"Approved\" can be pressed by: Doctor."],
    [409, { message: "x is not a move", details: { code: "INVALID_TRANSITION" } }, "conflict", "This record has changed since you opened it."],
    [409, { message: "changed", details: { code: "VERSION_CONFLICT" } }, "conflict", "This record has changed since you opened it."],
    [422, { message: "The bed is taken.", details: { code: "WORKFLOW_FAILED", phase: "workflow" } }, "validation", "The bed is taken."],
  ])("passes on a %i to a button", async (status, body, kind, words) => {
    const { fake, call } = editing();
    fake.refusePost = { status, body };
    const result = await call("appwithai", "press_action", { entity: "Fee Invoice", id: "inv-1", version: 3, event: "approve" }, ADA, TEST_TENANT, true);
    expect(!result.ok && result.error.kind).toBe(kind);
    expect(!result.ok && result.error.message).toBe(words);
    expect(fake.posts).toHaveLength(1); // a write is never sent twice on a refusal
  });

  it.each(["create_record", "press_action", "send_record", "finish_received"])("never runs %s from the read path a tool uses (I-4)", async (operation) => {
    const { fake, call } = editing();
    const result = await call("appwithai", operation, { entity: "Fee Invoice", id: "inv-1", version: 3, event: "approve", values: { Notes: "x" } });
    expect(!result.ok && result.error.kind).toBe("policy_denied");
    expect(fake.posts).toEqual([]);
  });
});

describe("sending a record (ADR-0021)", () => {
  const SENT = [{ from: "Bob", role: "Sales Manager", note: "Please check", at: "2026-12-28T09:20:00.000Z" }, { from: "Eve", role: null, note: null, at: null }];
  const SHOWN = [{ from: "Bob", role: "Sales Manager", note: "Please check", at: "2026-12-28T09:20:00.000Z" }, { from: "Eve" }];
  const REF = { entity: "Fee Invoice", id: "inv-1" };

  it("says who sent each pending record, and nothing of it on the ordinary list", async () => {
    const { fake, call } = setup();
    fake.received = SENT;
    const pending = await call("appwithai", "search_records", { entity: "Fee Invoice", awaiting: true });
    expect(pending.ok && pending.value.data).toMatchObject({ awaiting: true, records: [{ id: "inv-1", received: SHOWN }] });
    const all = await call("appwithai", "search_records", { entity: "Fee Invoice" });
    expect(JSON.stringify(all.ok && all.value.data)).not.toMatch(/awaiting|received/);
  });

  it("offers Send on an open record, never on a closed one or where the application has no Send", async () => {
    const { fake, call } = setup();
    const old = await call("appwithai", "get_record", REF);
    expect(old.ok && old.value.data).not.toHaveProperty("canSend");
    fake.received = SENT;
    const open = await call("appwithai", "get_record", REF);
    expect(open.ok && open.value.data).toMatchObject({ canSend: true, received: SHOWN });

    const closed = setup();
    closed.fake.received = [];
    closed.fake.meta = { data: { table: { state_field: "status", lifecycle: { hasMachine: true, values: ["draft"], terminal: ["draft"] } } } };
    const final = await closed.call("appwithai", "get_record", REF);
    if (!final.ok) throw final.error;
    expect(final.value.data).not.toHaveProperty("canSend");
    expect(final.value.data).not.toHaveProperty("received");
  });

  it("lists who it may go to as the application answers, without their addresses", async () => {
    const { fake, call } = setup();
    fake.received = [];
    const result = await call("appwithai", "send_recipients", { ...REF, search: "bo" });
    expect(result.ok && result.value.data).toEqual({
      roles: [{ key: "sales_manager", name: "Sales Manager", people: 2 }],
      people: [{ id: "u-2", name: "Bob", roles: ["Sales Manager"] }], more: true,
    });
    expect(fake.requests.at(-1)).toBe("GET app.test/api/bus/bus_fee_invoice/inv-1/recipients?search=bo");
  });

  it("sends to one person or one role with the note, and finishes what was received", async () => {
    const { fake, call } = setup();
    fake.received = [];
    const write = (operation: string, args: Record<string, unknown>) =>
      call("appwithai", operation, { ...REF, ...args }, ADA, TEST_TENANT, true);
    const sent = await write("send_record", { to: "u-2", note: "Please check" });
    expect(sent.ok && sent.value.data).toEqual({ ...REF, sentTo: "Bob" });
    await write("send_record", { toRole: "sales_manager" });
    await write("finish_received", {});
    expect(fake.posts).toEqual([
      { path: "/bus/bus_fee_invoice/inv-1/send", ifMatch: null, body: { to: "u-2", note: "Please check" } },
      { path: "/bus/bus_fee_invoice/inv-1/send", ifMatch: null, body: { toRole: "sales_manager" } },
      { path: "/bus/bus_fee_invoice/inv-1/received/done", ifMatch: null, body: {} },
    ]);
    for (const nobodyOrBoth of [{}, { to: "u-2", toRole: "sales_manager" }]) {
      const refused = await write("send_record", nobodyOrBoth);
      expect(!refused.ok && refused.error.kind).toBe("validation");
    }
    expect(fake.posts).toHaveLength(3);
  });

  it.each([
    [409, { message: "This record is closed." }, "policy_denied", "This record is closed."],
    [400, { message: "Bob may not open this." }, "validation", "Bob may not open this."],
  ])("passes on a %i to a send in the application's words, sent once", async (status, body, kind, words) => {
    const { fake, call } = setup();
    fake.received = [];
    fake.refusePost = { status, body };
    const result = await call("appwithai", "send_record", { ...REF, to: "u-2" }, ADA, TEST_TENANT, true);
    expect(!result.ok && result.error.kind).toBe(kind);
    expect(!result.ok && result.error.message).toBe(words);
    expect(fake.posts).toHaveLength(1);
  });
});

describe("ReportingConnector", () => {
  it("delegates as the phone (ADR-0019), with the roles the application gives the person, never the device", async () => {
    const { fake, call } = setup();
    const result = await call("reporting", "search", { query: "invoices" });
    if (!result.ok) throw result.error;
    expect(fake.delegations.report).toEqual([{ sub: "ada@example.com", roles: ["Sales Manager"], channel: "mobile" }]);
    expect(result.value.data).toEqual({ total: 1, items: [{ kind: "report", id: "rep-1", name: "Open invoices" }] });
  });

  it("searches only the kind asked for, by the singular so a name matches either way", async () => {
    const { fake, call } = setup();
    const charts = await call("reporting", "search", { kind: "chart", query: "invoices" });
    expect(charts.ok && charts.value.data).toEqual({ kind: "chart", total: 0, items: [] });
    expect(fake.requests.at(-1)).toContain("/api/search?q=invoice&limit=50");
    const other = await call("reporting", "search", { kind: "query", query: "invoices" });
    expect(!other.ok && other.error.kind).toBe("validation");
  });

  it("lists every item of a kind when no words are given, without what is behind them", async () => {
    const { call } = setup();
    const result = await call("reporting", "search", { kind: "dashboard" });
    expect(result.ok && result.value.data).toEqual({
      kind: "dashboard", total: 31, items: [{ kind: "dashboard", id: "dash-1", name: "Sales" }],
    });
  });

  it("bounds a report's rows and says it did", async () => {
    const { call } = setup();
    const result = await call("reporting", "run_report", { reportId: "rep-1" });
    if (!result.ok) throw result.error;
    const data = result.value.data as { rows: unknown[]; totalRows: number; truncated: boolean };
    expect(data.rows).toHaveLength(50);
    expect(data.totalRows).toBe(75);
    expect(data.truncated).toBe(true);
  });

  it("reads a dashboard's name and its widgets", async () => {
    const { call } = setup();
    const result = await call("reporting", "get_dashboard", { dashboardId: "dash-1" });
    expect(result.ok && result.value.data).toEqual({
      name: "Sales", widgets: [{ type: "chart", title: "Pipeline", chartId: "ch-1" }],
    });
  });
});

describe("projection helpers", () => {
  it("shows an amount as the application's screen does, not at the column's scale", () => {
    const shown = (stored: unknown) => projectRecord({ id: "r1", amount: stored },
      [{ name: "Amount", column_name: "amount", sys_reference_id: 12 }]).fields["Amount"];
    expect(shown("0.500000")).toBe("0.50");
    expect(shown("480000000.000000")).toBe("480,000,000.00");
    expect(shown("1.234500")).toBe("1.2345");
  });

  it("masks as the application's list does", () => {
    expect(obscureValue("4111-1111-1111-1111", "904")).toBe("****-****-****-1111");
    expect(obscureValue("4111111111111111", "944")).toBe("4111********1111");
    expect(obscureValue("AB12CD34EF", "A04")).toBe("******34EF");
    expect(obscureValue("x", "ZZZ")).toBe("x");
  });

  it("drops encrypted, system and undisplayed columns", () => {
    expect(projectRecord(INVOICE, FIELDS).fields).not.toHaveProperty("PIN");
    expect(projectRecord(INVOICE, FIELDS).fields).not.toHaveProperty("Version");
    expect(Object.values(projectRecord(INVOICE, FIELDS).fields)).not.toContain("not a displayed field");
  });
});

describe("loadAppWithAIConfig", () => {
  const base = {
    APPWITHAI_APP_URL: "http://app.test", APPWITHAI_TENANT_ID: TEST_TENANT, MOBILE_BRIDGE_SECRET: MOBILE,
  };
  it("is undefined when unset", () => expect(loadAppWithAIConfig({})).toBeUndefined());
  it("reads a complete configuration", () => {
    expect(loadAppWithAIConfig({ ...base, CHAT_BRIDGE_SECRET: CHAT, APPWITHAI_REPORT_URL: "http://r.test" }))
      .toMatchObject({ appUrl: "http://app.test", reportUrl: "http://r.test", chatBridgeSecret: CHAT });
  });
  it.each([
    ["no tenant", { ...base, APPWITHAI_TENANT_ID: "" }],
    ["a short secret", { ...base, MOBILE_BRIDGE_SECRET: "short" }],
    ["one secret for both (D4)", { ...base, CHAT_BRIDGE_SECRET: MOBILE }],
    ["a non-http URL", { ...base, APPWITHAI_APP_URL: "file:///etc/passwd" }],
  ])("refuses %s", (_label, env) => {
    expect(() => loadAppWithAIConfig(env)).toThrow();
  });
});
