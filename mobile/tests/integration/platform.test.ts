// Integration: the whole vertical — PGlite device DB, agent packages, RAG, policy, tools,
// the Agent API and the fixture shipping upstream (Part II §139's MVP, end to end).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AgentResponse, AgentSession } from "@lap/agent-domain";
import { buildPlatform, seedDevice, type Platform } from "@lap/agent-core";
import { AgentApi, InMemoryServerStore } from "@lap/agent-api";
import { DevHeaderAuthenticator } from "@lap/auth";
import { nullLogger } from "@lap/shared-kernel";
import { SHAPES } from "../../infrastructure/electric/shapes.js";

const TENANT = "11111111-1111-7111-8111-111111111111";

let api: AgentApi;
let apiPort: number;
let platform: Platform;
let shippingAgentId: string;

function config(agentApiUrl: string) {
  return {
    databaseUrl: "postgres://localhost:5432/agent",
    electricUrl: "http://localhost:5133",
    syncPollMs: 1000,
    agentApiUrl,
    agentApiTimeoutMs: 4000,
    llmProvider: "local" as const,
    llmModel: "qwen3-0.6b",
    llmRuntime: "heuristic" as const,
    llmTemperature: 0.2,
    llmMaxOutputTokens: 256,
    llmTimeoutMs: 8000,
    embeddingModel: "hashing-384-v1",
    embeddingDim: 384,
    asrRuntime: "sherpa-onnx",
    ttsRuntime: "sherpa-onnx",
    contextTokenBudget: 1800,
    ragMaxChunks: 6,
    memoryMaxFacts: 12,
    logLevel: "error" as const,
    enabledAgents: [],
  };
}

beforeAll(async () => {
  api = new AgentApi({
    logger: nullLogger, store: new InMemoryServerStore(), authenticator: new DevHeaderAuthenticator(),
  });
  apiPort = await api.listen(0);

  platform = await buildPlatform({
    dataDir: ":memory:",
    logger: nullLogger,
    config: config(`http://127.0.0.1:${apiPort}`),
    tenantId: TENANT,
    shapes: SHAPES,
  });

  const seeded = await seedDevice({
    local: platform.local,
    knowledge: platform.repositories.knowledge,
    embedder: platform.embedder,
    tenantId: TENANT,
    agents: platform.agents,
  });
  shippingAgentId = seeded.agents.find((a) => a.code === "shipping-information")?.agentId ?? "";
  expect(shippingAgentId).not.toBe("");
  expect(seeded.chunks).toBeGreaterThan(0);
}, 120_000);

afterAll(async () => {
  await platform.dispose();
  await api.close();
});

async function ask(text: string, session?: AgentSession): Promise<{
  session: AgentSession; response: AgentResponse;
}> {
  const agent = platform.agent("shipping-information");
  const s = session ?? await agent.chat.start({
    tenantId: TENANT, agentId: shippingAgentId, subjectType: "caller", subjectId: "john-smith",
  });
  const response = await agent.chat.send(s, text);
  return { session: s, response };
}

describe("agent packages", () => {
  it("loads every package with its scopes and grants", () => {
    const codes = platform.agents.map((a) => a.code).sort();
    expect(codes).toEqual([
      "business-application", "personal-secretary", "shipping-information", "yard-operations",
    ]);

    // ADR-0014 (D1): the AppWithAI agent may read, and nothing else; no shipping reach either.
    const business = platform.agents.find((a) => a.code === "business-application");
    expect([...(business?.grants ?? [])].sort()).toEqual(["appwithai:read", "appwithai:write", "reporting:read"]);
    expect(business?.tools.some((t) => t.startsWith("shipping."))).toBe(false);

    const shipping = platform.agents.find((a) => a.code === "shipping-information");
    expect(shipping?.grants).toContain("shipping:read");
    expect(shipping?.tools).toContain("shipping.container.lookup");

    // I-8: the secretary has no shipping grant, so it cannot reach shipping tools at all.
    const secretary = platform.agents.find((a) => a.code === "personal-secretary");
    expect(secretary?.grants).toEqual([]);
    expect(secretary?.memoryScopes).not.toContain("caller");
  });
});

describe("live business questions (Part II §140)", () => {
  it("answers a container question from live service data with provenance (I-5, I-6)", async () => {
    const { response } = await ask("Where is MSCU1234567?");

    expect(response.text).toContain("MSCU1234567");
    expect(response.text).toMatch(/DISCHARGED/i);
    expect(response.text).toMatch(/Chennai Container Terminal/i);

    const live = response.evidence.items.filter((i) => i.kind === "live");
    expect(live).toHaveLength(1);
    expect(live[0]?.authority).toBe("live_service");
    expect(live[0]?.provenance.freshness).toBe("live");
    expect(response.disclosures.join(" ")).toMatch(/live data/i);
  });

  it("asks for the reference instead of guessing when the entity is missing (I-6)", async () => {
    const { response } = await ask("Where is my container?");
    expect(response.text).toMatch(/which container/i);
    expect(response.toolCalls).toHaveLength(0);
  });

  it("reports a not-found container as not found, never as a guess (I-6)", async () => {
    const { response } = await ask("What is the status of ZZZU0000000?");
    expect(response.text).not.toMatch(/DISCHARGED|GATE_IN|ON_VESSEL/);
    expect(response.text).toMatch(/couldn't reach|don't have|not found|try again/i);
  });

  it("carries the entity across turns (Part II §42 TASK layer)", async () => {
    const first = await ask("Where is TGHU7654321?");
    expect(first.response.text).toMatch(/GATE_IN/i);

    const second = await ask("What is the vessel ETA?", first.session);
    // The follow-up has no container number in it; the plan must reuse the one in play.
    expect(second.response.evidence.plan?.entities["containerNo"]).toBe("TGHU7654321");
  });
});

describe("knowledge questions", () => {
  it("answers a procedure question from cited local knowledge (Part II §133)", async () => {
    const { response } = await ask("What is the documentation cutoff procedure for MSC exports?");

    const knowledge = response.evidence.items.filter((i) => i.kind === "knowledge");
    expect(knowledge.length).toBeGreaterThan(0);
    expect(knowledge[0]?.provenance.title).toBeDefined();
    expect(knowledge[0]?.provenance.version).toBe("2026.08.12");
    expect(response.text.toLowerCase()).toContain("cutoff");
  });

  it("does not consult knowledge for a live-status question (I-3)", async () => {
    const { response } = await ask("Where is MSCU1234567?");
    expect(response.evidence.items.some((i) => i.kind === "knowledge")).toBe(false);
  });
});

describe("memory (Part II §13–16)", () => {
  it("remembers an explicitly stated fact and recalls it next turn (I-8)", async () => {
    const first = await ask("I am from ABC Logistics. Where is MSCU1234567?");
    expect(first.response.text).toMatch(/MSCU1234567/);

    const stored = await platform.repositories.memory.find({
      tenantId: TENANT, agentId: shippingAgentId, scope: "caller", subjectId: "john-smith",
    });
    const organization = stored.find((m) => m.key === "organization");
    expect(organization?.value).toBe("ABC Logistics");

    const second = await ask("Where is MSCU1234567?", first.session);
    const memoryItems = second.response.evidence.items.filter((i) => i.kind === "memory");
    expect(memoryItems.some((i) => i.content.includes("ABC Logistics"))).toBe(true);
  });

  it("queues memory writes for the server rather than treating them as authoritative (I-2)", async () => {
    expect(await platform.repositories.queue.size()).toBeGreaterThan(0);
    const pending = await platform.repositories.queue.pending(10);
    expect(pending.every((p) => p.tenantId === TENANT)).toBe(true);
    expect(pending.some((p) => p.entity === "agent_memory")).toBe(true);
  });

  it("keeps live service data above memory when they disagree (I-5, Part II §66)", async () => {
    // Plant a stale memory claiming the container is still loaded.
    await platform.repositories.memory.save({
      id: "", tenantId: TENANT, agentId: shippingAgentId, scope: "task",
      subjectType: "caller", subjectId: "john-smith", key: "container_status",
      value: "LOADED", confidence: 0.9,
    });

    const { response } = await ask("Where is MSCU1234567?");
    expect(response.text).toMatch(/DISCHARGED/i);
    expect(response.text).not.toMatch(/\bLOADED\b/);

    const [top] = response.evidence.items;
    expect(top?.authority).toBe("live_service");   // I-5 ordering, verifiable in the pack
  });
});

describe("offline mode (I-13, Part II §94)", () => {
  it("serves a cached answer with a freshness disclosure when the network is gone", async () => {
    const agent = platform.agent("shipping-information");
    const session = await agent.chat.start({
      tenantId: TENANT, agentId: shippingAgentId, subjectType: "caller", subjectId: "jane",
    });

    // Warm the cache while online.
    const online = await agent.chat.send(session, "Where is MSCU1234567?");
    expect(online.text).toMatch(/DISCHARGED/i);

    platform.network.set("offline");
    const offline = await agent.chat.send(session, "Where is MSCU1234567?");

    expect(offline.offline).toBe(true);
    expect(offline.text).toMatch(/DISCHARGED|offline/i);
    expect(offline.disclosures.join(" ")).toMatch(/synchronized|offline|cached/i);
    platform.network.set("online");
  });

  it("still answers knowledge questions with no network at all", async () => {
    platform.network.set("offline");
    const { response } = await ask("What is the gate-in cutoff at Chennai?");
    expect(response.evidence.items.some((i) => i.kind === "knowledge")).toBe(true);
    platform.network.set("online");
  });
});

describe("conversation continuity (Part II §120)", () => {
  it("continues a chat conversation on the voice channel", async () => {
    const agent = platform.agent("shipping-information");
    const chatSession = await agent.chat.start({
      tenantId: TENANT, agentId: shippingAgentId, subjectType: "caller", subjectId: "john-smith",
    });
    await agent.chat.send(chatSession, "Where is MSCU1234567?");

    // Same conversation id, different channel: one conversation, one memory, one brain.
    const voiceSession = await agent.runtime.startSession({
      tenantId: TENANT, agentId: shippingAgentId, channel: "voice",
      conversationId: chatSession.conversationId,
    });
    const voice = await agent.runtime.process(voiceSession, {
      text: "What is the vessel ETA?", channel: "voice",
    });

    expect(voice.evidence.plan?.entities["containerNo"]).toBe("MSCU1234567");
    const turns = await platform.repositories.conversation.recentTurns(chatSession.conversationId, 20);
    expect(turns.some((t) => t.channel === "chat")).toBe(true);
    expect(turns.some((t) => t.channel === "voice")).toBe(true);
    expect(turns.map((t) => t.sequenceNo)).toEqual([...turns.map((t) => t.sequenceNo)].sort((a, b) => a - b));
  });
});

describe("tenancy (I-7)", () => {
  it("refuses to start a session without a tenant", async () => {
    const agent = platform.agent("shipping-information");
    await expect(agent.chat.start({ tenantId: "", agentId: shippingAgentId }))
      .rejects.toMatchObject({ kind: "unauthorized", invariant: "I-7" });
  });

  it("never returns another tenant's memory through the Agent API", async () => {
    const other = "99999999-9999-7999-8999-999999999999";
    const res = await fetch(`http://127.0.0.1:${apiPort}/api/v1/agents/${shippingAgentId}/memory`, {
      headers: { "x-tenant-id": other },
    });
    const body = (await res.json()) as { items: unknown[] };
    expect(body.items).toEqual([]);
  });

  it("rejects an unauthenticated API request with 401 and a Bearer challenge", async () => {
    const res = await fetch(`http://127.0.0.1:${apiPort}/api/v1/knowledge/search`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "cutoff" }),
    });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toBe("Bearer");
  });
});

describe("agent isolation (I-8)", () => {
  it("does not let the personal secretary reach shipping tools", async () => {
    const secretary = platform.agent("personal-secretary");
    const session = await secretary.chat.start({
      tenantId: TENANT, agentId: shippingAgentId, subjectType: "user", subjectId: "john-smith",
    });
    const response = await secretary.chat.send(session, "Where is MSCU1234567?");

    expect(response.toolCalls).toHaveLength(0);
    expect(response.text).not.toMatch(/DISCHARGED/i);
  });
});

describe("device seeding (Part II §73)", () => {
  it("never marks a document installed when its chunks were not all written", async () => {
    const tenant = "6f1d2c3b-4a5e-4f60-8a71-92b3c4d5e6f7";
    const shipping = platform.agents.filter((a) => a.code === "shipping-information");
    let calls = 0;
    const failing = {
      ...platform.repositories.knowledge,
      upsertChunk: async (...args: Parameters<typeof platform.repositories.knowledge.upsertChunk>) => {
        calls += 1;
        if (calls === 2) throw new Error("interrupted");
        await platform.repositories.knowledge.upsertChunk(...args);
      },
    } as typeof platform.repositories.knowledge;

    await expect(seedDevice({
      local: platform.local, knowledge: failing, embedder: platform.embedder, tenantId: tenant,
      agents: shipping,
    })).rejects.toThrow("interrupted");

    // The interrupted document left nothing behind, so the next launch installs it again.
    const rows = await platform.local.query<{ n: string | number }>(
      `SELECT count(*) AS n FROM document_chunk WHERE tenant_id = $1`, [tenant]);
    expect(Number(rows[0]?.n)).toBe(0);
    const again = await seedDevice({
      local: platform.local, knowledge: platform.repositories.knowledge, embedder: platform.embedder,
      tenantId: tenant, agents: shipping,
    });
    expect(again.skipped).toBe(0);
    expect(again.documents).toBeGreaterThan(0);
  }, 60_000);
});
