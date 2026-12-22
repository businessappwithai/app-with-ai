/**
 * Delegated sign-in for a mobile agent — `POST /api/chat/delegate`.
 *
 * A MobileAI deployment answers people's questions from this application, as
 * them. Its server has verified who the person is (an OIDC token with a
 * verified e-mail) and asks this application for a session for that person,
 * with a statement signed by `MOBILE_BRIDGE_SECRET`:
 *
 *   <base64url(JSON)>.<base64url(HMAC-SHA256)>
 *   { aud: "app-delegate", sub: "<e-mail>", exp: <seconds>, jti: "<unique>" }
 *
 * — the same format as the chat assistant's statements (`chat-bridge.ts`), and
 * the same shape as the reporting platform's own delegate route.
 *
 * What it grants, and what it never does:
 *
 *  - **Nothing without the secret.** With `MOBILE_BRIDGE_SECRET` unset (or
 *    under 32 characters) the route answers 404, as if it did not exist.
 *  - **A separate secret.** It never accepts `CHAT_BRIDGE_SECRET`, and refuses
 *    to run when the two are the same: a holder of the secret can open a
 *    session as anyone, so it is kept to the one service that needs it.
 *  - **Only an existing, active person.** It never creates an account. The
 *    e-mail must name a Better Auth user whose `sys_user` is active; anyone else
 *    gets one answer (403), whether unknown or deactivated.
 *  - **Single use, short-lived.** `exp` is checked and every `jti` is
 *    remembered until it expires; a replay is refused.
 *  - **The person's own access, and no more than the phone's.** Every guard
 *    answers the session as it would the person's browser, roles and field
 *    access included, and it is then held to the windows switched on for the
 *    phone app and the routes that app uses (`mobile-channel.ts`), whoever the
 *    person is. Chat-only mode still applies to the calls made with it.
 */
import { chatBridgeSecret, verifyStatement } from './chat-bridge';

export const DELEGATE_AUDIENCE = 'app-delegate';
/** No assertion may live longer than this, whatever `exp` it carries. */
const MAX_ASSERTION_SECONDS = 300;

export function mobileBridgeSecret(env: Record<string, string | undefined> = process.env): string | null {
  const secret = env.MOBILE_BRIDGE_SECRET;
  if (!secret || secret.length < 32) return null;
  // D4: one secret per caller. Sharing the assistant's would let either one
  // stand in for the other.
  if (secret === chatBridgeSecret(env)) return null;
  return secret;
}

/** Remembers each `jti` until its statement expires: a statement is accepted once. */
export class ReplayGuard {
  private readonly seen = new Map<string, number>();

  accept(jti: string, exp: number, now: number = Date.now()): boolean {
    for (const [id, until] of this.seen) if (until <= now) this.seen.delete(id);
    if (this.seen.has(jti)) return false;
    this.seen.set(jti, exp * 1000);
    return true;
  }
}

export interface CookieAttributes {
  maxAge?: number;
  path?: string;
  domain?: string;
  secure?: boolean;
  httpOnly?: boolean;
  sameSite?: string | boolean;
}

/**
 * A session cookie signed the way Better Auth signs its own:
 * `<token>.<base64(HMAC-SHA256(secret, token))>`, URI-encoded. The session is
 * created through Better Auth's adapter rather than its sign-in endpoint, so
 * the cookie is written here.
 */
export async function signedSessionCookie(
  name: string,
  token: string,
  secret: string,
  attributes: CookieAttributes = {},
): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(token)));
  const value = encodeURIComponent(`${token}.${Buffer.from(signature).toString('base64')}`);

  const parts = [`${name}=${value}`, `Path=${attributes.path ?? '/'}`];
  if (typeof attributes.maxAge === 'number') parts.push(`Max-Age=${Math.floor(attributes.maxAge)}`);
  if (attributes.domain) parts.push(`Domain=${attributes.domain}`);
  if (attributes.httpOnly !== false) parts.push('HttpOnly');
  if (attributes.secure) parts.push('Secure');
  const sameSite = String(attributes.sameSite ?? 'lax').toLowerCase();
  parts.push(`SameSite=${sameSite === 'strict' ? 'Strict' : sameSite === 'none' ? 'None' : 'Lax'}`);
  return parts.join('; ');
}

/** What the route needs from Better Auth and the database, so the decision can be tested alone. */
export interface DelegatePorts {
  /** The Better Auth user with this e-mail (lower-cased), or null. */
  findUser(email: string): Promise<{ id: string; sysUserId?: string | null } | null>;
  /** Whether the person's `sys_user` is active — by id when linked, else by e-mail. */
  isActive(user: { id: string; sysUserId?: string | null }, email: string): Promise<boolean>;
  /** Creates a session; the token and its expiry. */
  createSession(userId: string): Promise<{ token: string; expiresAt: Date | string | number } | null>;
  /** Better Auth's session cookie name, attributes and signing secret. */
  cookie(): Promise<{ name: string; attributes: CookieAttributes; secret: string }>;
}

export interface DelegateAnswer {
  status: number;
  body: Record<string, unknown>;
  /** Who was signed in, for the audit trail. */
  userId?: string;
}

const refused = (status: number, message: string): DelegateAnswer => ({
  status,
  body: { success: false, error: { code: 'REFUSED', message } },
});

/** The whole decision, from the request body to the answer. */
export async function delegate(input: {
  body: unknown;
  ports: DelegatePorts;
  guard: ReplayGuard;
  env?: Record<string, string | undefined>;
  now?: number;
}): Promise<DelegateAnswer> {
  const now = input.now ?? Date.now();
  const secret = mobileBridgeSecret(input.env);
  if (!secret) return refused(404, 'Not found');

  const body = input.body as { assertion?: unknown } | null | undefined;
  const assertion = typeof body?.assertion === 'string' ? body.assertion : null;
  const claims = await verifyStatement(secret, assertion, DELEGATE_AUDIENCE, now);
  const jti = claims?.jti;
  if (!claims || typeof jti !== 'string' || jti.length === 0) {
    return refused(401, 'The assertion was not accepted.');
  }
  if (claims.exp * 1000 - now > MAX_ASSERTION_SECONDS * 1000) {
    return refused(401, 'The assertion was not accepted.');
  }
  if (!input.guard.accept(jti, claims.exp, now)) return refused(401, 'The assertion was not accepted.');

  const email = claims.sub.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) return refused(400, 'The assertion names nobody.');

  // One answer for "no such person" and "deactivated": the caller learns
  // nothing about who has an account.
  const user = await input.ports.findUser(email);
  if (!user || !(await input.ports.isActive(user, email))) {
    return refused(403, 'There is no active account for this person.');
  }

  const session = await input.ports.createSession(user.id);
  if (!session) return refused(500, 'The session could not be created.');
  const cookie = await input.ports.cookie();
  return {
    status: 200,
    userId: user.id,
    body: {
      success: true,
      setCookie: [await signedSessionCookie(cookie.name, session.token, cookie.secret, cookie.attributes)],
      expiresAt: new Date(session.expiresAt).getTime(),
    },
  };
}
