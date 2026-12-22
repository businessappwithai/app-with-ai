import { describe, expect, it } from "vitest";
import { TEST_AGENT, TEST_TENANT, fakeMemory } from "@lap/agent-domain/testing";
import { InMemoryServerStore } from "@lap/agent-api";
import { MemoryService } from "./index.js";

const OTHER_TENANT = "99999999-9999-7999-8999-999999999999";

function setup(restrictedKeys?: readonly string[]) {
  const store = new InMemoryServerStore();
  const service = restrictedKeys === undefined
    ? new MemoryService(store)
    : new MemoryService(store, restrictedKeys);
  return { store, service };
}

describe("MemoryService", () => {
  it("returns only the requesting tenant's memories (I-7)", async () => {
    const { service } = setup();
    await service.save(fakeMemory({ key: "organization", value: "ABC Logistics" }), "server");
    await service.save(
      fakeMemory({ tenantId: OTHER_TENANT, key: "organization", value: "Rival Freight" }),
      "server",
    );

    const items = await service.query({ tenantId: TEST_TENANT, agentId: TEST_AGENT });

    expect(items).toHaveLength(1);
    expect(items[0]?.value).toBe("ABC Logistics");
  });

  it("refuses reads and writes that carry no tenant (I-7)", async () => {
    const { service } = setup();
    await expect(service.query({ tenantId: "", agentId: TEST_AGENT }))
      .rejects.toMatchObject({ kind: "unauthorized", invariant: "I-7" });
    await expect(service.save(fakeMemory({ tenantId: "" }), "server"))
      .rejects.toMatchObject({ kind: "unauthorized", invariant: "I-7" });
  });

  it("will not accept restricted keys written from a device (I-2)", async () => {
    const { service, store } = setup();
    for (const key of ["credit_limit", "payment_terms"]) {
      await expect(service.save(fakeMemory({ key, value: 1_000_000 }), "device"))
        .rejects.toMatchObject({ kind: "policy_denied", invariant: "I-2" });
    }
    expect(await store.queryMemory({ tenantId: TEST_TENANT, agentId: TEST_AGENT })).toEqual([]);
  });

  it("accepts the same restricted key from the server", async () => {
    const { service } = setup();
    await service.save(fakeMemory({ key: "credit_limit", value: 50_000 }), "server");
    const [item] = await service.query({
      tenantId: TEST_TENANT, agentId: TEST_AGENT, keys: ["credit_limit"],
    });
    expect(item?.value).toBe(50_000);
  });

  it("accepts ordinary keys from a device", async () => {
    const { service } = setup();
    await service.save(fakeMemory({ key: "preferred_language", value: "ta" }), "device");
    const items = await service.query({ tenantId: TEST_TENANT, agentId: TEST_AGENT });
    expect(items.map((m) => m.key)).toEqual(["preferred_language"]);
  });

  it("honours a caller-supplied restricted-key list instead of the default", async () => {
    const { service } = setup(["discount_tier"]);
    await expect(service.save(fakeMemory({ key: "discount_tier" }), "device"))
      .rejects.toMatchObject({ kind: "policy_denied" });
    // The defaults no longer apply once the list is replaced.
    await expect(service.save(fakeMemory({ key: "credit_limit" }), "device")).resolves.toBeUndefined();
  });
});
