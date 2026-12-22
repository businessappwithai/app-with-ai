import { AppError, isUuid } from "@lap/agent-domain";
import { type Logger, nullLogger, withTimeout } from "@lap/shared-kernel";
import { SHAPES, buildShape } from "@lap/electric-shapes";
import { HandleBinder } from "./handleBinding.js";

export interface ShapeProxyOptions {
  /** Electric's base URL. It must be reachable from here and from nowhere else (ADR-0011). */
  upstreamUrl: string;
  /** Signs the handles returned to devices. At least 32 characters. */
  handleKey: string;
  /** Sent to Electric as the `secret` query parameter when set. */
  // TODO(agent): confirm the parameter name against the pinned Electric version at ADR-0001 gate 3.
  upstreamSecret?: string | undefined;
  /** Bound for a request that returns immediately. */
  timeoutMs?: number;
  /** Bound for a long poll: must exceed Electric's own hold time. */
  liveTimeoutMs?: number;
  fetchImpl?: typeof fetch;
  logger?: Logger;
}

export interface ShapeProxyRequest {
  /** From the verified identity. Never from the request. */
  tenantId: string;
  name: string;
  query: URLSearchParams;
  /** Aborts the upstream request when the device goes away. */
  signal: AbortSignal;
}

export interface ShapeProxyResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

/** The only query parameters a device may send. Everything upstream is built by the proxy. */
const ALLOWED_PARAMS = new Set(["agentId", "offset", "handle", "live", "cursor"]);
const OFFSET_RE = /^(-1|now|\d+_\d+)$/;
const CURSOR_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_HANDLE_LENGTH = 512;

/** Response headers worth passing on. Anything else (cookies, etags, server banners) is dropped. */
const PASSTHROUGH = [
  "content-type", "electric-offset", "electric-schema", "electric-cursor", "electric-up-to-date",
] as const;

const MUST_REFETCH_BODY = Buffer.from(JSON.stringify([{ headers: { control: "must-refetch" } }]));

/**
 * ADR-0011 — the authenticating front for Electric's shape API.
 *
 * A device asks for a shape by name. The proxy picks the table and builds the predicate from the
 * verified tenant, so the caller never supplies SQL and cannot reach another tenant's rows. The
 * response is marked non-shareable because the URL alone no longer identifies the tenant.
 */
export class ShapeProxy {
  private readonly binder: HandleBinder;
  private readonly fetchImpl: typeof fetch;
  private readonly log: Logger;

  constructor(private readonly options: ShapeProxyOptions) {
    this.binder = new HandleBinder(options.handleKey);
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.log = options.logger ?? nullLogger;
  }

  async handle(req: ShapeProxyRequest): Promise<ShapeProxyResponse> {
    if (!Object.hasOwn(SHAPES, req.name)) {
      throw AppError.of("not_found", `unknown shape: ${req.name}`);
    }

    const params = this.validate(req);
    // A tenant-scoped shape has no agent, so its handle binds to "" and cannot vary with a param.
    const scope = { tenantId: req.tenantId, shape: req.name, agentId: params.agentId ?? "" };

    let electricHandle: string | undefined;
    if (params.handle !== undefined) {
      electricHandle = this.binder.unbind(scope, params.handle);
      if (electricHandle === undefined) {
        // Not issued to this caller for this shape: start over rather than forward it.
        this.log.warn("shape handle rejected", { shape: req.name });
        return this.respond(409, MUST_REFETCH_BODY, {});
      }
    }

    // I-7: the predicate is built here, from the verified tenant.
    const { table, where } = buildShape(req.name, {
      tenantId: req.tenantId, ...(params.agentId === undefined ? {} : { agentId: params.agentId }),
    });
    const url = new URL("/v1/shape", this.options.upstreamUrl);
    url.searchParams.set("table", table);
    url.searchParams.set("where", where);
    url.searchParams.set("offset", params.offset);
    if (electricHandle !== undefined) url.searchParams.set("handle", electricHandle);
    if (params.live) url.searchParams.set("live", "true");
    if (params.cursor !== undefined) url.searchParams.set("cursor", params.cursor);
    if (this.options.upstreamSecret !== undefined) {
      url.searchParams.set("secret", this.options.upstreamSecret);
    }

    const upstream = await this.fetchUpstream(url, params.live, req.signal);
    return this.relay(scope, upstream);
  }

  private validate(req: ShapeProxyRequest): {
    agentId?: string; offset: string; handle?: string; live: boolean; cursor?: string;
  } {
    for (const key of new Set(req.query.keys())) {
      if (!ALLOWED_PARAMS.has(key)) {
        // A client that sends `where` or `table` is either stale or probing; never forward it.
        this.log.warn("shape request carried a disallowed parameter", { parameter: key });
        throw AppError.of(
          "validation",
          `parameter ${key} is not accepted: shapes are requested by name and built by the server`,
          { invariant: "I-7" },
        );
      }
      if (req.query.getAll(key).length > 1) {
        throw AppError.of("validation", `parameter ${key} may be given once`);
      }
    }

    // The catalogue says whether the shape is partitioned by agent (I-8). An agent-scoped shape
    // needs a real agent id; a tenant-scoped one must not carry one, so the contract is one shape.
    const agentScoped = SHAPES[req.name]?.scope === "agent";
    const agentParam = req.query.get("agentId");
    if (agentScoped && !isUuid(agentParam)) {
      throw AppError.of("validation", "agentId must be a uuid", { invariant: "I-7" });
    }
    if (!agentScoped && agentParam !== null) {
      throw AppError.of("validation", `shape ${req.name} is tenant-scoped and takes no agentId`);
    }

    const offset = req.query.get("offset") ?? "-1";
    if (!OFFSET_RE.test(offset)) throw AppError.of("validation", "offset is malformed");

    const live = req.query.get("live") ?? "false";
    if (live !== "true" && live !== "false") throw AppError.of("validation", "live must be true or false");

    const handle = req.query.get("handle");
    if (handle !== null && (handle === "" || handle.length > MAX_HANDLE_LENGTH)) {
      throw AppError.of("validation", "handle is malformed");
    }
    const cursor = req.query.get("cursor");
    if (cursor !== null && !CURSOR_RE.test(cursor)) throw AppError.of("validation", "cursor is malformed");

    return {
      ...(agentScoped && agentParam !== null ? { agentId: agentParam } : {}),
      offset, live: live === "true",
      ...(handle === null ? {} : { handle }),
      ...(cursor === null ? {} : { cursor }),
    };
  }

  private async fetchUpstream(
    url: URL,
    live: boolean,
    signal: AbortSignal,
  ): Promise<{ status: number; headers: Headers; body: Buffer }> {
    const timeoutMs = live ? (this.options.liveTimeoutMs ?? 35_000) : (this.options.timeoutMs ?? 10_000);
    const abort = new AbortController();
    const relay = (): void => abort.abort();
    signal.addEventListener("abort", relay, { once: true });
    try {
      // No client header is forwarded: the bearer token stays on this side of the proxy.
      const res = await withTimeout(
        () => this.fetchImpl(url.toString(), { signal: abort.signal }),
        timeoutMs, "electric.shape",
      );
      const body = Buffer.from(await withTimeout(() => res.arrayBuffer(), timeoutMs, "electric.shape.body"));
      return { status: res.status, headers: res.headers, body };
    } catch (e) {
      if (e instanceof AppError) throw e;
      throw AppError.of("unavailable", "shape service unavailable", { invariant: "I-9", cause: e });
    } finally {
      signal.removeEventListener("abort", relay);
      abort.abort();
    }
  }

  private relay(
    scope: { tenantId: string; shape: string; agentId: string },
    upstream: { status: number; headers: Headers; body: Buffer },
  ): ShapeProxyResponse {
    // 409 is Electric's "start over" and must reach the device; success passes through. Any other
    // status is a fault on our side of the contract (we built the request), not the caller's.
    const ok = upstream.status >= 200 && upstream.status < 300;
    if (!ok && upstream.status !== 409) {
      this.log.warn("shape upstream refused the request", { status: upstream.status });
      throw AppError.of("unavailable", `shape service returned ${upstream.status}`, { invariant: "I-9" });
    }

    const headers: Record<string, string> = {};
    for (const name of PASSTHROUGH) {
      const value = upstream.headers.get(name);
      if (value !== null) headers[name] = value;
    }
    const handle = upstream.headers.get("electric-handle");
    if (handle !== null && handle !== "") headers["electric-handle"] = this.binder.bind(scope, handle);

    return this.respond(upstream.status, upstream.body, headers);
  }

  private respond(status: number, body: Buffer, headers: Record<string, string>): ShapeProxyResponse {
    return {
      status,
      body,
      headers: {
        "content-type": "application/json",
        ...headers,
        // The URL no longer identifies the tenant: a shared cache must never serve this to anyone else.
        "cache-control": "private, no-store",
        vary: "Authorization",
      },
    };
  }
}
