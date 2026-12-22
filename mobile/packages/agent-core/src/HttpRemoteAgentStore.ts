import {
  AppError, err, ok,
  type AccessTokenProvider, type ContextItem, type DataRequest, type KnowledgeQuery, type LiveData, type MemoryItem,
  type MemoryQuery, type RemoteAgentStore, type Result,
} from "@lap/agent-domain";
import { type Logger, bearerHeader, nullLogger, withTimeout } from "@lap/shared-kernel";

export interface HttpRemoteAgentStoreOptions {
  baseUrl: string;
  timeoutMs?: number;
  /**
   * Transport bound for `/data/fetch` only. The tool's own bound is the real one (I-9); this one
   * just must not be shorter than the longest operation (ADR-0014: AppWithAI's 8 s, D5).
   */
  dataTimeoutMs?: number;
  fetchImpl?: typeof fetch;
  logger?: Logger;
  /**
   * Supplies the current short-lived access token (§89). Owned by the host application, never by
   * an agent package (I-12). Asked on every request because tokens expire.
   */
  accessToken?: AccessTokenProvider | undefined;
}

/**
 * `RemoteAgentStore` over the Agent API (Part II §17, §115). Every call is bounded and returns
 * typed errors so the caller can choose its fallback (I-9); nothing here throws raw.
 */
export class HttpRemoteAgentStore implements RemoteAgentStore {
  private readonly fetchImpl: typeof fetch;
  private readonly log: Logger;

  constructor(private readonly options: HttpRemoteAgentStoreOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.log = options.logger ?? nullLogger;
  }

  async queryMemory(req: MemoryQuery): Promise<MemoryItem[]> {
    const body = await this.post<{ items?: MemoryItem[] }>(
      `/api/v1/agents/${req.agentId}/memory/query`, req, req.tenantId, "memory.query",
    );
    return body.items ?? [];
  }

  async saveMemory(m: MemoryItem): Promise<void> {
    await this.post(`/api/v1/agents/${m.agentId}/memory`, m, m.tenantId, "memory.save");
  }

  async retrieveKnowledge(req: KnowledgeQuery): Promise<ContextItem[]> {
    const body = await this.post<{ items?: ContextItem[] }>(
      "/api/v1/knowledge/search", req, req.tenantId, "knowledge.search",
    );
    return body.items ?? [];
  }

  async fetchBusinessData(req: DataRequest): Promise<Result<LiveData>> {
    return this.data("/api/v1/data/fetch", req);
  }

  /** ADR-0017: a person's edit goes to the save route; the read route refuses it. */
  async updateBusinessData(req: DataRequest): Promise<Result<LiveData>> {
    return this.data("/api/v1/data/update", req);
  }

  private async data(path: string, req: DataRequest): Promise<Result<LiveData>> {
    try {
      const body = await this.post<LiveData>(
        path, req, req.tenantId, `data.${req.operation}`,
        this.options.dataTimeoutMs ?? 9_000,
      );
      return ok(body);
    } catch (e) {
      const error = AppError.from(e, "unavailable");
      this.log.warn("business data fetch failed", {
        operation: req.operation, kind: error.kind, error: error.message,
      });
      return err(error);
    }
  }

  private async post<T>(
    path: string,
    body: unknown,
    tenantId: string,
    label: string,
    timeoutMs: number = this.options.timeoutMs ?? 5000,
  ): Promise<T> {
    const auth = await bearerHeader(this.options.accessToken);
    const res = await withTimeout(
      () => this.fetchImpl(new URL(path, this.options.baseUrl).toString(), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          // Only honoured by a server in AUTH_MODE=dev; otherwise the verified token decides the
          // tenant and this is ignored (ADR-0010).
          "x-tenant-id": tenantId,
          ...auth,
        },
        body: JSON.stringify(body),
      }),
      timeoutMs,
      label,
    );

    if (!res.ok) {
      // ADR-0014: an upstream's typed refusal ("no account in AppWithAI", "nothing you can see")
      // is the answer the person needs; keep its kind and message rather than a generic status.
      const typed = await typedError(res);
      if (typed !== undefined) throw typed;
    }
    if (res.status === 404) throw AppError.of("not_found", `${label}: not found`);
    if (res.status === 401 || res.status === 403) {
      throw AppError.of("unauthorized", `${label}: rejected by the server`, { invariant: "I-7" });
    }
    if (!res.ok) {
      throw AppError.of("unavailable", `${label}: server returned ${res.status}`, {
        invariant: "I-9",
      });
    }
    return (await res.json()) as T;
  }
}

const PASSED_ON = new Set(["validation", "not_found", "policy_denied", "unauthorized", "conflict"]);

/** The Agent API's `{ error: { kind, message } }`, for the kinds that are the caller's answer. */
async function typedError(res: Response): Promise<AppError | undefined> {
  try {
    const body = await res.clone().json() as { error?: { kind?: unknown; message?: unknown } };
    const kind = body.error?.kind;
    const message = body.error?.message;
    if (typeof kind !== "string" || !PASSED_ON.has(kind) || typeof message !== "string") return undefined;
    return AppError.of(kind as "validation", message.slice(0, 300));
  } catch {
    return undefined;
  }
}
