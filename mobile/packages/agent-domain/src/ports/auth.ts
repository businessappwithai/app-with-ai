import type { Result } from "../result.js";
import type { TenantId } from "../types/index.js";

/**
 * Part II §89 — who is calling, established by verifying a credential rather than asserted by the
 * caller. Tenant and subject come from here and from nowhere else (I-7, I-8).
 */
export interface AuthContext {
  tenantId: TenantId;
  /** The verified subject (`sub`): a user, device or service principal. */
  subjectId: string;
  /** Scopes granted to the credential. Carried now; per-route enforcement follows with policy work. */
  scopes: readonly string[];
  /** ISO-8601 instant at which the credential stops being valid. */
  expiresAt: string;
  /**
   * The subject's e-mail, present only when the identity provider marked it verified
   * (`email_verified: true`). ADR-0014: it is what an AppWithAI product is asked to act as, so an
   * unverified address must never reach here — anyone could claim one.
   */
  email?: string | undefined;
}

/** Request headers with lower-cased names. Keeps the port free of any HTTP library. */
export type AuthHeaders = Readonly<Record<string, string | readonly string[] | undefined>>;

export interface Authenticator {
  /**
   * Resolves the caller's identity. Fails with `unauthorized` when the credential is absent or
   * invalid, and with `unavailable` when it could not be checked (an unreachable issuer is not the
   * caller's fault, and must not look like a bad token). Never throws, never logs the credential.
   */
  authenticate(headers: AuthHeaders): Promise<Result<AuthContext>>;
}

/**
 * Supplies a short-lived access token to the device's HTTP clients. The host application owns the
 * login flow and the refresh token; the platform only ever sees the access token (§89: no
 * long-lived enterprise credentials on the phone).
 */
export type AccessTokenProvider = () => Promise<string | undefined>;
