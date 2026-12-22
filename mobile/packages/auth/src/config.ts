import { z } from "zod";
import { AppError, type Authenticator } from "@lap/agent-domain";
import { type Clock, type EnvSource, type Logger, defaultEnv, nullLogger, systemClock } from "@lap/shared-kernel";
import { DevHeaderAuthenticator } from "./DevHeaderAuthenticator.js";
import { JwtAuthenticator, remoteKeys } from "./JwtAuthenticator.js";
import { AppSessionAuthenticator } from "./AppSessionAuthenticator.js";

const ALGORITHMS = [
  "ES256", "ES384", "RS256", "RS384", "RS512", "PS256", "PS384", "PS512", "EdDSA",
] as const;

const oidc = z.object({
  mode: z.literal("oidc"),
  issuer: z.string().url(),
  audience: z.string().min(1),
  jwksUrl: z.string().url(),
  tenantClaim: z.string().min(1).default("tenant_id"),
  algorithms: z.array(z.enum(ALGORITHMS)).min(1),
  clockToleranceS: z.coerce.number().int().min(0).max(300).default(5),
  maxTokenAgeS: z.coerce.number().int().positive().optional(),
  jwksTimeoutMs: z.coerce.number().int().positive().default(3000),
});

// ADR-0015: the AppWithAI-generated application's own session, checked at its `/api/me`.
const appwithai = z.object({
  mode: z.literal("appwithai"),
  appUrl: z.string().url(),
  tenantId: z.string().uuid(),
  chatBridgeSecret: z.string().min(32).optional(),
  timeoutMs: z.coerce.number().int().positive().default(3000),
  cacheTtlMs: z.coerce.number().int().min(0).max(300_000).default(30_000),
});

const schema = z.discriminatedUnion("mode", [z.object({ mode: z.literal("dev") }), oidc, appwithai]);

export type AuthConfig = z.infer<typeof schema>;

/**
 * Reads AUTH_* from the environment. There is deliberately no default mode: a deployment that
 * forgets to configure authentication must fail to start, not run open (ADR-0010).
 */
export function loadAuthConfig(env: EnvSource = defaultEnv()): AuthConfig {
  // `.env.example` ships empty values; an empty string means "not set", not "zero" or "".
  const v = (value: string | undefined): string | undefined => (value === "" ? undefined : value);
  const mode = v(env.AUTH_MODE);
  if (mode !== "oidc" && mode !== "dev" && mode !== "appwithai") {
    throw AppError.of("validation", "AUTH_MODE must be set to 'oidc', 'appwithai' or 'dev'", {
      invariant: "I-7",
    });
  }
  if (mode === "dev" && env.NODE_ENV === "production") {
    throw AppError.of(
      "validation",
      "AUTH_MODE=dev trusts a self-asserted tenant header and is refused when NODE_ENV=production",
      { invariant: "I-7" },
    );
  }

  const parsed = schema.safeParse(mode === "appwithai" ? {
    mode,
    appUrl: v(env.APPWITHAI_APP_URL),
    tenantId: v(env.APPWITHAI_TENANT_ID),
    chatBridgeSecret: v(env.CHAT_BRIDGE_SECRET),
    timeoutMs: v(env.AUTH_SESSION_TIMEOUT_MS),
    cacheTtlMs: v(env.AUTH_SESSION_CACHE_MS),
  } : {
    mode,
    issuer: v(env.AUTH_ISSUER),
    audience: v(env.AUTH_AUDIENCE),
    jwksUrl: v(env.AUTH_JWKS_URL),
    tenantClaim: v(env.AUTH_TENANT_CLAIM),
    algorithms: (v(env.AUTH_ALGORITHMS) ?? "ES256,RS256").split(",").map((a) => a.trim()).filter(Boolean),
    clockToleranceS: v(env.AUTH_CLOCK_TOLERANCE_S),
    maxTokenAgeS: v(env.AUTH_MAX_TOKEN_AGE_S),
    jwksTimeoutMs: v(env.AUTH_JWKS_TIMEOUT_MS),
  });
  if (!parsed.success) {
    throw AppError.of("validation", `invalid authentication configuration: ${parsed.error.issues
      .map((i) => `${i.path.join(".") || "AUTH_MODE"}: ${i.message}`).join("; ")}`, {
      invariant: "I-7",
    });
  }
  return parsed.data;
}

export interface CreateAuthenticatorOptions {
  logger?: Logger;
  clock?: Clock;
}

export function createAuthenticator(
  config: AuthConfig,
  options: CreateAuthenticatorOptions = {},
): Authenticator {
  if (config.mode === "dev") return new DevHeaderAuthenticator(options.clock ?? systemClock);
  if (config.mode === "appwithai") {
    return new AppSessionAuthenticator({
      appUrl: config.appUrl,
      tenantId: config.tenantId,
      chatBridgeSecret: config.chatBridgeSecret,
      timeoutMs: config.timeoutMs,
      cacheTtlMs: config.cacheTtlMs,
      clock: options.clock ?? systemClock,
      logger: options.logger ?? nullLogger,
    });
  }
  return new JwtAuthenticator({
    issuer: config.issuer,
    audience: config.audience,
    keys: remoteKeys(config.jwksUrl, { timeoutMs: config.jwksTimeoutMs }),
    algorithms: config.algorithms,
    tenantClaim: config.tenantClaim,
    clockToleranceS: config.clockToleranceS,
    maxTokenAgeS: config.maxTokenAgeS,
    logger: options.logger ?? nullLogger,
  });
}
