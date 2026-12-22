import { describe, expect, it } from "vitest";
import { TEST_AGENT, TEST_TENANT } from "@lap/agent-domain/testing";
import { InMemoryServerStore } from "@lap/agent-api";
import { ServerRagService } from "./index.js";

const OTHER_TENANT = "99999999-9999-7999-8999-999999999999";

function seeded(): ServerRagService {
  const store = new InMemoryServerStore();
  store.seedKnowledge([
    {
      tenantId: TEST_TENANT, title: "Detention policy", section: "Free time",
      content: "Detention charges start after the free time expires at the terminal.",
      sourceCode: "sop", version: "v3",
    },
    {
      tenantId: TEST_TENANT, title: "Gate procedure", section: "Pickup",
      content: "Drivers present the release order and truck plate at the gate.",
      sourceCode: "sop", version: "v1",
    },
    {
      tenantId: OTHER_TENANT, title: "Rival detention terms",
      content: "Detention charges start after the free time expires at the terminal.",
      sourceCode: "sop", version: "v9",
    },
  ]);
  return new ServerRagService(store);
}

describe("ServerRagService", () => {
  it("never returns another tenant's knowledge (I-7)", async () => {
    const { items } = await seeded().search({
      tenantId: TEST_TENANT, agentId: TEST_AGENT, text: "detention charges free time",
    });
    expect(items.length).toBeGreaterThan(0);
    expect(items.map((i) => i.title)).not.toContain("Rival detention terms");
    expect(items.every((i) => i.version !== "v9")).toBe(true);
  });

  it("ranks the matching chunk first and maps provenance into the result shape", async () => {
    const result = await seeded().search({
      tenantId: TEST_TENANT, agentId: TEST_AGENT, text: "detention charges free time", limit: 2,
    });
    const [top] = result.items;

    expect(result.degraded).toBe(false);
    expect(top).toMatchObject({
      title: "Detention policy",
      section: "Free time",
      sourceId: "sop",
      version: "v3",
    });
    expect(top?.content).toContain("free time");
    expect(typeof top?.score).toBe("number");
    expect(result.items.length).toBeLessThanOrEqual(2);
  });

  it("gives each remote item a stable id when the store has no source id", async () => {
    const { items } = await seeded().search({
      tenantId: TEST_TENANT, agentId: TEST_AGENT, text: "gate release order",
    });
    expect(items.map((i) => i.id)).toEqual(items.map((_, n) => `remote:${n}`));
  });

  it("returns nothing for a tenant with no knowledge", async () => {
    const { items } = await seeded().search({
      tenantId: "88888888-8888-7888-8888-888888888888", agentId: TEST_AGENT, text: "detention",
    });
    expect(items).toEqual([]);
  });
});
