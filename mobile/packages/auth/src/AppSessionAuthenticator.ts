import {
  AppError, err, isUuid, ok,
  type AuthContext, type AuthHeaders, type Authenticator, type Result,
} from "@lap/agent-domain";
import { type Clock, type Logger, nullLogger, systemClock, withTimeout } from "@lap/shared-kernel";

/**
 * ADR-0015 — `AUTH_MODE=appwithai`: the caller is whoever the AppWithAI-generated application says
 * its session cookie belongs to.
 *
 * A generated application has no identity provider; its people sign in with Better Auth. The mobile
 * site is served on the same origin as the application's `/api/auth/*` (MobileAI `deploy/`), so the
 * person signs in there and the browser carries the application's HttpOnly session cookie to
 * `/api/v1/*`. This adapter forwards that cookie to the application's own `GET /api/me`, which runs
 * the application's session guard — the same check every application request gets, including the
 * refusal of a deactivated account (Better Auth's `get-session` does not make it; D4).
 *
 * - 200 → tenant `APPWITHAI_TENANT_ID` (I-7: one deployment answers one tenant), subject = the
 *   application's user id, e-mail = the session's e-mail. The application vouches for its own
 *   account, and the e-mail is only ever used to delegate back to that same deployment (ADR-0015).
 * - 401 / 403 → `unauthorized`: the person is signed out (the device wipes its data).
 * - 5xx, 429, a timeout or a refused connection → `unavailable` (I-9, I-13). An outage of the
 *   application must never read as "signed out", or it would wipe every phone's offline data.
 * - A good answer is cached for 30 s by a hash of the cookie (D5), so a deactivation reaches the
 *   phone within that bound. A refusal is never cached and drops the entry.
 */
export interface AppSessionAuthenticatorOptions {
  /** The generated backend, e.g. `http://backend:4001` (its API is under `/api`). */
  appUrl: string;
  /** I-7: the tenant every identity from this application belongs to. */
  tenantId: string;
  /**
   * Signs the `x-chat-bridge` header (`aud: bridge`), so the application's chat-only mode does not
   * refuse the check. Optional: without it the check works unless chat-only mode is on.
   */
  chatBridgeSecret?: string | undefined;
  timeoutMs?: number;
  cacheTtlMs?: number;
  cacheMaxEntries?: number;
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
  clock?: Clock;
  logger?: Logger;
}

/** The answer of the application's `GET /api/me`: `{ data: { id, email, … } }`. */
interface MeAnswer {
  data?: { id?: unknown; email?: unknown } | null;
}

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}$/;
const SESSION_COOKIE = /(^|;\s*)(__Secure-)?[A-Za-z0-9_.-]*session_token=/;
const encoder = new TextEncoder();

export class AppSessionAuthenticator implements Authenticator {
  private readonly cache = new Map<string, { context: AuthContext; until: number }>();
  private readonly timeoutMs: number;
  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly clock: Clock;
  private readonly log: Logger;
  private readonly fetchImpl: (url: string, init: RequestInit) => Promise<Response>;
  private readonly meUrl: string;

  constructor(private readonly options: AppSessionAuthenticatorOptions) {
    if (!isUuid(options.tenantId)) {
      throw AppError.of("validation", "APPWITHAI_TENANT_ID must be a uuid", { invariant: "I-7" });
    }
    this.timeoutMs = options.timeoutMs ?? 3000;
    this.ttlMs = options.cacheTtlMs ?? 30_000;
    this.maxEntries = options.cacheMaxEntries ?? 1000;
    this.clock = options.clock ?? systemClock;
    this.log = options.logger ?? nullLogger;
    this.fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
    this.meUrl = `${options.appUrl.replace(/\/+$/, "")}/api/me`;
  }

  async authenticate(headers: AuthHeaders): Promise<Result<AuthContext>> {
    const cookie = cookieHeader(headers);
    if (cookie === undefined || !SESSION_COOKIE.test(cookie)) {
      return err(AppError.of("unauthorized", "not signed in to the application", {
        invariant: "I-7",
      }));
    }

    const key = await sha256(cookie);
    const now = this.clock.now().getTime();
    const hit = this.cache.get(key);
    if (hit !== undefined && hit.until > now) return ok(hit.context);
    this.cache.delete(key);

    let response: Response;
    try {
      const bridge = await this.bridgeHeader(now);
      response = await withTimeout(
        () => this.fetchImpl(this.meUrl, {
          method: "GET",
          headers: { cookie, accept: "application/json", ...bridge },
          redirect: "manual",
        }),
        this.timeoutMs,
        "appwithai session check",
      );
    } catch (e) {
      // Unreachable or slow: we could not check, which is not the caller's fault (I-9, F-E).
      this.log.warn("application session check unavailable", {
        error: e instanceof Error ? e.name : "unknown",
      });
      return err(AppError.of("unavailable", "could not check the application session", {
        invariant: "I-9", cause: e,
      }));
    }

    if (response.status === 401 || response.status === 403) {
      return err(AppError.of("unauthorized", "the application session is not valid", {
        invariant: "I-7",
      }));
    }
    if (!response.ok) {
      return err(AppError.of("unavailable", `the application answered ${response.status}`, {
        invariant: "I-9",
      }));
    }

    let body: MeAnswer;
    try {
      body = await withTimeout(() => response.json() as Promise<MeAnswer>, this.timeoutMs, "appwithai /api/me body");
    } catch (e) {
      return err(AppError.of("unavailable", "the application's answer could not be read", {
        invariant: "I-9", cause: e,
      }));
    }
    const id = body.data?.id;
    const email = typeof body.data?.email === "string" ? body.data.email.trim().toLowerCase() : "";
    if ((typeof id !== "string" && typeof id !== "number") || String(id) === "") {
      return err(AppError.of("unauthorized", "the application session names nobody", {
        invariant: "I-7",
      }));
    }

    const context: AuthContext = {
      tenantId: this.options.tenantId,
      subjectId: String(id),
      scopes: [],
      expiresAt: new Date(now + this.ttlMs).toISOString(),
      ...(EMAIL.test(email) ? { email } : {}),
    };
    this.remember(key, context, now);
    return ok(context);
  }

  private remember(key: string, context: AuthContext, now: number): void {
    if (this.cache.size >= this.maxEntries) {
      for (const [k, v] of this.cache) if (v.until <= now) this.cache.delete(k);
      // Still full: drop the oldest insertion (a Map iterates in insertion order).
      while (this.cache.size >= this.maxEntries) {
        const oldest = this.cache.keys().next().value;
        if (oldest === undefined) break;
        this.cache.delete(oldest);
      }
    }
    this.cache.set(key, { context, until: now + this.ttlMs });
  }

  /** `x-chat-bridge: <b64url(JSON)>.<b64url(HMAC)>`, `aud: bridge`, one minute (ADR-0014 format). */
  private async bridgeHeader(now: number): Promise<Record<string, string>> {
    const secret = this.options.chatBridgeSecret;
    if (secret === undefined || secret.length < 32) return {};
    const payload = {
      aud: "bridge",
      sub: "mobile-agent",
      exp: Math.floor(now / 1000) + 60,
      jti: base64Url(crypto.getRandomValues(new Uint8Array(16))),
    };
    const body = base64Url(encoder.encode(JSON.stringify(payload)));
    const key = await crypto.subtle.importKey(
      "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
    );
    const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(body)));
    return { "x-chat-bridge": `${body}.${base64Url(mac)}` };
  }
}

function cookieHeader(headers: AuthHeaders): string | undefined {
  const raw = headers["cookie"];
  if (typeof raw === "string") return raw === "" ? undefined : raw;
  if (Array.isArray(raw) && raw.length > 0) return raw.join("; ");
  return undefined;
}

async function sha256(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
  return base64Url(digest);
}

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
