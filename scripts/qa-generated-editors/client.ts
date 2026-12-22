/**
 * A signed-in client for the generated application, as the editors use it:
 * the same `/api` routes through the front end's proxy, the same session cookie.
 */

export const BASE = process.env.GEN_URL ?? "http://localhost:4000";

// ── What the API answers ──────────────────────────────────────────────────────
// Each call names the body it expects. A refusal can answer any route, so its
// fields are optional on every shape that carries them.

/** A refusal: the reasons, one per line. */
export interface Refusal {
  errors?: string[];
  message?: string;
}

/** A row of `GET /rules`, `GET /rules/:id`. `jdmContent` is JSON text or the parsed graph. */
export interface RuleRow {
  id: string;
  ruleName: string;
  isActive: boolean;
  jdmContent: string | { nodes: Array<{ type: string }> };
  version: number;
}

/** A row of `GET /workflow-definitions`, `GET /workflow-definitions/:id`. */
export interface WorkflowDefinitionRow {
  id: string;
  name: string;
  mermaid_code: string;
  bpmn_xml: string | null;
  is_active: boolean;
}

/** A run of `GET /workflows/entity/:table/:id`. */
export interface WorkflowRunRow {
  workflow_name: string;
  status: string;
  error_details: unknown;
  mutations_applied: Array<{ nodeType: string }> | null;
}

/** A business record: its columns by name. */
export type BusRecord = Record<string, unknown> & { id?: string };

/** A list, which some routes answer bare and others wrap. */
export type Listing<T> = T[] | { items?: T[]; rules?: T[]; data?: T[] };

/** The reasons a refusal gave, from any body; none when the body is not a refusal. */
export function errorsOf(body: unknown): string[] {
  if (!body || typeof body !== "object" || !("errors" in body)) return [];
  const { errors } = body as Refusal;
  return Array.isArray(errors) ? errors.filter((e): e is string => typeof e === "string") : [];
}

export function rowsOf<T>(body: Listing<T> | null | undefined): T[] {
  if (!body) return [];
  if (Array.isArray(body)) return body;
  return body.items ?? body.rules ?? body.data ?? [];
}

export class Session {
  private cookie = "";

  static async signIn(
    email = process.env.GEN_EMAIL ?? "admin@admin.com",
    password = process.env.GEN_PASSWORD ?? "admin123"
  ): Promise<Session> {
    const session = new Session();
    const res = await fetch(`${BASE}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: BASE },
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) throw new Error(`sign-in answered ${res.status}`);
    session.cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
    return session;
  }

  async call<T = unknown>(
    method: string,
    path: string,
    body?: unknown
  ): Promise<{ status: number; body: T }> {
    const res = await fetch(`${BASE}/api${path}`, {
      method,
      headers: { "Content-Type": "application/json", Cookie: this.cookie, Origin: BASE },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      // not JSON
    }
    // The caller names the body the route answers; it is not checked here.
    return { status: res.status, body: parsed as T };
  }

  get = <T = unknown>(path: string) => this.call<T>("GET", path);
  post = <T = unknown>(path: string, body?: unknown) => this.call<T>("POST", path, body);
  put = <T = unknown>(path: string, body?: unknown) => this.call<T>("PUT", path, body);
  del = <T = unknown>(path: string) => this.call<T>("DELETE", path);
}
