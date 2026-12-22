import { AppError, type AccessTokenProvider } from "@lap/agent-domain";
import { bearerHeader, withTimeout } from "@lap/shared-kernel";
import type { SyncPusher } from "./ElectricSyncStore.js";

/** Pushes device-originated writes to the Agent API. The server remains authoritative (I-2). */
export class HttpSyncPusher implements SyncPusher {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs = 5000,
    private readonly fetchImpl: typeof fetch = fetch,
    /** Short-lived access token source (§89). Omitted in AUTH_MODE=dev. */
    private readonly accessToken?: AccessTokenProvider,
  ) {}

  async push(item: {
    entity: string; entityId: string; operation: string;
    payload: Record<string, unknown>; tenantId: string;
  }): Promise<void> {
    const auth = await bearerHeader(this.accessToken);
    const res = await withTimeout(
      () => this.fetchImpl(new URL("/api/v1/sync/push", this.baseUrl).toString(), {
        method: "POST",
        headers: { "content-type": "application/json", "x-tenant-id": item.tenantId, ...auth },
        body: JSON.stringify(item),
      }),
      this.timeoutMs,
      "sync.push",
    );
    if (res.status === 401 || res.status === 403) {
      // Not a data conflict: the write is fine, the credential is not. It stays in the outbox and
      // is retried once the host supplies a valid token.
      throw AppError.of("unauthorized", `sync push refused: ${res.status}`, { invariant: "I-7" });
    }
    if (!res.ok) {
      throw AppError.of(
        // 429 is the server asking us to slow down, not a data conflict: the write stays queued.
        res.status >= 500 || res.status === 429 ? "unavailable" : "conflict",
        `sync push rejected: ${res.status}`,
        { invariant: "I-2" },
      );
    }
  }
}
