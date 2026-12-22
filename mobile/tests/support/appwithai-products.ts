import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * A protocol-faithful fake of an AppWithAI deployment (ADR-0014): the generated application's
 * backend and its Enterprise Reporting platform, as a `fetch`. It holds the parts of the contract
 * the gateway depends on, the way `electric-shape-server.ts` holds Electric's:
 *
 *  - `POST /api/chat/delegate` verifies a signed statement — independently, with `node:crypto`,
 *    not with the gateway's own signer — for its audience, expiry and single use, and opens a
 *    session only for an active account it knows (the application never creates one);
 *  - every other route answers only a session cookie it issued, and the application refuses a
 *    call that does not carry a genuine `x-chat-bridge` header while chat-only mode is on;
 *  - the paths and envelopes are the generated backend's (`{ data, meta }`) and the platform's
 *    (`{ success, data }`, `{ success, items }`).
 */
export interface FakeAppWithAIOptions {
  mobileBridgeSecret: string;
  chatBridgeSecret: string;
  /** Accounts in the application, by e-mail (active unless `active: false`; password "pw"). */
  people?: Record<string, Person>;
}

interface Row extends Record<string, unknown> { id: string }

export const FEE_INVOICES: Row[] = [
  { id: "inv-1001", invoice_no: "INV-1001", customer: "ACME Freight", amount_due: "1250.00", status: "awaiting_approval", approver: "ada@example.com", card_number: "4111111111111111", pin: "0000" },
  { id: "inv-1002", invoice_no: "INV-1002", customer: "Northwind", amount_due: "90.00", status: "paid", approver: "bob@example.com", card_number: "5500000000000004", pin: "0000" },
];

const FIELDS = [
  { name: "Invoice No", column_name: "invoice_no", is_identifier: true, is_mandatory: true },
  { name: "Customer", column_name: "customer" },
  { name: "Amount Due", column_name: "amount_due" },
  { name: "Status", column_name: "status", is_state_field: true, options: [
    { value: "awaiting_approval", label: "Awaiting approval" }, { value: "paid", label: "Paid" },
  ] },
  { name: "Card", column_name: "card_number", obscure_type: "904" },
  { name: "PIN", column_name: "pin", is_encrypted: true },
];

export interface Person {
  name: string;
  roles: string[];
  /** The application's user id; `u-<name>` when not given. */
  id?: string;
  active?: boolean;
  password?: string;
}

export class FakeAppWithAI {
  readonly requests: string[] = [];
  private readonly sessions = new Map<string, string>();
  private readonly seen = new Set<string>();
  private readonly people: Record<string, Person>;
  /** Set to a status to make every product call (not delegation) fail with it. */
  outage: number | undefined;

  constructor(private readonly options: FakeAppWithAIOptions) {
    this.people = options.people ?? { "ada@example.com": { name: "Ada", roles: ["Accounts Payable"] } };
  }

  readonly fetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
    const u = new URL(url);
    const method = init.method ?? "GET";
    const app = u.hostname.startsWith("app");
    const path = u.pathname.replace(/^\/api/, "");
    this.requests.push(`${method} ${u.host}${path}${u.search}`);
    const headers = new Headers(init.headers);

    // ADR-0015: the application's own sign-in (Better Auth), as the phone reaches it through nginx.
    if (app && method === "POST" && path === "/auth/sign-in/email") {
      const body = JSON.parse(String(init.body ?? "{}")) as { email?: string; password?: string };
      const email = (body.email ?? "").toLowerCase();
      const person = this.people[email];
      // Better Auth itself does not read sys_user.is_active: a deactivated person still gets a
      // cookie, and the application's guard (here: /me) is what refuses it.
      if (person === undefined || body.password !== (person.password ?? "pw")) {
        return json(401, { message: "Invalid email or password" });
      }
      const token = `app-${this.sessions.size + 1}`;
      this.sessions.set(token, email);
      return new Response(JSON.stringify({ user: { email } }), {
        status: 200,
        headers: { "content-type": "application/json", "set-cookie": `crm_app.session_token=${token}; Path=/; HttpOnly; SameSite=Lax` },
      });
    }
    if (app && method === "POST" && path === "/auth/sign-out") {
      const token = /session_token=([^;]+)/.exec(headers.get("cookie") ?? "")?.[1];
      if (token !== undefined) this.sessions.delete(token);
      return json(200, { success: true });
    }

    if (method === "POST" && path === "/chat/delegate") {
      const body = JSON.parse(String(init.body ?? "{}")) as { assertion?: string };
      const claims = this.verify(body.assertion ?? "",
        app ? this.options.mobileBridgeSecret : this.options.chatBridgeSecret,
        app ? "app-delegate" : "report-delegate");
      if (claims === undefined) return json(401, { success: false, error: { code: "REFUSED" } });
      if (app && (this.people[claims.sub] === undefined || this.people[claims.sub]?.active === false)) return json(403, { success: false, error: { code: "REFUSED" } });
      const token = `${app ? "app" : "rpt"}-${this.sessions.size + 1}`;
      this.sessions.set(token, claims.sub);
      return json(200, {
        success: true,
        setCookie: [`${app ? "crm_app" : "ers"}.session_token=${token}; Path=/; HttpOnly`],
        expiresAt: Date.now() + 3_600_000,
      });
    }

    const token = /session_token=([^;]+)/.exec(headers.get("cookie") ?? "")?.[1];
    const email = token === undefined ? undefined : this.sessions.get(token);
    if (email === undefined) return json(401, { error: "signed out" });
    // The application's session guard refuses a deactivated account on every request.
    if (app && this.people[email]?.active === false) return json(401, { error: "deactivated" });
    if (this.outage !== undefined) return json(this.outage, { error: "outage" });

    if (app) {
      // Chat-only mode is on in this deployment: only an assistant's genuine call gets through.
      if (this.verify(headers.get("x-chat-bridge") ?? "", this.options.chatBridgeSecret, "bridge", false) === undefined) {
        return json(403, { error: { code: "CHAT_ONLY" } });
      }
      return this.application(path, u.searchParams, email);
    }
    return this.reporting(path);
  };

  /** The administrator deactivates (or reactivates) an account. */
  setActive(email: string, active: boolean): void {
    const person = this.people[email];
    if (person !== undefined) person.active = active;
  }

  private application(path: string, query: URLSearchParams, email: string): Response {
    const person = this.people[email];
    if (path === "/me") {
      const id = person?.id ?? `u-${(person?.name ?? email).toLowerCase()}`;
      return json(200, { data: { id, email, name: person?.name, sysRoles: person?.roles } });
    }
    if (path === "/sys/tables") {
      return json(200, { data: [{ table_name: "bus_fee_invoice", name: "Fee Invoice", description: "An invoice to approve and pay" }] });
    }
    if (/^\/bus\/bus_fee_invoice\/fields\/(grid|form)$/.test(path)) return json(200, { data: FIELDS });
    if (path === "/bus/bus_fee_invoice") {
      const search = (query.get("search") ?? "").toLowerCase();
      const rows = FEE_INVOICES.filter((r) =>
        (search === "" || JSON.stringify(r).toLowerCase().includes(search))
        && (query.get("awaiting") !== "me" || r["approver"] === email));
      return json(200, { data: rows, meta: { total: rows.length } });
    }
    const one = /^\/bus\/bus_fee_invoice\/([\w-]+)$/.exec(path);
    const row = FEE_INVOICES.find((r) => r.id === one?.[1]);
    if (row !== undefined) return json(200, { data: row });
    return json(404, { error: "not found" });
  }

  private reporting(path: string): Response {
    if (path === "/search") {
      return json(200, { success: true, items: [{ kind: "report", id: "rep-overdue", name: "Overdue fee invoices" }] });
    }
    if (path === "/reports/rep-overdue/data") {
      return json(200, { success: true, data: { rows: [{ invoice_no: "INV-1001", days_overdue: 12 }], totalRows: 1 } });
    }
    return json(404, { success: false });
  }

  /** `<base64url(JSON)>.<base64url(HMAC-SHA256)>`, for `aud`, unexpired, and (if asked) single use. */
  private verify(statement: string, secret: string, aud: string, once = true): { sub: string } | undefined {
    const [body, mac] = statement.split(".");
    if (body === undefined || mac === undefined) return undefined;
    const expected = createHmac("sha256", secret).update(body).digest();
    const given = Buffer.from(mac, "base64url");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
    const claims = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as
      { aud?: unknown; sub?: unknown; exp?: unknown; jti?: unknown };
    if (claims.aud !== aud || typeof claims.sub !== "string") return undefined;
    if (typeof claims.exp !== "number" || claims.exp * 1000 <= Date.now()) return undefined;
    if (once) {
      if (typeof claims.jti !== "string" || this.seen.has(claims.jti)) return undefined;
      this.seen.add(claims.jti);
    }
    return { sub: claims.sub };
  }
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
