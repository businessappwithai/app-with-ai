import { AppError, type AccessTokenProvider } from "@lap/agent-domain";
import { bearerHeader, withTimeout } from "@lap/shared-kernel";

/**
 * Electric's shape endpoint, expressed as a seam so the sync loop is testable without a live
 * Electric server. Verified against the pinned Electric HTTP shape API (Appendix E): a shape
 * request long-polls `/v1/shape` with the caller's `handle`/`offset` and returns a batch of
 * change messages plus the next offset.
 */
export interface ShapeRequest {
  /** Key in the shape catalogue. The proxied transport sends only this, never SQL (ADR-0011). */
  name: string;
  tenantId: string;
  /** Present for agent-scoped shapes only. */
  agentId?: string | undefined;
  /** Used by the direct transport (tests and the fake server). The proxy builds its own. */
  table: string;
  where: string;
  offset: string;
  handle?: string | undefined;
  /** Long-poll: ask the server to hold the request open until new data or timeout. */
  live: boolean;
  signal?: AbortSignal | undefined;
}

export type ShapeOperation = "insert" | "update" | "delete";

export interface ShapeMessage {
  key: string;
  operation: ShapeOperation;
  value: Record<string, unknown>;
}

export interface ShapeResponse {
  messages: ShapeMessage[];
  offset: string;
  handle: string;
  upToDate: boolean;
  /** Electric asks the client to discard local state and restart the shape. */
  mustRefetch: boolean;
}

export interface ShapeTransport {
  fetchShape(req: ShapeRequest): Promise<ShapeResponse>;
}

interface RawMessage {
  key?: string;
  value?: Record<string, unknown>;
  headers?: { operation?: string; control?: string };
}

export class HttpShapeTransport implements ShapeTransport {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs = 30_000,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async fetchShape(req: ShapeRequest): Promise<ShapeResponse> {
    const url = new URL("/v1/shape", this.baseUrl);
    url.searchParams.set("table", req.table);
    if (req.where !== "") url.searchParams.set("where", req.where);
    url.searchParams.set("offset", req.offset);
    if (req.handle !== undefined) url.searchParams.set("handle", req.handle);
    if (req.live) url.searchParams.set("live", "true");

    // I-9: even a long poll is bounded.
    const res = await withTimeout(
      () => this.fetchImpl(url.toString(), req.signal ? { signal: req.signal } : {}),
      this.timeoutMs,
      `electric.shape:${req.table}`,
    );
    return parseShapeResponse(res, req, `electric shape ${req.table}`);
  }
}

/**
 * ADR-0011 — the device's only route to Electric. It names a shape and the server builds the
 * predicate from the verified identity, so no table or SQL is sent. The bearer token comes from
 * the host's provider on every request because access tokens are short-lived (§89).
 */
export class ProxiedShapeTransport implements ShapeTransport {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs = 30_000,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly accessToken?: AccessTokenProvider,
  ) {}

  async fetchShape(req: ShapeRequest): Promise<ShapeResponse> {
    const url = new URL(`/api/v1/shapes/${encodeURIComponent(req.name)}`, this.baseUrl);
    if (req.agentId !== undefined) url.searchParams.set("agentId", req.agentId);
    url.searchParams.set("offset", req.offset);
    if (req.handle !== undefined) url.searchParams.set("handle", req.handle);
    if (req.live) url.searchParams.set("live", "true");

    const auth = await bearerHeader(this.accessToken);
    const res = await withTimeout(
      () => this.fetchImpl(url.toString(), {
        // `x-tenant-id` is only honoured by a server in AUTH_MODE=dev (ADR-0010).
        headers: { "x-tenant-id": req.tenantId, ...auth },
        ...(req.signal ? { signal: req.signal } : {}),
      }),
      this.timeoutMs,
      `shape:${req.name}`,
    );
    return parseShapeResponse(res, req, `shape ${req.name}`);
  }
}

/** Turns a shape endpoint response into a `ShapeResponse`, whichever server produced it. */
async function parseShapeResponse(
  res: Response,
  req: ShapeRequest,
  label: string,
): Promise<ShapeResponse> {
  if (res.status === 409) {
    return { messages: [], offset: "-1", handle: res.headers.get("electric-handle") ?? "",
      upToDate: false, mustRefetch: true };
  }
  if (res.status === 401 || res.status === 403) {
    // The write path is fine; the credential is not. Surfaced as such, not as an outage.
    throw AppError.of("unauthorized", `${label}: rejected by the server`, { invariant: "I-7" });
  }
  if (!res.ok) {
    throw AppError.of("unavailable", `${label} failed: ${res.status}`, { invariant: "I-9" });
  }

  const offset = res.headers.get("electric-offset") ?? req.offset;
  const handle = res.headers.get("electric-handle") ?? req.handle ?? "";
  // A long poll that times out with nothing new may legitimately be an empty 204.
  if (res.status === 204) {
    return { messages: [], offset, handle, upToDate: true, mustRefetch: false };
  }

  let body: RawMessage[];
  try {
    body = (await res.json()) as RawMessage[];
  } catch (e) {
    // An HTML error page from a captive portal or a proxy is an outage, not a data error.
    throw AppError.of("unavailable", `${label}: response was not valid JSON`, {
      invariant: "I-9", cause: e,
    });
  }

  const messages: ShapeMessage[] = [];
  let upToDate = false;
  let mustRefetch = false;

  for (const m of body) {
    const control = m.headers?.control;
    if (control === "up-to-date") { upToDate = true; continue; }
    if (control === "must-refetch") { mustRefetch = true; continue; }
    const operation = m.headers?.operation;
    if (m.key === undefined || m.value === undefined || operation === undefined) continue;
    if (operation !== "insert" && operation !== "update" && operation !== "delete") continue;
    messages.push({ key: m.key, operation, value: m.value });
  }

  return { messages, offset, handle, upToDate, mustRefetch };
}

/** Scripted transport for tests and for the offline-first demo device. */
export class StaticShapeTransport implements ShapeTransport {
  readonly requests: ShapeRequest[] = [];
  constructor(private readonly batches: ShapeResponse[] = []) {}

  async fetchShape(req: ShapeRequest): Promise<ShapeResponse> {
    this.requests.push(req);
    return this.batches.shift() ?? {
      messages: [], offset: req.offset, handle: req.handle ?? "1", upToDate: true,
      mustRefetch: false,
    };
  }
}
