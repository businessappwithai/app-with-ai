import type { Authenticator } from "@lap/agent-domain";
import { createAuthenticator, loadAuthConfig } from "@lap/auth";
import { ConsoleLogger, loadRateLimits } from "@lap/shared-kernel";
import { GatewayServer } from "./server.js";
import { loadAppWithAIConfig } from "./registry.js";

const logger = new ConsoleLogger(
  (process.env["LOG_LEVEL"] as "debug" | "info" | "warn" | "error" | undefined) ?? "info",
);

// ADR-0010: no default auth mode; a gateway that forgets to configure it must not start.
let authenticator: Authenticator;
try {
  const authConfig = loadAuthConfig(process.env);
  if (authConfig.mode === "dev") {
    logger.warn("AUTH_MODE=dev: the tenant is taken from x-tenant-id, which is self-asserted");
  }
  authenticator = createAuthenticator(authConfig, { logger });
} catch (e) {
  logger.error("service-gateway cannot start: authentication is not configured", {
    error: String(e),
  });
  process.exit(1);
}

// I-12: the upstream credential comes from the host environment, never from an agent package.
// With no SHIPPING_BASE_URL the gateway answers from the in-process fixtures, so the stack can be
// exercised without a carrier system (the same rule as the Agent API).
const shippingBaseUrl = process.env["SHIPPING_BASE_URL"] || undefined;
const shippingApiKey = process.env["SHIPPING_API_KEY"] || undefined;

if (shippingBaseUrl === undefined) {
  logger.warn("no SHIPPING_BASE_URL: serving fixture shipping data, not live data");
}

let rateLimit: ReturnType<typeof loadRateLimits>;
try {
  rateLimit = loadRateLimits(process.env);
} catch (e) {
  logger.error("service-gateway cannot start: invalid rate-limit configuration", { error: String(e) });
  process.exit(1);
}
if (rateLimit === undefined) logger.warn("RATE_LIMIT_PER_MINUTE=0: request rate limiting is off");

// ADR-0014: AppWithAI is optional; half a configuration refuses to start.
let appwithai: ReturnType<typeof loadAppWithAIConfig>;
try {
  appwithai = loadAppWithAIConfig(process.env);
} catch (e) {
  logger.error("service-gateway cannot start: invalid AppWithAI configuration", { error: String(e) });
  process.exit(1);
}

const gateway = new GatewayServer({
  appwithai,
  authenticator,
  logger,
  ...(rateLimit === undefined ? {} : { rateLimit }),
  shippingBaseUrl,
  shippingApiKey,
});

const port = Number.parseInt(process.env["GATEWAY_PORT"] ?? "8788", 10);
const host = process.env["GATEWAY_HOST"] || "127.0.0.1";

gateway.listen(port, host).catch((e: unknown) => {
  logger.error("service-gateway failed to start", { error: String(e) });
  process.exit(1);
});
