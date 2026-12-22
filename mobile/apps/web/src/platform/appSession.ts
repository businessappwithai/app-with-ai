import { AppError } from "@lap/agent-domain";
import { withTimeout } from "@lap/shared-kernel";

/**
 * ADR-0015 — signing in on the phone web app of an AppWithAI deployment (`AUTH_MODE=appwithai`).
 *
 * The mobile site shares an origin with the generated application's `/api/auth/*` (MobileAI
 * `deploy/`), so the person signs in with their application e-mail and password and the
 * application sets its own HttpOnly session cookie. Script never sees it; the browser sends it to
 * `/api/v1/*`, where the server checks it at the application's `/api/me` (`AppSessionAuthenticator`).
 *
 * The device asks the server who it is (`GET /api/v1/session`) rather than the application, so it
 * gets the server's three answers: signed in, signed out (401: wipe, then sign in), or unreachable
 * (503 or no network: carry on with this device's data, I-13).
 */
/**
 * The application's session cookie is HttpOnly and set for this origin only, so every call that has
 * to carry it — the session check and the platform's `/api/v1/data/fetch` alike — must go to this
 * origin. Without `AGENT_API_URL` the platform would fall back to `http://localhost:8787`, a
 * different origin the browser sends no cookie to, and every business question would be refused
 * as "not signed in". So in this mode an unset agent URL means this origin, for both.
 */
export function appWithAIEnv(
  env: Readonly<Record<string, string | undefined>>,
  origin: string,
): Record<string, string | undefined> {
  const configured = env["AGENT_API_URL"]?.trim();
  return { ...env, AGENT_API_URL: configured === undefined || configured === "" ? origin : configured };
}

export type SessionState =
  | { kind: "signed_in"; subjectId: string; email?: string }
  | { kind: "signed_out" }
  | { kind: "unreachable" };

export type SignInResult = { ok: true } | { ok: false; message: string };

export interface AppSessionClient {
  check(): Promise<SessionState>;
  signIn(email: string, password: string): Promise<SignInResult>;
  signOut(): Promise<void>;
}

export interface AppSessionClientOptions {
  /** The agent API, e.g. `https://app.example.com` (its routes are under `/api/v1`). */
  apiBase: string;
  /** The application's auth, on the same origin: `/api/auth` by default. */
  authBase?: string;
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
  timeoutMs?: number;
}

export function appSessionClient(options: AppSessionClientOptions): AppSessionClient {
  const fetchImpl = options.fetchImpl ?? ((url, init) => fetch(url, init));
  const timeoutMs = options.timeoutMs ?? 8000;
  const api = options.apiBase.replace(/\/+$/, "");
  const auth = (options.authBase ?? `${api}/api/auth`).replace(/\/+$/, "");
  const call = (url: string, init: RequestInit, label: string) =>
    withTimeout(() => fetchImpl(url, { credentials: "same-origin", ...init }), timeoutMs, label);

  return {
    async check() {
      let res: Response;
      try {
        res = await call(`${api}/api/v1/session`, { headers: { accept: "application/json" } }, "session check");
      } catch {
        return { kind: "unreachable" };
      }
      if (res.status === 401 || res.status === 403) return { kind: "signed_out" };
      if (!res.ok) return { kind: "unreachable" };
      try {
        const body = await res.json() as { subjectId?: unknown; email?: unknown };
        if (typeof body.subjectId !== "string" || body.subjectId === "") return { kind: "signed_out" };
        return {
          kind: "signed_in",
          subjectId: body.subjectId,
          ...(typeof body.email === "string" ? { email: body.email } : {}),
        };
      } catch {
        return { kind: "unreachable" };
      }
    },

    async signIn(email, password) {
      let res: Response;
      try {
        res = await call(`${auth}/sign-in/email`, {
          method: "POST",
          headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ email: email.trim(), password }),
        }, "sign in");
      } catch {
        return { ok: false, message: "Can't reach the application. Check your connection and try again." };
      }
      if (res.ok) return { ok: true };
      if (res.status === 429) return { ok: false, message: "Too many attempts. Wait a minute and try again." };
      if (res.status >= 500) return { ok: false, message: "The application could not sign you in right now." };
      // One answer for a wrong password and an unknown address, as the application gives.
      return { ok: false, message: "That e-mail and password were not accepted." };
    },

    async signOut() {
      try {
        const res = await call(`${auth}/sign-out`, {
          method: "POST", headers: { "content-type": "application/json" }, body: "{}",
        }, "sign out");
        if (!res.ok && res.status !== 401) {
          throw AppError.of("unavailable", `the application answered ${res.status} to sign-out`);
        }
      } catch (e) {
        throw AppError.from(e, "unavailable");
      }
    },
  };
}

/** Who last used this device, so a different person never opens the previous one's data. */
export interface RememberedSubject {
  get(): string | undefined;
  set(subjectId: string): void;
  clear(): void;
}

export function localStorageSubject(key = "lap-appwithai-subject"): RememberedSubject {
  const store = (): Storage | undefined => {
    try { return globalThis.localStorage; } catch { return undefined; }
  };
  return {
    get: () => store()?.getItem(key) ?? undefined,
    set: (subjectId) => { store()?.setItem(key, subjectId); },
    clear: () => { store()?.removeItem(key); },
  };
}

export type AppSignInPrompt = (state: {
  error?: string;
  busy: boolean;
  submit: (email: string, password: string) => void;
}) => void;

export interface AppSessionOutcome {
  subjectId: string;
  /** Opened from this device's data because the server could not be reached (I-13). */
  offline: boolean;
}

/**
 * Resolves once someone is signed in, or once the device can open the last person's data offline.
 * `wipe` erases this device's key and data (ADR-0012); it runs when the server says the remembered
 * person is signed out or deactivated, and when a different person signs in on this device.
 */
export async function ensureAppSession(
  client: AppSessionClient,
  remembered: RememberedSubject,
  prompt: AppSignInPrompt,
  wipe: () => Promise<void>,
): Promise<AppSessionOutcome> {
  let error: string | undefined;
  let justSignedIn = false;
  for (;;) {
    const state = await client.check();
    const last = remembered.get();
    const signedInNow = justSignedIn;
    justSignedIn = false;

    if (state.kind === "signed_in") {
      if (last !== undefined && last !== state.subjectId) await wipe();
      remembered.set(state.subjectId);
      return { subjectId: state.subjectId, offline: false };
    }

    if (state.kind === "unreachable") {
      // Offline is a mode (I-13): the last person keeps working from this device's sealed data.
      if (last !== undefined) return { subjectId: last, offline: true };
      error = "Can't reach the application. Check your connection and try again.";
    } else if (signedInNow) {
      // The application took the password but its guard refuses the session (deactivated, or no
      // access): say so rather than show an empty form again.
      error = "Your account can't use this app. Ask your administrator.";
    } else if (last !== undefined) {
      // Signed out elsewhere, expired or deactivated: this device's copy goes with the session.
      await wipe();
      remembered.clear();
    }

    const attempt = await new Promise<{ email: string; password: string }>((resolve) => {
      prompt({
        ...(error === undefined ? {} : { error }),
        busy: false,
        submit: (email, password) => resolve({ email, password }),
      });
    });
    prompt({ busy: true, submit: () => undefined });
    if (attempt.email.trim() === "" || attempt.password === "") {
      error = "Enter your e-mail and password.";
      continue;
    }
    const result = await client.signIn(attempt.email, attempt.password);
    justSignedIn = result.ok;
    error = result.ok ? undefined : result.message;
  }
}
