import { AppError, type ServiceContext } from "@lap/agent-domain";
import { type Clock, type Logger, systemClock } from "@lap/shared-kernel";
import { upstreamHttp } from "./http.js";
import { fixtureShippingHttp } from "./fixtures.js";
import { ShippingServiceConnector } from "./connectors/ShippingServiceConnector.js";
import { DefaultServiceRegistry, type ServiceRegistryOptions } from "./ServiceRegistry.js";
import {
  PersonSessions, ProductHttp, type AppWithAIConfig, type FetchLike,
} from "./connectors/appwithai/products.js";
import { ApplicationDictionary } from "./connectors/appwithai/dictionary.js";
import { AppWithAIConnector, ReportingConnector } from "./connectors/appwithai/connectors.js";

export interface ServiceGatewayConfig {
  /**
   * A real shipping upstream. When unset, the in-process fixture upstream answers — except where the
   * gateway serves a generated application, which has no shipping service at all (ADR-0018).
   */
  shippingBaseUrl?: string | undefined;
  /** I-12: the gateway's shipping credential — handed to the shipping connector's HTTP alone. */
  shippingApiKey?: string | undefined;
  /** ADR-0014. Unset: the `appwithai` and `reporting` connectors are not registered. */
  appwithai?: AppWithAIConfig | undefined;
  /** Replaces the shipping HTTP surface entirely (tests, degraded-upstream drills). */
  shippingHttp?: ServiceContext["http"] | undefined;
  /** Replaces `fetch` for the AppWithAI products (tests). */
  fetchImpl?: FetchLike | undefined;
  logger?: Logger | undefined;
  registry?: ServiceRegistryOptions | undefined;
  clock?: Clock | undefined;
}

export interface ServiceGateway {
  registry: DefaultServiceRegistry;
  /**
   * F2 (ADR-0014): the HTTP surface for one service. Each connector gets its own upstream and its
   * own credential, so the shipping API key never travels with an AppWithAI call.
   */
  httpFor(service: string): ServiceContext["http"];
  /** Registered connector ids, for `/health`. */
  connectors: readonly string[];
}

/**
 * The one place both the Agent API and the standalone gateway decide which connectors exist and
 * what each may reach (F6: there used to be two copies of this wiring).
 */
export function createServiceRegistry(config: ServiceGatewayConfig = {}): ServiceGateway {
  const registry = new DefaultServiceRegistry({
    ...(config.logger === undefined ? {} : { logger: config.logger }),
    ...config.registry,
  });
  const http = new Map<string, ServiceContext["http"]>();

  const app = config.appwithai;
  const shipping = config.shippingHttp ?? (config.shippingBaseUrl !== undefined
    ? upstreamHttp({
      baseUrl: config.shippingBaseUrl,
      ...(config.shippingApiKey === undefined ? {} : { apiKey: config.shippingApiKey }),
    })
    // Example data is for this repository's example agents, never beside a real application's.
    : app === undefined ? fixtureShippingHttp() : undefined);
  if (shipping !== undefined) {
    registry.register(new ShippingServiceConnector());
    http.set("shipping", shipping);
  }

  if (app !== undefined) {
    const fetchImpl: FetchLike = config.fetchImpl ?? ((url, init) => fetch(url, init));
    const timeout = app.requestTimeoutMs ?? 4_000;
    const clock = config.clock ?? systemClock;
    const appHttp = new ProductHttp(app.appUrl, fetchImpl, timeout, app.publicOrigin);
    const reportHttp = app.reportUrl === undefined
      ? undefined : new ProductHttp(app.reportUrl, fetchImpl, timeout, app.publicOrigin);
    const sessions = new PersonSessions(app, appHttp, reportHttp, clock);
    registry.register(new AppWithAIConnector(sessions, new ApplicationDictionary(sessions, clock), app.tenantId));
    // AppWithAI connectors carry their own product clients and a person's session, never a
    // gateway credential: the context surface they are handed refuses every call.
    http.set("appwithai", NO_HTTP);
    if (reportHttp !== undefined && app.chatBridgeSecret !== undefined) {
      registry.register(new ReportingConnector(sessions, app.tenantId));
      http.set("reporting", NO_HTTP);
    }
  }

  return {
    registry,
    connectors: [...http.keys()],
    httpFor(service) {
      return http.get(service) ?? NO_HTTP;
    },
  };
}

const refuse = (): Promise<never> =>
  Promise.reject(AppError.of("internal", "this connector has no gateway HTTP surface"));
const NO_HTTP: ServiceContext["http"] = { get: refuse, post: refuse };

/**
 * ADR-0014 — the AppWithAI deployment this gateway serves, from the host environment (I-12).
 * Returns undefined when it is not configured; throws when it is half-configured, so a typo'd
 * deployment fails at start rather than answering "unavailable" on every question.
 */
export function loadAppWithAIConfig(env: Record<string, string | undefined>): AppWithAIConfig | undefined {
  const appUrl = env["APPWITHAI_APP_URL"] || undefined;
  if (appUrl === undefined) return undefined;
  const tenantId = env["APPWITHAI_TENANT_ID"] || undefined;
  const mobileBridgeSecret = env["MOBILE_BRIDGE_SECRET"] || undefined;
  if (tenantId === undefined) {
    throw AppError.of("validation", "APPWITHAI_APP_URL is set but APPWITHAI_TENANT_ID is not", { invariant: "I-7" });
  }
  if (mobileBridgeSecret === undefined || mobileBridgeSecret.length < 32) {
    throw AppError.of("validation", "MOBILE_BRIDGE_SECRET must be at least 32 characters");
  }
  const chatBridgeSecret = env["CHAT_BRIDGE_SECRET"] || undefined;
  if (chatBridgeSecret !== undefined && chatBridgeSecret.length < 32) {
    throw AppError.of("validation", "CHAT_BRIDGE_SECRET must be at least 32 characters");
  }
  if (chatBridgeSecret !== undefined && chatBridgeSecret === mobileBridgeSecret) {
    // D4: one secret for both would let a reporting assertion open an application session.
    throw AppError.of("validation", "MOBILE_BRIDGE_SECRET and CHAT_BRIDGE_SECRET must differ");
  }
  for (const [key, value] of [["APPWITHAI_APP_URL", appUrl], ["APPWITHAI_REPORT_URL", env["APPWITHAI_REPORT_URL"]]]) {
    if (value !== undefined && value !== "" && !/^https?:\/\//.test(value)) {
      throw AppError.of("validation", `${key} must be an http(s) URL`);
    }
  }
  const timeout = env["APPWITHAI_REQUEST_TIMEOUT_MS"];
  return {
    appUrl,
    tenantId,
    mobileBridgeSecret,
    ...(env["APPWITHAI_REPORT_URL"] ? { reportUrl: env["APPWITHAI_REPORT_URL"] } : {}),
    ...(chatBridgeSecret === undefined ? {} : { chatBridgeSecret }),
    ...(env["APPWITHAI_PUBLIC_ORIGIN"] ? { publicOrigin: env["APPWITHAI_PUBLIC_ORIGIN"] } : {}),
    ...(timeout ? { requestTimeoutMs: Math.max(500, Number.parseInt(timeout, 10) || 4_000) } : {}),
  };
}
