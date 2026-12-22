import { AppError, type MemoryItem, type MemoryQuery } from "@lap/agent-domain";
import type { ServerStore } from "@lap/agent-api";

/**
 * Part II §17 — the server-side memory service. It exists to enforce two things the device
 * cannot enforce for itself: tenancy on every read (I-7), and validation of sensitive facts
 * before they become authoritative (Part II §125).
 */
export class MemoryService {
  constructor(
    private readonly store: ServerStore,
    /** Keys that require server validation before they are accepted from a device. */
    private readonly restrictedKeys: readonly string[] = ["credit_limit", "payment_terms"],
  ) {}

  async query(query: MemoryQuery): Promise<MemoryItem[]> {
    this.assertTenant(query.tenantId);
    return this.store.queryMemory(query);
  }

  async save(item: MemoryItem, source: "server" | "device"): Promise<void> {
    this.assertTenant(item.tenantId);
    if (source === "device" && this.restrictedKeys.includes(item.key)) {
      throw AppError.of("policy_denied",
        `memory key ${item.key} may not be written from a device`, { invariant: "I-2" });
    }
    await this.store.saveMemory(item);
  }

  private assertTenant(tenantId: string): void {
    if (tenantId === "") {
      throw AppError.of("unauthorized", "memory access without a tenant", { invariant: "I-7" });
    }
  }
}
