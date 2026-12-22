import { createRemoteJWKSet, errors, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from "jose";
import {
  AppError, err, isUuid, ok,
  type AuthContext, type AuthHeaders, type Authenticator, type Result,
} from "@lap/agent-domain";
import { type Logger, nullLogger } from "@lap/shared-kernel";
import { bearerToken } from "./bearer.js";

export type SigningAlgorithm =
  | "ES256" | "ES384" | "RS256" | "RS384" | "RS512" | "PS256" | "PS384" | "PS512" | "EdDSA";

export interface JwtAuthenticatorOptions {
  issuer: string;
  audience: string;
  /** Resolves the verification key for a token: a remote JWKS in production, a local set in tests. */
  keys: JWTVerifyGetKey;
  /** Asymmetric only. The token's own `alg` header is never trusted to choose. */
  algorithms?: readonly SigningAlgorithm[];
  /** Claim carrying the tenant. Namespaced names (`https://example.com/tenant_id`) are fine. */
  tenantClaim?: string;
  clockToleranceS?: number;
  /** Reject tokens older than this (needs `iat`). Guards against an issuer minted with long lives. */
  maxTokenAgeS?: number | undefined;
  logger?: Logger;
}

/** Remote JWKS with a bounded fetch (I-9) and jose's caching and refetch cooldown. */
export function remoteKeys(
  jwksUrl: string,
  options: { timeoutMs?: number; cooldownMs?: number } = {},
): JWTVerifyGetKey {
  return createRemoteJWKSet(new URL(jwksUrl), {
    timeoutDuration: options.timeoutMs ?? 3000,
    cooldownDuration: options.cooldownMs ?? 30_000,
  });
}

/** Errors that mean "this token is not acceptable", as opposed to "we could not check it". */
const TOKEN_REJECTED = [
  errors.JWTExpired,
  errors.JWTClaimValidationFailed,
  errors.JWTInvalid,
  errors.JWSInvalid,
  errors.JWSSignatureVerificationFailed,
  errors.JOSEAlgNotAllowed,
  errors.JOSENotSupported,
  errors.JWKSNoMatchingKey,
  errors.JWKSMultipleMatchingKeys,
] as const;

/**
 * Part II §89 — verifies a short-lived access token issued by an identity provider. The server
 * never learns a password or a refresh token; it checks a signature against published keys.
 *
 * Failure semantics (I-9): a bad token is `unauthorized`; an issuer whose keys cannot be fetched is
 * `unavailable`, because telling a legitimate caller their token is invalid when the real problem
 * is ours would send them into a pointless re-login loop. Both fail closed.
 */
export class JwtAuthenticator implements Authenticator {
  private readonly algorithms: readonly SigningAlgorithm[];
  private readonly tenantClaim: string;
  private readonly log: Logger;

  constructor(private readonly options: JwtAuthenticatorOptions) {
    this.algorithms = options.algorithms ?? ["ES256", "RS256"];
    this.tenantClaim = options.tenantClaim ?? "tenant_id";
    this.log = options.logger ?? nullLogger;
  }

  async authenticate(headers: AuthHeaders): Promise<Result<AuthContext>> {
    const token = bearerToken(headers);
    if (token === undefined) {
      return err(AppError.of("unauthorized", "missing bearer token", { invariant: "I-7" }));
    }

    try {
      const { payload } = await jwtVerify(token, this.options.keys, {
        issuer: this.options.issuer,
        audience: this.options.audience,
        algorithms: [...this.algorithms],
        clockTolerance: this.options.clockToleranceS ?? 5,
        requiredClaims: ["exp", "sub"],
        ...(this.options.maxTokenAgeS === undefined
          ? {} : { maxTokenAge: `${this.options.maxTokenAgeS}s` }),
      });
      return this.contextFrom(payload);
    } catch (e) {
      return err(this.classify(e));
    }
  }

  private contextFrom(payload: JWTPayload): Result<AuthContext> {
    const tenant = payload[this.tenantClaim];
    if (!isUuid(tenant)) {
      return err(AppError.of("unauthorized", `token has no valid ${this.tenantClaim} claim`, {
        invariant: "I-7",
      }));
    }
    const subject = payload.sub;
    if (typeof subject !== "string" || subject === "" || payload.exp === undefined) {
      return err(AppError.of("unauthorized", "token has no subject", { invariant: "I-7" }));
    }
    const email = verifiedEmail(payload);
    return ok({
      tenantId: tenant,
      subjectId: subject,
      scopes: scopesOf(payload),
      expiresAt: new Date(payload.exp * 1000).toISOString(),
      ...(email === undefined ? {} : { email }),
    });
  }

  private classify(e: unknown): AppError {
    if (TOKEN_REJECTED.some((type) => e instanceof type)) {
      const code = e instanceof errors.JOSEError ? e.code : "ERR_UNKNOWN";
      // The code names the reason (expired, bad signature, wrong audience) without echoing the token.
      return AppError.of("unauthorized", `invalid access token (${code})`, { invariant: "I-7" });
    }
    this.log.warn("identity provider keys unavailable", {
      error: e instanceof Error ? e.name : "unknown",
    });
    return AppError.of("unavailable", "could not verify the access token: issuer keys unavailable", {
      invariant: "I-9", cause: e,
    });
  }
}

/** OAuth `scope` is a space-delimited string; some issuers emit `scp` as an array instead. */
function scopesOf(payload: JWTPayload): string[] {
  const claim = payload["scope"] ?? payload["scp"];
  if (typeof claim === "string") return claim.split(/\s+/).filter((s) => s !== "");
  if (Array.isArray(claim)) return claim.filter((s): s is string => typeof s === "string");
  return [];
}

/**
 * ADR-0014: the e-mail is what an AppWithAI product is asked to act as, so it is taken only when
 * the issuer vouches for it. `email_verified` must be the boolean `true` — a missing claim, the
 * string "true" or an unverified address all leave the context without one.
 */
function verifiedEmail(payload: JWTPayload): string | undefined {
  const email = payload["email"];
  if (payload["email_verified"] !== true || typeof email !== "string") return undefined;
  const trimmed = email.trim().toLowerCase();
  return /^[^\s@]{1,64}@[^\s@]{1,190}$/.test(trimmed) ? trimmed : undefined;
}
