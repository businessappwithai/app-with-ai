import { randomBytes } from "node:crypto";
import type { Authenticator } from "@lap/agent-domain";
import { createAuthenticator, loadAuthConfig } from "@lap/auth";
import { loadAppWithAIConfig } from "@lap/service-gateway";
import { ConsoleLogger, loadRateLimits, parseAllowedOrigins } from "@lap/shared-kernel";
import { AgentApi } from "./server.js";
import { PgServerStore } from "./PgServerStore.js";
import { ShapeProxy } from "./ShapeProxy.js";
import { InMemoryServerStore, type ServerStore } from "./store.js";

const logger = new ConsoleLogger(
  (process.env["LOG_LEVEL"] as "debug" | "info" | "warn" | "error" | undefined) ?? "info",
);

// ADR-0010: there is no default auth mode. A deployment that forgets to configure authentication
// must fail to start rather than serve every tenant to anyone who can reach the port.
let authenticator: Authenticator;
let authMode: "dev" | "oidc" | "appwithai";
try {
  const authConfig = loadAuthConfig(process.env);
  authMode = authConfig.mode;
  if (authConfig.mode === "dev") {
    logger.warn("AUTH_MODE=dev: the tenant is taken from x-tenant-id, which is self-asserted");
  }
  if (authConfig.mode === "appwithai") {
    // ADR-0015: the application's own session; served on its origin, so no CORS is needed.
    logger.info("AUTH_MODE=appwithai: identities come from the application's /api/me");
  }
  authenticator = createAuthenticator(authConfig, { logger });
} catch (e) {
  logger.error("agent-api cannot start: authentication is not configured", { error: String(e) });
  process.exit(1);
}

// I-2: PostgreSQL is the system of record wherever one is configured. The in-memory store exists
// so the stack can be exercised without a database, not as a deployment option.
const databaseUrl = process.env["DATABASE_URL"];
const store: ServerStore = databaseUrl === undefined
  ? new InMemoryServerStore()
  : new PgServerStore({ connectionString: databaseUrl });

if (databaseUrl === undefined) {
  logger.warn("no DATABASE_URL: running with the in-memory store, nothing is durable");
}

// ADR-0011: devices reach Electric only through this server. Without ELECTRIC_URL the shape route
// answers 503 and devices carry on from their local data (I-13).
let shapes: ShapeProxy | undefined;
const electricUrl = process.env["ELECTRIC_URL"] || undefined;
if (electricUrl === undefined) {
  logger.warn("no ELECTRIC_URL: shape sync is disabled");
} else {
  let handleKey = process.env["SHAPE_HANDLE_KEY"] || undefined;
  if (handleKey === undefined) {
    if (authMode !== "dev") {
      logger.error("agent-api cannot start: SHAPE_HANDLE_KEY is required when ELECTRIC_URL is set");
      process.exit(1);
    }
    // Local development: handles simply stop being valid on restart and devices refetch.
    handleKey = randomBytes(32).toString("base64url");
    logger.warn("no SHAPE_HANDLE_KEY: using an ephemeral key, shape handles will not survive a restart");
  }
  try {
    shapes = new ShapeProxy({
      upstreamUrl: electricUrl,
      handleKey,
      upstreamSecret: process.env["ELECTRIC_SECRET"] || undefined,
      logger,
    });
  } catch (e) {
    logger.error("agent-api cannot start: invalid shape proxy configuration", { error: String(e) });
    process.exit(1);
  }
}

// CORS: which browser origins may read responses. Unset in oidc mode means none; "*" is for local
// development only and is refused outside it.
let allowedOrigins: string[];
let rateLimit: ReturnType<typeof loadRateLimits>;
try {
  allowedOrigins = parseAllowedOrigins(process.env["CORS_ALLOWED_ORIGINS"]);
  if (authMode === "dev" && allowedOrigins.length === 0) allowedOrigins = ["*"];
  if (authMode !== "dev" && allowedOrigins.includes("*")) {
    throw new Error("CORS_ALLOWED_ORIGINS=* is for AUTH_MODE=dev only; list the origins that serve the app");
  }
  rateLimit = loadRateLimits(process.env);
} catch (e) {
  logger.error("agent-api cannot start: invalid CORS or rate-limit configuration", { error: String(e) });
  process.exit(1);
}
if (allowedOrigins.length === 0) {
  logger.warn("no CORS_ALLOWED_ORIGINS: browsers on other origins cannot read responses");
}
if (rateLimit === undefined) logger.warn("RATE_LIMIT_PER_MINUTE=0: request rate limiting is off");

// ADR-0014: AppWithAI is optional; half a configuration refuses to start (I-12: env only).
let appwithai: ReturnType<typeof loadAppWithAIConfig>;
try {
  appwithai = loadAppWithAIConfig(process.env);
} catch (e) {
  logger.error("agent-api cannot start: invalid AppWithAI configuration", { error: String(e) });
  process.exit(1);
}

const api = new AgentApi({
  ...(appwithai === undefined ? {} : { appwithai }),
  logger,
  store,
  authenticator,
  shapes,
  ...(allowedOrigins.length === 0 ? {} : { cors: { allowedOrigins } }),
  ...(rateLimit === undefined ? {} : { rateLimit }),
  // An empty value (as `.env.example` ships it) means unset, not an empty base URL.
  ...(process.env["SHIPPING_BASE_URL"] ? { shippingBaseUrl: process.env["SHIPPING_BASE_URL"] } : {}),
  ...(process.env["SHIPPING_API_KEY"] ? { shippingApiKey: process.env["SHIPPING_API_KEY"] } : {}),
});

const port = Number.parseInt(process.env["PORT"] ?? "8787", 10);
api.listen(port).catch((e: unknown) => {
  logger.error("agent-api failed to start", { error: String(e) });
  process.exit(1);
});
