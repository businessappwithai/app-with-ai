import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { z } from "zod";
import {
  AppError, isUuid,
  type AuthContext, type Authenticator, type DataRequest, type ServiceContext, type ServicePrincipal,
  type Uuid,
} from "@lap/agent-domain";
import {
  ConsoleLogger, SECURITY_HEADERS, TokenBucketLimiter, type Clock, type Logger, type ServerRateLimits,
} from "@lap/shared-kernel";
import type { ServiceRegistryOptions } from "./ServiceRegistry.js";
import { createServiceRegistry, type ServiceGateway } from "./registry.js";
import type { AppWithAIConfig, FetchLike } from "./connectors/appwithai/products.js";

export interface GatewayServerOptions {
  /** Required, so no code path can skip authentication (ADR-0010). */
  authenticator: Authenticator;
  logger?: Logger;
  /** A real shipping upstream. When unset, the in-process fixture upstream answers. */
  shippingBaseUrl?: string | undefined;
  /** I-12: the gateway's credential, injected by the host environment. */
  shippingApiKey?: string | undefined;
  /** Replaces the shipping HTTP surface entirely (tests, degraded-upstream drills). */
  http?: ServiceContext["http"];
  /** ADR-0014: the AppWithAI deployment. Unset = no `appwithai` / `reporting` connectors. */
  appwithai?: AppWithAIConfig | undefined;
  /** Replaces `fetch` for the AppWithAI products (tests). */
  fetchImpl?: FetchLike | undefined;
  registry?: ServiceRegistryOptions;
  /** Per-identity and failed-auth limits (see loadRateLimits). Unset = no limiting. */
  rateLimit?: (ServerRateLimits & { clock?: Clock }) | undefined;
}

const MAX_BODY_BYTES = 1_000_000;

const callSchema = z.object({
  agentId: z.custom<Uuid>(isUuid, "agentId must be a uuid"),
  service: z.string().min(1).max(64),
  operation: z.string().min(1).max(64),
  arguments: z.record(z.unknown()).default({}),
  maxAgeMs: z.number().int().nonnegative().optional(),
}).strict();

/**
 * Part II §38–39, §112 — the Service Gateway as its own process: one place where every enterprise
 * call gets a timeout, a circuit breaker and provenance (I-6, I-9). It is the same registry the
 * Agent API embeds, exposed over HTTP.
 *
 * Trust model (ADR-0010, §89): the caller is whoever the `Authenticator` verifies; the tenant comes
 * from that identity and from nothing the request says (I-7). The default bind is still loopback,
 * because in `dev` mode the identity is self-asserted. There is no CORS: this is a
 * server-to-server surface, not a browser one.
 */
export class GatewayServer {
  private readonly log: Logger;
  private readonly services: ServiceGateway;
  private readonly authenticator: Authenticator;
  private readonly limiter: TokenBucketLimiter | undefined;
  private readonly authFailures: TokenBucketLimiter | undefined;
  private server: Server | undefined;

  constructor(options: GatewayServerOptions) {
    this.authenticator = options.authenticator;
    const limits = options.rateLimit;
    if (limits !== undefined) {
      const clock = limits.clock === undefined ? {} : { clock: limits.clock };
      this.limiter = new TokenBucketLimiter({ perMinute: limits.perMinute, burst: limits.burst, ...clock });
      this.authFailures = new TokenBucketLimiter({
        perMinute: limits.authFailuresPerMinute, burst: limits.authFailuresBurst, ...clock,
      });
    }
    this.log = options.logger ?? new ConsoleLogger("info");
    this.services = createServiceRegistry({
      logger: this.log,
      registry: options.registry,
      shippingBaseUrl: options.shippingBaseUrl,
      shippingApiKey: options.shippingApiKey,
      shippingHttp: options.http,
      appwithai: options.appwithai,
      fetchImpl: options.fetchImpl,
    });
  }

  /** Binds explicitly: `host` defaults to loopback so an unauthenticated gateway is never public. */
  async listen(port = 8788, host = "127.0.0.1"): Promise<number> {
    const server = createServer((req, res) => {
      void this.handle(req, res);
    });
    this.server = server;
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, host, () => {
        server.off("error", reject);
        resolve();
      });
    });
    const address = server.address();
    const actual = typeof address === "object" && address !== null ? address.port : port;
    this.log.info("service-gateway listening", { port: actual, host });
    return actual;
  }

  async close(): Promise<void> {
    const server = this.server;
    if (server === undefined) return;
    this.server = undefined;
    await new Promise<void>((resolve, reject) => {
      server.close((e) => (e ? reject(e) : resolve()));
      server.closeAllConnections();
    });
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const method = req.method ?? "GET";
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);

    try {
      if (method === "GET" && url.pathname === "/health") {
        send(res, 200, { status: "ok", connectors: this.services.connectors });
        return;
      }
      if (method !== "POST" || url.pathname !== "/api/v1/services/call") {
        send(res, 404, { error: { kind: "not_found", message: `no route ${method} ${url.pathname}` } });
        return;
      }

      // I-7: there is no unauthenticated call path. Authenticate before reading the body.
      const source = `ip:${req.socket.remoteAddress ?? "unknown"}`;
      const blocked = this.authFailures?.peek(source);
      if (blocked !== undefined && !blocked.allowed) {
        tooMany(res, blocked.retryAfterMs);
        return;
      }
      const identity = await this.authenticator.authenticate(req.headers);
      if (!identity.ok) {
        this.authFailures?.take(source);
        throw identity.error;
      }
      const tenantId = identity.value.tenantId;
      const spent = this.limiter?.take(`${tenantId}:${identity.value.subjectId}`);
      if (spent !== undefined && !spent.allowed) {
        this.log.warn("rate limited", { tenant: tenantId });
        tooMany(res, spent.retryAfterMs);
        return;
      }

      const parsed = callSchema.safeParse(await readJson(req));
      if (!parsed.success) {
        throw AppError.of("validation", `invalid call: ${parsed.error.issues
          .map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ")}`);
      }
      const call = parsed.data;
      const request: DataRequest = {
        tenantId,
        agentId: call.agentId,
        service: call.service,
        operation: call.operation,
        arguments: call.arguments,
        ...(call.maxAgeMs === undefined ? {} : { maxAgeMs: call.maxAgeMs }),
      };

      // ADR-0014: the principal is the verified identity, never anything in the body (I-7, I-8).
      const result = await this.services.registry.call(request, {
        tenantId, agentId: call.agentId, http: this.services.httpFor(call.service),
        principal: principalOf(identity.value),
      });
      if (!result.ok) throw result.error;
      send(res, 200, result.value);
    } catch (e) {
      const error = AppError.from(e);
      const status = statusFor(error);
      if (status >= 500) this.log.error("gateway request failed", { path: url.pathname, kind: error.kind });
      send(res, status, { error: error.toJSON() });
    }
  }
}

export function principalOf(auth: AuthContext): ServicePrincipal {
  return {
    subjectId: auth.subjectId,
    ...(auth.email === undefined ? {} : { email: auth.email }),
  };
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(payload),
    // RFC 6750 §3: tell the client which scheme to retry with.
    ...(status === 401 ? { "www-authenticate": "Bearer" } : {}),
  });
  res.end(payload);
}

function statusFor(error: AppError): number {
  switch (error.kind) {
    case "validation": return 400;
    case "unauthorized": return 401;
    case "policy_denied": return 403;
    case "not_found": return 404;
    case "conflict": return 409;
    case "timeout": return 504;
    case "unavailable": return 503;
    default: return 500;
  }
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    // Bounded: an unbounded body read is a denial-of-service surface.
    if (size > MAX_BODY_BYTES) throw AppError.of("validation", "request body too large");
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch (e) {
    throw AppError.of("validation", "request body is not valid JSON", { cause: e });
  }
}

/** 429 with Retry-After; the agent-api treats it like any upstream outage (I-9). */
function tooMany(res: ServerResponse, retryAfterMs: number): void {
  const seconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
  const payload = JSON.stringify({
    error: { kind: "unavailable", message: `rate limit exceeded; retry in ${seconds}s`, invariant: "I-9" },
  });
  res.writeHead(429, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(payload),
    "retry-after": String(seconds),
  });
  res.end(payload);
}
