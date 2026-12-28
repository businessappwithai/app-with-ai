import {
  AppError, type ServicePrincipal,
} from "@lap/agent-domain";
import { type Clock, systemClock, withTimeout } from "@lap/shared-kernel";

/**
 * ADR-0014 — the two AppWithAI products (a generated application and its Enterprise Reporting
 * platform), reached as one verified person and nobody else.
 *
 * Nothing here decides access. Every call carries that person's own product session, so the
 * application's guards and the platform's permission checks give the answer; a refusal from either
 * is passed on as a refusal. There is no service account and no elevated path. The contract
 * (paths, statement format, "forbidden is not found") is the one `app-with-ai/intelligence`
 * already holds to — `src/server/products.ts` and `src/server/signing.ts` there.
 */

export interface AppWithAIConfig {
  /** The generated backend, reached directly, e.g. `http://127.0.0.1:4001` (its API is `/api`). */
  appUrl: string;
  /** The reporting platform including any base path, e.g. `http://127.0.0.1:3100` (API is `/api`). */
  reportUrl?: string | undefined;
  /** I-7: one deployment answers one tenant. Any other tenant is refused. */
  tenantId: string;
  /** D4: signs app delegation (`aud: app-delegate`). Never `CHAT_BRIDGE_SECRET`. */
  mobileBridgeSecret: string;
  /** Signs reporting delegation (`aud: report-delegate`) and the `x-chat-bridge` header. */
  chatBridgeSecret?: string | undefined;
  /** Sent as `Origin`: the reporting platform refuses an origin it does not know. */
  publicOrigin?: string | undefined;
  /** Bound for each single product request (the operation as a whole has its own, ADR-0014). */
  requestTimeoutMs?: number | undefined;
}

// ---------------------------------------------------------------------------------------------
// Signed statements: `<base64url(JSON)>.<base64url(HMAC-SHA256)>`, byte-compatible with
// intelligence/src/server/signing.ts (F4: four copies now; a fixture test holds this one to it).
// ---------------------------------------------------------------------------------------------

const encoder = new TextEncoder();

export const toBase64Url = (bytes: Uint8Array): string =>
  Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export async function hmacSha256(secret: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}

export interface StatementClaims {
  aud: string;
  sub: string;
  [claim: string]: unknown;
}

/** Signs a statement that expires `ttlSeconds` from `nowMs`, with a fresh `jti` against replay. */
export async function signStatement(
  secret: string,
  claims: StatementClaims,
  ttlSeconds: number,
  nowMs: number,
  jti: string = toBase64Url(crypto.getRandomValues(new Uint8Array(16))),
): Promise<string> {
  const payload = { ...claims, exp: Math.floor(nowMs / 1000) + ttlSeconds, jti };
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
  return `${body}.${toBase64Url(await hmacSha256(secret, body))}`;
}

// ---------------------------------------------------------------------------------------------
// Bounded product HTTP.
// ---------------------------------------------------------------------------------------------

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

/** A product answered with a status the caller must interpret (401 is retried once by sessions). */
export class ProductRefusal extends Error {
  constructor(readonly status: number, message: string, readonly body?: unknown) {
    super(message);
    this.name = "ProductRefusal";
  }
}

const MAX_RESPONSE_BYTES = 2_000_000;

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (text.length > MAX_RESPONSE_BYTES) {
    throw AppError.of("unavailable", "AppWithAI answered with more than the gateway reads", {
      invariant: "I-9",
    });
  }
  if (text === "") return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/**
 * F7 — the one place a product status becomes an error kind. Only `unavailable`/`timeout` are
 * transient, so one person without an account cannot open the circuit for everyone.
 */
export function errorForStatus(status: number, label: string): AppError {
  // The path and the status are for the log. The message is read by a person (ISSUE-006).
  const cause = `${label} answered ${status}`;
  if (status === 403 || status === 404) {
    // "Forbidden" and "does not exist" are one answer, as in intelligence.
    return AppError.of("not_found", "it does not exist, or you cannot see it on the phone", { cause });
  }
  if (status === 401) return AppError.of("policy_denied", "it did not accept this sign-in", { cause });
  if (status === 400 || status === 409 || status === 422) {
    return AppError.of("validation", "it refused the request", { cause });
  }
  return AppError.of("unavailable", "it is not answering just now", { cause, invariant: "I-9" });
}

/** The application's reasons, for the person: labels stay, storage keys in parentheses go. */
function reasonsIn(refusal: ProductRefusal): { said: string; code: unknown; phase: unknown } {
  const body = (refusal.body ?? {}) as
    { message?: unknown; errors?: unknown; details?: { code?: unknown; phase?: unknown } };
  const reasons = (Array.isArray(body.errors) ? body.errors : [body.message])
    .filter((m): m is string => typeof m === "string" && m !== "" && m !== "Validation failed")
    .map((m) => m.replace(/\s*\([a-z][a-z0-9_]*\)/g, "").slice(0, 200));
  return { said: reasons.slice(0, 5).join(" "), code: body.details?.code, phase: body.details?.phase };
}

/**
 * ADR-0017 — the application's refusal of a save, in its own words for the person. A field's
 * storage key in parentheses ("Field 'Full Name' (full_name) is required") is dropped: the person
 * knows the label, never the column.
 */
export function saveRefusal(refusal: ProductRefusal): AppError {
  const { said, code } = reasonsIn(refusal);
  switch (refusal.status) {
    case 409:
      // A final record is a refusal, not a race: reopening it shows nobody else's change.
      if (code === "RECORD_FINAL") {
        return AppError.of("policy_denied", "This record is final and can no longer be changed.");
      }
      return AppError.of("conflict", said || "Someone else saved this record after you opened it.");
    case 400:
    case 422:
      return AppError.of("validation", said || "The application refused these values.");
    case 403:
    case 404:
      return AppError.of("policy_denied", "The application does not let you change this record.");
    case 428:
      return AppError.of("validation", "Open the record again before you edit it.");
    default:
      return errorForStatus(refusal.status, "save");
  }
}

/** ADR-0018 — the application's refusal of an action button, which already says who may press it. */
export function moveRefusal(refusal: ProductRefusal): AppError {
  const { said, code } = reasonsIn(refusal);
  switch (refusal.status) {
    case 403:
      return AppError.of("policy_denied", said || "The application does not let you press this.");
    case 404:
      return AppError.of("not_found", "This record is no longer there, or no longer yours to see.");
    case 409:
      return code === "VERSION_CONFLICT" || code === "INVALID_TRANSITION"
        ? AppError.of("conflict", "This record has changed since you opened it.")
        : saveRefusal(refusal);
    default:
      return saveRefusal(refusal);
  }
}

/** ADR-0021 — the application's refusal of a send: who it may go to, or that the record is closed. */
export function sendRefusal(refusal: ProductRefusal): AppError {
  const { said } = reasonsIn(refusal);
  switch (refusal.status) {
    case 400:
      return AppError.of("validation", said || "The application did not send this record.");
    case 403:
      return AppError.of("policy_denied", said || "The application does not let you send this record.");
    case 404:
      return AppError.of("not_found", "This record is no longer there, or no longer yours to see.");
    case 409:
      return AppError.of("policy_denied", said || "This record is closed and can no longer be sent.");
    default:
      return errorForStatus(refusal.status, "send");
  }
}

/** ADR-0018 — the application's refusal of a new record. */
export function createRefusal(refusal: ProductRefusal): AppError {
  const { said } = reasonsIn(refusal);
  if (refusal.status === 403 || refusal.status === 404) {
    return AppError.of("policy_denied", said || "The application does not let you add this record.");
  }
  // Not a race: a new record has no version. The application names the value already in use.
  if (refusal.status === 409) {
    return AppError.of("validation", said || "The application already has a record with one of these values.");
  }
  return saveRefusal(refusal);
}

interface RequestOptions {
  method?: "GET" | "POST" | "PATCH";
  cookie?: string | undefined;
  body?: unknown;
  query?: Record<string, string> | undefined;
  headers?: Record<string, string> | undefined;
}

/** One product's base URL plus the bounded request every call goes through (I-9). */
export class ProductHttp {
  constructor(
    private readonly baseUrl: string,
    private readonly fetchImpl: FetchLike,
    private readonly timeoutMs: number,
    private readonly origin: string | undefined,
  ) {}

  /** Returns the parsed body; throws `ProductRefusal` on a non-2xx so callers can retry a 401. */
  async request(path: string, options: RequestOptions = {}): Promise<unknown> {
    const url = new URL(`api${path}`, this.baseUrl.endsWith("/") ? this.baseUrl : `${this.baseUrl}/`);
    for (const [k, v] of Object.entries(options.query ?? {})) url.searchParams.set(k, v);
    const label = `${options.method ?? "GET"} ${path}`;
    const response = await withTimeout(
      () => this.fetchImpl(url.toString(), {
        method: options.method ?? "GET",
        redirect: "manual",
        headers: {
          accept: "application/json",
          ...(options.body === undefined ? {} : { "content-type": "application/json" }),
          ...(options.cookie === undefined ? {} : { cookie: options.cookie }),
          ...(this.origin === undefined ? {} : { origin: this.origin }),
          ...options.headers,
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      }),
      this.timeoutMs,
      `appwithai ${label}`,
    );
    const body = await readJson(response);
    if (!response.ok) throw new ProductRefusal(response.status, label, body);
    return body;
  }
}

/** The response envelope varies (`{ data }` from the interceptor, or the bare value). */
export function unwrap(body: unknown): unknown {
  if (body !== null && typeof body === "object" && "data" in body) {
    return (body as { data: unknown }).data;
  }
  return body;
}

// ---------------------------------------------------------------------------------------------
// Per-person sessions (D3: server delegation).
// ---------------------------------------------------------------------------------------------

interface Session {
  cookie: string;
  expiresAt: number;
}

/** Who the person is inside the application, read with their own session. */
export interface Person {
  email: string;
  name: string;
  roles: string[];
  isMaster: boolean;
}

/** A session is dropped this long before the product says it ends, so none is used as it expires. */
const EXPIRY_MARGIN_MS = 60_000;
/** Delegated sessions are cached at most this long, whatever the product grants. */
const MAX_SESSION_MS = 10 * 60_000;
const MAX_CACHED_PEOPLE = 1_000;

export class PersonSessions {
  private readonly app: Map<string, Session> = new Map();
  private readonly report: Map<string, Session> = new Map();
  private bridge: { until: number; value: string } | undefined;

  constructor(
    private readonly config: AppWithAIConfig,
    readonly appHttp: ProductHttp,
    readonly reportHttp: ProductHttp | undefined,
    private readonly clock: Clock = systemClock,
  ) {}

  /** D3: no verified e-mail means there is nobody to act as — refused, never guessed. */
  static emailOf(principal: ServicePrincipal | undefined): string {
    const email = principal?.email;
    if (email === undefined || email === "") {
      throw AppError.of("unauthorized",
        "your sign-in has no verified e-mail AppWithAI can match", { invariant: "I-8" });
    }
    return email;
  }

  /** Calls the application as this person; a 401 drops the session and re-delegates once. */
  async callApp(principal: ServicePrincipal | undefined, path: string,
    query?: Record<string, string>): Promise<unknown> {
    const email = PersonSessions.emailOf(principal);
    const headers = await this.bridgeHeader();
    const attempt = async () => this.appHttp.request(path, {
      cookie: (await this.appSession(email)).cookie, query, headers,
    });
    return this.withOneRetry(attempt, () => this.app.delete(email), path);
  }

  /**
   * ADR-0017: saves a person's change to one record, as them, against the version they read
   * (`If-Match`). The application judges it exactly as it judges its own form — field access, read-only
   * and required fields, field logic, rules, the lifecycle lock. Its refusal is the person's answer.
   */
  async patchApp(principal: ServicePrincipal | undefined, path: string,
    body: Record<string, unknown>, version: number): Promise<unknown> {
    return this.writeApp(principal, "PATCH", path, body, version, saveRefusal);
  }

  /** ADR-0018: presses one of a record's action buttons, as this person, at the version they saw. */
  async moveApp(principal: ServicePrincipal | undefined, path: string,
    body: Record<string, unknown>, version: number): Promise<unknown> {
    return this.writeApp(principal, "POST", path, body, version, moveRefusal);
  }

  /** ADR-0018: adds a record, as this person. */
  async createApp(principal: ServicePrincipal | undefined, path: string,
    body: Record<string, unknown>): Promise<unknown> {
    return this.writeApp(principal, "POST", path, body, undefined, createRefusal);
  }

  /** ADR-0021: sends a record to a colleague or a role, or finishes one that was sent to this person. */
  async sendApp(principal: ServicePrincipal | undefined, path: string,
    body: Record<string, unknown>): Promise<unknown> {
    return this.writeApp(principal, "POST", path, body, undefined, sendRefusal);
  }

  /**
   * One write. Only a 401 is tried again, once, with a new session: the application refused it at
   * the door, so nothing was written. A timeout is never retried — the write may have happened.
   */
  private async writeApp(principal: ServicePrincipal | undefined, method: "POST" | "PATCH", path: string,
    body: Record<string, unknown>, version: number | undefined,
    refusal: (e: ProductRefusal) => AppError): Promise<unknown> {
    const email = PersonSessions.emailOf(principal);
    const headers = {
      ...await this.bridgeHeader(),
      ...(version === undefined ? {} : { "if-match": `"${version}"` }),
    };
    const attempt = async () => this.appHttp.request(path, {
      method, cookie: (await this.appSession(email)).cookie, body, headers,
    });
    try {
      return await attempt();
    } catch (e) {
      if (!(e instanceof ProductRefusal)) throw e;
      if (e.status !== 401) throw refusal(e);
      this.app.delete(email);
      try {
        return await attempt();
      } catch (again) {
        throw again instanceof ProductRefusal ? refusal(again) : again;
      }
    }
  }

  /** Calls the reporting platform as this person; a 401 drops the session and re-delegates once. */
  async callReport(principal: ServicePrincipal | undefined, path: string,
    query?: Record<string, string>): Promise<unknown> {
    const email = PersonSessions.emailOf(principal);
    const http = this.reportHttp;
    if (http === undefined) {
      throw AppError.of("unavailable", "the reporting platform is not configured", { invariant: "I-9" });
    }
    const attempt = async () => http.request(path, {
      cookie: (await this.reportSession(principal, email)).cookie, query,
    });
    return this.withOneRetry(attempt, () => this.report.delete(email), path);
  }

  private async withOneRetry(
    attempt: () => Promise<unknown>, forget: () => void, label: string,
  ): Promise<unknown> {
    try {
      return await attempt();
    } catch (e) {
      if (!(e instanceof ProductRefusal)) throw e;
      if (e.status !== 401) throw errorForStatus(e.status, label);
      forget();
      try {
        return await attempt();
      } catch (again) {
        if (again instanceof ProductRefusal) throw errorForStatus(again.status, label);
        throw again;
      }
    }
  }

  private fresh(cache: Map<string, Session>, email: string): Session | undefined {
    const hit = cache.get(email);
    if (hit !== undefined && hit.expiresAt - EXPIRY_MARGIN_MS > this.clock.now().getTime()) return hit;
    cache.delete(email);
    return undefined;
  }

  private remember(cache: Map<string, Session>, email: string, session: Session): Session {
    if (cache.size >= MAX_CACHED_PEOPLE) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(email, session);
    return session;
  }

  private async appSession(email: string): Promise<Session> {
    const cached = this.fresh(this.app, email);
    if (cached !== undefined) return cached;
    const now = this.clock.now().getTime();
    const assertion = await signStatement(
      this.config.mobileBridgeSecret, { aud: "app-delegate", sub: email }, 60, now,
    );
    return this.remember(this.app, email,
      await this.delegate(this.appHttp, "/chat/delegate", assertion, now));
  }

  private async reportSession(principal: ServicePrincipal | undefined, email: string): Promise<Session> {
    const cached = this.fresh(this.report, email);
    if (cached !== undefined) return cached;
    const secret = this.config.chatBridgeSecret;
    const http = this.reportHttp;
    if (secret === undefined || http === undefined) {
      throw AppError.of("unavailable", "reporting delegation is not configured", { invariant: "I-9" });
    }
    // The roles come from the application a moment ago, read as this person — never from the device.
    const person = await this.person(principal);
    const now = this.clock.now().getTime();
    const assertion = await signStatement(secret, {
      aud: "report-delegate", sub: email, name: person.name, roles: person.roles, admin: person.isMaster,
      // ADR-0019: a session that reaches only what is switched on for the phone. The chat assistant
      // signs with the same secret and does not say this.
      channel: "mobile",
    }, 60, now);
    return this.remember(this.report, email, await this.delegate(http, "/chat/delegate", assertion, now));
  }

  /** The person as the application describes them (`/me`, `/me/permissions`). */
  async person(principal: ServicePrincipal | undefined): Promise<Person> {
    const me = unwrap(await this.callApp(principal, "/me")) as Record<string, unknown> | null;
    const email = typeof me?.["email"] === "string" ? me["email"] : PersonSessions.emailOf(principal);
    let roles = Array.isArray(me?.["sysRoles"]) ? (me["sysRoles"] as unknown[]) : undefined;
    let isMaster = me?.["isMaster"] === true;
    if (roles === undefined) {
      const permissions = unwrap(await this.callApp(principal, "/me/permissions")) as
        { access?: { roles?: unknown[] }; isMaster?: unknown } | null;
      roles = permissions?.access?.roles ?? [];
      isMaster = isMaster || permissions?.isMaster === true;
    }
    return {
      email: email.toLowerCase(),
      name: typeof me?.["name"] === "string" ? me["name"] : email,
      roles: roles.filter((r): r is string => typeof r === "string"),
      isMaster,
    };
  }

  private async delegate(http: ProductHttp, path: string, assertion: string, now: number): Promise<Session> {
    let body: unknown;
    try {
      body = await http.request(path, { method: "POST", body: { assertion } });
    } catch (e) {
      if (!(e instanceof ProductRefusal)) throw e;
      if (e.status === 404) {
        // The route only exists when the product holds the secret: a configuration fault, not the person's.
        throw AppError.of("unavailable", "AppWithAI does not accept delegation (secret not configured)", {
          invariant: "I-9",
        });
      }
      if (e.status >= 500 || e.status === 429) throw errorForStatus(e.status, "delegation");
      throw AppError.of("policy_denied", "AppWithAI has no active account for this sign-in", {
        invariant: "I-8",
      });
    }
    const reply = body as { setCookie?: unknown; expiresAt?: unknown } | null;
    const setCookie = Array.isArray(reply?.setCookie)
      ? reply.setCookie.filter((c): c is string => typeof c === "string") : [];
    if (setCookie.length === 0) {
      throw AppError.of("unavailable", "AppWithAI accepted the delegation but returned no session", {
        invariant: "I-9",
      });
    }
    const granted = typeof reply?.expiresAt === "number" ? reply.expiresAt : now + MAX_SESSION_MS;
    return {
      // `name=value` of each Set-Cookie, ready for a Cookie header.
      cookie: setCookie.map((c) => c.split(";")[0]?.trim() ?? "").filter((c) => c !== "").join("; "),
      expiresAt: Math.min(granted, now + MAX_SESSION_MS),
    };
  }

  /** Chat-only mode lets through what came through an assistant: this header says so. */
  private async bridgeHeader(): Promise<Record<string, string>> {
    const secret = this.config.chatBridgeSecret;
    if (secret === undefined) return {};
    const now = this.clock.now().getTime();
    if (this.bridge === undefined || this.bridge.until <= now) {
      this.bridge = {
        until: now + 240_000,
        value: await signStatement(secret, { aud: "bridge", sub: "assistant" }, 300, now),
      };
    }
    return { "x-chat-bridge": this.bridge.value };
  }
}
