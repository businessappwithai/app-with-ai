import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import {
  AppError,
  type AuthContext, type Authenticator,
  type ContextItem, type DataRequest, type KnowledgeQuery, type MemoryItem, type MemoryQuery,
  type ServiceContext,
} from "@lap/agent-domain";
import {
  type Clock, type Logger, ConsoleLogger, SECURITY_HEADERS, TokenBucketLimiter, type ServerRateLimits,
 } from "@lap/shared-kernel";
import {
  createServiceRegistry, principalOf, type AppWithAIConfig, type FetchLike, type ServiceGateway,
} from "@lap/service-gateway";
import {
  dataRequestBody, embeddingsBody, knowledgeQueryBody, memoryItemBody, memoryQueryBody,
  parseInput, requireUuid, syncPushBody,
} from "./schemas.js";
import type { ShapeProxy } from "./ShapeProxy.js";
import { InMemoryServerStore, type ServerStore } from "./store.js";

export interface AgentApiOptions {
  /**
   * Required, so no code path can skip authentication (ADR-0010). Production builds one with
   * `createAuthenticator(loadAuthConfig())`; local runs and tests use `DevHeaderAuthenticator`.
   */
  authenticator: Authenticator;
  port?: number;
  logger?: Logger;
  store?: ServerStore;
  /** When set, the gateway calls a real upstream; otherwise it uses the fixture upstream. */
  shippingBaseUrl?: string | undefined;
  /** An in-process shipping upstream; the evaluation gives the fixture beside a fake application. */
  shippingHttp?: ServiceContext["http"] | undefined;
  shippingApiKey?: string | undefined;
  /** ADR-0014: the AppWithAI deployment. Unset = no `appwithai` / `reporting` connectors. */
  appwithai?: AppWithAIConfig | undefined;
  /** Replaces `fetch` for the AppWithAI products (tests). */
  fetchImpl?: FetchLike | undefined;
  /**
   * Serves `GET /api/v1/shapes/:name` (ADR-0011). Unset means sync is not configured on this
   * server and the route answers 503, which a device treats as offline (I-13).
   */
  shapes?: ShapeProxy | undefined;
  /**
   * Browser origins allowed to read responses (`"*"` is for local development only). Unset means no
   * CORS headers at all, so a browser on another origin cannot read anything. Bearer tokens are
   * sent in a header, never as cookies, so credentials are never allowed (ADR-0010).
   */
  cors?: { allowedOrigins: readonly string[] } | undefined;
  /**
   * Request limits. Unset means unlimited; `main.ts` always sets it from the environment, so a
   * deployment is limited unless it opts out with RATE_LIMIT_PER_MINUTE=0.
   */
  rateLimit?: (ServerRateLimits & { clock?: Clock }) | undefined;
}

interface JsonHandler {
  method: string;
  pattern: RegExp;
  handle(ctx: RequestContext): Promise<unknown>;
}

/** A route that writes its own response: status, headers and bytes. */
interface RawHandler {
  method: string;
  pattern: RegExp;
  raw(ctx: RequestContext, io: { url: URL; res: ServerResponse }): Promise<void>;
}

type Handler = JsonHandler | RawHandler;

interface RequestContext {
  params: string[];
  body: Record<string, unknown>;
  /** The verified caller (ADR-0010). Never read from the request body or headers directly. */
  auth: AuthContext;
  /** `auth.tenantId`, kept as a field because every route scopes by it (I-7). */
  tenantId: string;
}

/**
 * Part II §17, §115 — the Agent API. It exposes business-safe operations, never arbitrary
 * database access, and every route is tenant-scoped from the verified identity the
 * `Authenticator` returns (I-7, §89), not from anything the caller asserts.
 */
export class AgentApi {
  private readonly store: ServerStore;
  private readonly log: Logger;
  private readonly services: ServiceGateway;
  /** Per verified identity (tenant and subject). */
  private readonly limiter: TokenBucketLimiter | undefined;
  /** Failed authentications per source address. */
  private readonly authFailures: TokenBucketLimiter | undefined;
  private server: Server | undefined;

  constructor(private readonly options: AgentApiOptions) {
    this.store = options.store ?? new InMemoryServerStore();
    this.log = options.logger ?? new ConsoleLogger("info");
    // F2/F6 (ADR-0014): one factory decides the connectors and gives each its own upstream.
    this.services = createServiceRegistry({
      logger: this.log,
      shippingBaseUrl: options.shippingBaseUrl,
      shippingHttp: options.shippingHttp,
      shippingApiKey: options.shippingApiKey,
      appwithai: options.appwithai,
      fetchImpl: options.fetchImpl,
    });
    const limits = options.rateLimit;
    if (limits !== undefined) {
      const clock = limits.clock === undefined ? {} : { clock: limits.clock };
      this.limiter = new TokenBucketLimiter({ perMinute: limits.perMinute, burst: limits.burst, ...clock });
      this.authFailures = new TokenBucketLimiter({
        perMinute: limits.authFailuresPerMinute, burst: limits.authFailuresBurst, ...clock,
      });
    }
  }

  private routes(): Handler[] {
    return [
      {
        method: "GET",
        pattern: /^\/health$/,
        handle: async () => ({ status: "ok", store: this.store.kind }),
      },
      {
        // ADR-0015: who the server takes the caller to be. The device asks it at start-up to tell
        // "signed out" (401: wipe, then sign in) from "unreachable" (503: carry on offline, I-13).
        method: "GET",
        pattern: /^\/api\/v1\/session$/,
        handle: async (ctx) => ({
          tenantId: ctx.tenantId,
          subjectId: ctx.auth.subjectId,
          expiresAt: ctx.auth.expiresAt,
          ...(ctx.auth.email === undefined ? {} : { email: ctx.auth.email }),
        }),
      },
      {
        method: "POST",
        pattern: /^\/api\/v1\/agents\/([^/]+)\/memory\/query$/,
        handle: async (ctx) => ({
          items: visibleTo(ctx.auth, await this.store.queryMemory(this.memoryQuery(ctx))),
        }),
      },
      {
        method: "GET",
        pattern: /^\/api\/v1\/agents\/([^/]+)\/memory$/,
        handle: async (ctx) => ({
          items: visibleTo(ctx.auth, await this.store.queryMemory({
            tenantId: ctx.tenantId, agentId: requireUuid(ctx.params[0], "agent id"), limit: 100,
          })),
        }),
      },
      {
        method: "POST",
        pattern: /^\/api\/v1\/agents\/([^/]+)\/memory$/,
        handle: async (ctx) => {
          // Tenant and agent come from the verified identity and the URL, never from the body.
          const body = parseInput(memoryItemBody, ctx.body, "memory item");
          const owner = userScopeSubject(ctx.auth, body.scope, body.subjectId);
          const item: MemoryItem = {
            ...body, value: body.value,
            ...(owner === undefined ? {} : { subjectType: "user", subjectId: owner }),
            tenantId: ctx.tenantId, agentId: requireUuid(ctx.params[0], "agent id"),
          };
          await this.store.saveMemory(item);
          return { ok: true, id: item.id };
        },
      },
      {
        method: "POST",
        pattern: /^\/api\/v1\/knowledge\/search$/,
        handle: async (ctx) => ({
          items: await this.store.searchKnowledge({
            ...parseInput(knowledgeQueryBody, ctx.body, "knowledge query"), tenantId: ctx.tenantId,
          } satisfies KnowledgeQuery) as ContextItem[],
        }),
      },
      {
        method: "POST",
        pattern: /^\/api\/v1\/data\/fetch$/,
        handle: async (ctx) => this.fetchBusinessData(ctx),
      },
      {
        // ADR-0017: a person's edit, saved as them. Only operations marked `writes` run here, and
        // none of them runs on /data/fetch — the path a model's tool calls take (I-4).
        method: "POST",
        pattern: /^\/api\/v1\/data\/update$/,
        handle: async (ctx) => this.fetchBusinessData(ctx, true),
      },
      {
        method: "POST",
        pattern: /^\/api\/v1\/sync\/push$/,
        handle: async (ctx) => {
          const write = parseInput(syncPushBody, ctx.body, "sync push");
          if (write.entity === "agent_memory" && write.operation !== "delete") {
            const p = write.payload;
            const owner = userScopeSubject(
              ctx.auth, String(p["scope"] ?? ""),
              typeof p["subject_id"] === "string" ? p["subject_id"] : undefined,
            );
            if (owner !== undefined) write.payload = { ...p, subject_type: "user", subject_id: owner };
          }
          await this.store.applyDeviceWrite({
            ...write, tenantId: ctx.tenantId, actor: ctx.auth.subjectId,
          });
          return { ok: true };
        },
      },
      {
        // ADR-0011: devices ask for a shape by name; the server builds the predicate.
        method: "GET",
        pattern: /^\/api\/v1\/shapes\/([^/]+)$/,
        raw: (ctx, { url, res }) => this.serveShape(ctx, url, res),
      },
      {
        method: "POST",
        pattern: /^\/api\/v1\/embeddings$/,
        handle: async (ctx) => ({
          embeddings: await this.store.embed(
            parseInput(embeddingsBody, ctx.body, "embeddings request").input,
          ),
        }),
      },
    ];
  }

  /** A query for the `user` scope can only ask about the caller themselves (I-8). */
  private scopedQuery(ctx: RequestContext): ReturnType<typeof parseInput<typeof memoryQueryBody>> {
    const q = parseInput(memoryQueryBody, ctx.body, "memory query");
    const owner = userScopeSubject(ctx.auth, q.scope ?? "", q.subjectId);
    return owner === undefined ? q : { ...q, subjectType: "user", subjectId: owner };
  }

  private memoryQuery(ctx: RequestContext): MemoryQuery {
    return {
      ...this.scopedQuery(ctx),
      tenantId: ctx.tenantId, agentId: requireUuid(ctx.params[0], "agent id"),
    };
  }

  private async fetchBusinessData(ctx: RequestContext, writes = false): Promise<unknown> {
    const req: DataRequest = {
      ...parseInput(dataRequestBody, ctx.body, "data request"), tenantId: ctx.tenantId,
    };
    // I-7/I-8: who the call is for comes from the verified identity, never the body.
    const result = await this.services.registry.call(req, {
      tenantId: ctx.tenantId, agentId: req.agentId,
      http: this.services.httpFor(req.service),
      principal: principalOf(ctx.auth),
      ...(writes ? { writes } : {}),
    });
    if (!result.ok) throw result.error;
    return result.value;
  }

  async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", "http://localhost");
    const method = req.method ?? "GET";

    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    const cors = this.applyCors(req, res);
    if (method === "OPTIONS") {
      if (cors === "denied") {
        this.send(res, 403, { error: AppError.of("policy_denied", "origin not allowed", { invariant: "I-7" }).toJSON() });
        return;
      }
      if (cors === "allowed") {
        res.setHeader("access-control-allow-methods", "GET, POST, OPTIONS");
        res.setHeader("access-control-allow-headers", "content-type, x-tenant-id, authorization");
        res.setHeader("access-control-max-age", "600");
      }
      res.writeHead(204).end();
      return;
    }

    const route = this.routes().find(
      (r) => r.method === method && r.pattern.test(url.pathname),
    );
    if (route === undefined) {
      this.send(res, 404, { error: { kind: "not_found", message: `no route ${method} ${url.pathname}` } });
      return;
    }

    try {
      // I-7: there is no unauthenticated, untenanted path. /health is the only open route and
      // reads nothing. Authenticate before the body is read so an anonymous caller cannot make
      // the server buffer a megabyte.
      let auth: AuthContext = ANONYMOUS;
      if (url.pathname !== "/health") {
        // An address that has used up its failed attempts is refused before its token is verified.
        const source = `ip:${req.socket.remoteAddress ?? "unknown"}`;
        const blocked = this.authFailures?.peek(source);
        if (blocked !== undefined && !blocked.allowed) {
          this.tooManyRequests(res, blocked.retryAfterMs);
          return;
        }

        const identity = await this.options.authenticator.authenticate(req.headers);
        if (!identity.ok) {
          this.authFailures?.take(source);
          throw identity.error;
        }
        auth = identity.value;

        const spent = this.limiter?.take(`${auth.tenantId}:${auth.subjectId}`);
        if (spent !== undefined && !spent.allowed) {
          this.log.warn("rate limited", { tenant: auth.tenantId });
          this.tooManyRequests(res, spent.retryAfterMs);
          return;
        }
      }

      const match = route.pattern.exec(url.pathname);
      const body = method === "POST" ? await readJson(req) : {};
      const ctx: RequestContext = {
        params: (match ?? []).slice(1),
        body,
        auth,
        tenantId: auth.tenantId,
      };
      if ("raw" in route) {
        await route.raw(ctx, { url, res });
        return;
      }
      this.send(res, 200, await route.handle(ctx));
    } catch (e) {
      const error = AppError.from(e);
      const status = statusFor(error);
      if (status >= 500) this.log.error("request failed", { path: url.pathname, error: error.message });
      this.send(res, status, { error: error.toJSON() });
    }
  }

  async listen(port = this.options.port ?? 8787): Promise<number> {
    const server = createServer((req, res) => {
      void this.handle(req, res);
    });
    this.server = server;
    await new Promise<void>((resolve) => server.listen(port, resolve));
    const address = server.address();
    const actual = typeof address === "object" && address !== null ? address.port : port;
    this.log.info("agent-api listening", { port: actual, store: this.store.kind });
    return actual;
  }

  async close(): Promise<void> {
    const server = this.server;
    if (server === undefined) return;
    await new Promise<void>((resolve, reject) => {
      server.close((e) => (e ? reject(e) : resolve()));
      // Shape requests are long polls (ADR-0011): waiting for them would stall shutdown for the
      // length of a poll. Devices reconnect, so cut them instead.
      server.closeAllConnections();
    });
    await this.store.close();
  }

  /**
   * CORS for browsers on another origin. `denied` is an Origin that is not on the allowlist,
   * `allowed` one that is, `off` means CORS is not configured, `none` a request with no Origin
   * header (a native client, which CORS does not concern).
   */
  private applyCors(req: IncomingMessage, res: ServerResponse): "off" | "none" | "allowed" | "denied" {
    const config = this.options.cors;
    if (config === undefined) return "off";
    res.setHeader("vary", "Origin");
    const origin = req.headers.origin;
    if (typeof origin !== "string") return "none";

    const any = config.allowedOrigins.includes("*");
    if (!any && !config.allowedOrigins.includes(origin)) return "denied";
    res.setHeader("access-control-allow-origin", any ? "*" : origin);
    // A browser WebView can only read custom response headers that are exposed (shape offsets).
    res.setHeader(
      "access-control-expose-headers",
      "electric-handle, electric-offset, electric-schema, electric-cursor, electric-up-to-date",
    );
    return "allowed";
  }

  /** 429 with Retry-After. A device treats it like any outage: it falls back to local data (I-13). */
  private tooManyRequests(res: ServerResponse, retryAfterMs: number): void {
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

  private async serveShape(ctx: RequestContext, url: URL, res: ServerResponse): Promise<void> {
    const shapes = this.options.shapes;
    if (shapes === undefined) {
      throw AppError.of("unavailable", "shape sync is not configured on this server", {
        invariant: "I-13",
      });
    }
    let name: string;
    try {
      name = decodeURIComponent(ctx.params[0] ?? "");
    } catch {
      throw AppError.of("validation", "shape name is not valid");
    }

    // Stop the upstream long poll as soon as the device disconnects.
    const gone = new AbortController();
    res.on("close", () => { if (!res.writableFinished) gone.abort(); });

    const out = await shapes.handle({
      tenantId: ctx.tenantId, name, query: url.searchParams, signal: gone.signal,
    });
    // writeHead replaces a header set earlier, so keep the `Origin` that CORS varies on.
    const vary = [res.getHeader("vary"), out.headers["vary"]].filter((v) => typeof v === "string").join(", ");
    res.writeHead(out.status, {
      ...out.headers, ...(vary === "" ? {} : { vary }), "content-length": out.body.length,
    });
    res.end(out.body);
  }

  private send(res: ServerResponse, status: number, body: unknown): void {
    const payload = JSON.stringify(body);
    res.writeHead(status, {
      "content-type": "application/json",
      "content-length": Buffer.byteLength(payload),
      // RFC 6750 §3: tell the client which scheme to retry with.
      ...(status === 401 ? { "www-authenticate": "Bearer" } : {}),
    });
    res.end(payload);
  }
}

/** Placeholder for /health, which never reads it; an empty tenant fails every store's I-7 check. */
/**
 * I-8: the `user` memory scope belongs to the verified subject. A request may omit the subject
 * (it is filled in) or name itself; naming anyone else is refused rather than quietly rewritten, so
 * a buggy or hostile client learns it is wrong. Other scopes (caller, customer, ...) describe the
 * people the user talks about, not the user, and are tenant-shared by design.
 */
function userScopeSubject(
  auth: AuthContext, scope: string, claimed: string | undefined,
): string | undefined {
  if (scope !== "user") return undefined;
  if (claimed !== undefined && claimed !== "" && claimed !== auth.subjectId) {
    throw AppError.of("policy_denied", "user-scoped memory belongs to the signed-in user", {
      invariant: "I-8",
    });
  }
  return auth.subjectId;
}

/** Drops other users' `user`-scoped facts from a result that was not asked for by scope. */
function visibleTo(auth: AuthContext, items: MemoryItem[]): MemoryItem[] {
  return items.filter((m) => m.scope !== "user" || m.subjectId === auth.subjectId);
}

const ANONYMOUS: AuthContext = { tenantId: "", subjectId: "", scopes: [], expiresAt: "" };

function statusFor(error: AppError): number {
  switch (error.kind) {
    case "validation": return 400;
    case "unauthorized": return 401;
    case "not_found": return 404;
    case "policy_denied": return 403;
    case "conflict": return 409;
    case "timeout": return 504;
    case "unavailable": return 503;
    default: return 500;
  }
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    // Bounded: an unbounded body read is a denial-of-service surface.
    if (size > 1_000_000) throw AppError.of("validation", "request body too large");
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>;
  } catch (e) {
    throw AppError.of("validation", "request body is not valid JSON", { cause: e });
  }
}
