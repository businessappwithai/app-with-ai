// Integration: real PGlite + pgvector, real migrations, real SQL (§0.8, §III.13).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EMBEDDING_DIM } from "@lap/agent-domain";
import {
  PGliteAgentStore, PGliteBusinessCache, PGliteConversationRepository,
  PGliteKnowledgeRepository, PGliteMemoryRepository, PGliteSyncQueue, createLocalDatabase,
  type LocalDatabase,
} from "@lap/local-store";
import { FixedClock, SeededIdGen } from "@lap/shared-kernel";

const TENANT_A = "11111111-1111-7111-8111-111111111111";
const TENANT_B = "99999999-9999-7999-8999-999999999999";
const AGENT = "22222222-2222-7222-8222-222222222222";
const CONVERSATION = "33333333-3333-7333-8333-333333333333";

/** Deterministic unit vector so similarity assertions are stable (I-11). */
function vec(seed: number): number[] {
  const v = new Array<number>(EMBEDDING_DIM).fill(0);
  for (let i = 0; i < EMBEDDING_DIM; i++) v[i] = Math.sin((i + 1) * seed);
  const norm = Math.sqrt(v.reduce((n, x) => n + x * x, 0));
  return v.map((x) => x / norm);
}

let db: LocalDatabase;
let store: PGliteAgentStore;

beforeAll(async () => {
  db = await createLocalDatabase(":memory:");
  store = new PGliteAgentStore(db);
  await store.execute(
    `INSERT INTO agent_type (id, code, name, version) VALUES ($1,'shipping','Shipping','1.0.0')`,
    ["44444444-4444-7444-8444-444444444444"],
  );
  for (const tenant of [TENANT_A, TENANT_B]) {
    await store.execute(
      `INSERT INTO agent (id, agent_type_id, tenant_id, name, status)
       VALUES ($1,$2,$3,'Shipping Information','active')`,
      [tenant === TENANT_A ? AGENT : "55555555-5555-7555-8555-555555555555",
        "44444444-4444-7444-8444-444444444444", tenant],
    );
  }
}, 120_000);

afterAll(async () => {
  await store.close();
});

describe("mobile migrations", () => {
  it("creates every table the mobile schema declares (Part II §25)", async () => {
    const rows = await store.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public'`,
    );
    const tables = new Set(rows.map((r) => r.table_name));
    for (const t of [
      "agent", "agent_type", "agent_version", "agent_memory", "memory_embedding",
      "conversation", "conversation_turn", "conversation_context", "knowledge_source",
      "document", "document_chunk", "document_embedding", "local_business_cache",
      "sync_state", "sync_queue", "task", "caller",
    ]) {
      expect(tables.has(t), `missing table ${t}`).toBe(true);
    }
  });

  it("is idempotent when re-opened (Playbook P-4)", async () => {
    const { runMobileMigrations } = await import("@lap/local-store");
    const applied = await runMobileMigrations(db);
    expect(applied).toEqual([]);
  });

  it("declares vector columns at EMBEDDING_DIM (I-10)", async () => {
    const rows = await store.query<{ dims: number }>(
      `SELECT a.atttypmod AS dims FROM pg_attribute a
        JOIN pg_class c ON c.oid = a.attrelid
       WHERE c.relname = 'memory_embedding' AND a.attname = 'embedding'`,
    );
    expect(rows[0]?.dims).toBe(EMBEDDING_DIM);
  });
});

describe("memory repository", () => {
  it("upserts a fact in place rather than duplicating it (I-8)", async () => {
    const repo = new PGliteMemoryRepository(store, new SeededIdGen("10000000-0000-7000-8000"),
      new FixedClock(new Date("2026-08-12T08:00:00Z")));
    const base = {
      id: "", tenantId: TENANT_A, agentId: AGENT, scope: "caller" as const,
      subjectType: "caller", subjectId: "john-smith", key: "organization",
    };
    await repo.save({ ...base, value: "ABC Logistics", confidence: 0.8 }, vec(1));
    await repo.save({ ...base, value: "ABC Logistics Pvt Ltd", confidence: 0.95 }, vec(1));

    const found = await repo.find({ tenantId: TENANT_A, agentId: AGENT, keys: ["organization"] });
    expect(found).toHaveLength(1);
    expect(found[0]?.value).toBe("ABC Logistics Pvt Ltd");
    expect(found[0]?.confidence).toBeCloseTo(0.95, 4);
  });

  it("never returns another tenant's memory (I-7)", async () => {
    const repo = new PGliteMemoryRepository(store, new SeededIdGen("20000000-0000-7000-8000"));
    await repo.save({
      id: "", tenantId: TENANT_B, agentId: "55555555-5555-7555-8555-555555555555",
      scope: "caller", subjectType: "caller", subjectId: "john-smith", key: "organization",
      value: "OTHER TENANT CO", confidence: 0.99,
    });
    const found = await repo.find({ tenantId: TENANT_A, agentId: AGENT });
    expect(found.every((m) => m.tenantId === TENANT_A)).toBe(true);
    expect(found.map((m) => m.value)).not.toContain("OTHER TENANT CO");
  });

  it("expires memory that is no longer valid (Part II §15)", async () => {
    const clock = new FixedClock(new Date("2026-08-12T08:00:00Z"));
    const repo = new PGliteMemoryRepository(store, new SeededIdGen("30000000-0000-7000-8000"), clock);
    await repo.save({
      id: "", tenantId: TENANT_A, agentId: AGENT, scope: "conversation",
      subjectType: "conversation", subjectId: CONVERSATION, key: "temp_note",
      value: "expires soon", confidence: 0.9, validUntil: "2026-08-12T09:00:00.000Z",
    });
    expect(await repo.find({ tenantId: TENANT_A, agentId: AGENT, keys: ["temp_note"] })).toHaveLength(1);
    clock.advance(2 * 60 * 60 * 1000);
    expect(await repo.find({ tenantId: TENANT_A, agentId: AGENT, keys: ["temp_note"] })).toHaveLength(0);
  });
});

describe("vector search", () => {
  it("ranks the nearest memory first and filters by tenant (I-7, I-10)", async () => {
    const repo = new PGliteMemoryRepository(store, new SeededIdGen("40000000-0000-7000-8000"));
    await repo.save({
      id: "", tenantId: TENANT_A, agentId: AGENT, scope: "caller", subjectType: "caller",
      subjectId: "john-smith", key: "common_topic", value: "export documentation",
      confidence: 0.87,
    }, vec(2));

    const results = await store.vectorSearch({
      table: "memory_embedding", queryEmbedding: vec(2), limit: 3, tenantId: TENANT_A,
    });
    expect(results.length).toBeGreaterThan(0);
    expect(results[0]?.content).toContain("export documentation");
    expect(results[0]?.score).toBeGreaterThan(0.99);
    expect(results.every((r) => r.authority === "memory")).toBe(true);
  });

  it("rejects an embedding of the wrong dimension (I-10)", async () => {
    await expect(store.vectorSearch({
      table: "memory_embedding", queryEmbedding: [1, 2, 3], limit: 1, tenantId: TENANT_A,
    })).rejects.toMatchObject({ kind: "validation", invariant: "I-10" });
  });

  it("rejects an unlisted filter column instead of interpolating it (§0.7)", async () => {
    await expect(store.vectorSearch({
      table: "memory_embedding", queryEmbedding: vec(1), limit: 1, tenantId: TENANT_A,
      filter: { "value; DROP TABLE agent_memory": "x" },
    })).rejects.toMatchObject({ kind: "validation" });
  });

  it("retrieves knowledge chunks with provenance (Part II §133)", async () => {
    const knowledge = new PGliteKnowledgeRepository(store);
    await store.execute(
      `INSERT INTO knowledge_source (id, tenant_id, agent_type_id, code, name, source_type, version, status)
       VALUES ($1,$2,$3,'shipping_sop','Shipping SOP','manual','2026.08.12','active')
       ON CONFLICT (id) DO NOTHING`,
      ["66666666-6666-7666-8666-666666666666", TENANT_A, "44444444-4444-7444-8444-444444444444"],
    );
    await store.execute(
      `INSERT INTO document (id, knowledge_source_id, title) VALUES ($1,$2,'MSC Export Documentation Procedure')
       ON CONFLICT (id) DO NOTHING`,
      ["77777777-7777-7777-8777-777777777777", "66666666-6666-7666-8666-666666666666"],
    );
    await knowledge.upsertChunk({
      id: "88888888-8888-7888-8888-888888888888", tenantId: TENANT_A,
      documentId: "77777777-7777-7777-8777-777777777777", sequenceNo: 1,
      content: "Documentation cutoff for MSC exports at Chennai is 48 hours before vessel ETD.",
      section: "Documentation Cutoff", title: "MSC Export Documentation Procedure",
      sourceCode: "shipping_sop", version: "2026.08.12",
    }, vec(3));

    const hits = await knowledge.search(
      { tenantId: TENANT_A, agentId: AGENT, text: "documentation cutoff", limit: 3 },
      vec(3),
    );
    expect(hits[0]?.title).toBe("MSC Export Documentation Procedure");
    expect(hits[0]?.section).toBe("Documentation Cutoff");
    expect(hits[0]?.version).toBe("2026.08.12");

    // ADR-0019: a source held to certain pages gives only those; any other source is untouched.
    const held = (source: string, titles: string[]) => knowledge.search({
      tenantId: TENANT_A, agentId: AGENT, text: "documentation cutoff", limit: 3, pages: { source, titles },
    }, vec(3));
    expect(await held("shipping_sop", [])).toEqual([]);
    expect(await held("shipping_sop", ["msc export documentation procedure"])).toHaveLength(1);
    expect(await held("another_source", [])).toHaveLength(1);

    const asContext = await store.vectorSearch({
      table: "document_embedding", queryEmbedding: vec(3), limit: 2, tenantId: TENANT_A,
    });
    expect(asContext[0]?.authority).toBe("knowledge");
    expect(asContext[0]?.provenance.title).toBe("MSC Export Documentation Procedure");
    expect(asContext[0]?.tokens).toBeGreaterThan(0);
  });
});

describe("conversation repository", () => {
  it("assigns turn sequence numbers server-side across channels (Part II §120)", async () => {
    const repo = new PGliteConversationRepository(store, new SeededIdGen("aaaaaaaa-0000-7000-8000"));
    await repo.create({
      id: CONVERSATION, tenantId: TENANT_A, agentId: AGENT, channel: "chat", status: "open",
      startedAt: "2026-08-12T08:00:00.000Z",
    });
    for (const [speaker, content, channel] of [
      ["user", "Where is MSCU1234567?", "chat"],
      ["agent", "Discharged at Chennai.", "chat"],
      ["user", "What is the vessel ETA?", "voice"],
    ] as const) {
      await repo.appendTurn({
        id: "", conversationId: CONVERSATION, sequenceNo: 0, speaker, content, channel,
        createdAt: "2026-08-12T08:01:00.000Z",
      });
    }
    const turns = await repo.recentTurns(CONVERSATION, 10);
    expect(turns.map((t) => t.sequenceNo)).toEqual([1, 2, 3]);
    expect(turns.map((t) => t.channel)).toEqual(["chat", "chat", "voice"]);
    expect(await repo.turnCount(CONVERSATION)).toBe(3);
  });

  it("scopes conversation reads by tenant (I-7)", async () => {
    const repo = new PGliteConversationRepository(store);
    expect(await repo.get(TENANT_B, CONVERSATION)).toBeUndefined();
    expect(await repo.get(TENANT_A, CONVERSATION)).toBeDefined();
  });
});

describe("business cache + sync queue", () => {
  it("marks entries stale once their TTL passes (Part II §128)", async () => {
    const clock = new FixedClock(new Date("2026-08-12T08:00:00Z"));
    const cache = new PGliteBusinessCache(store, clock);
    await cache.put({
      tenantId: TENANT_A, key: "container:MSCU1234567", entityType: "container",
      payload: { status: "DISCHARGED" }, source: "shipping-service",
      retrievedAt: "2026-08-12T08:00:00.000Z", expiresAt: "2026-08-12T08:05:00.000Z",
    });
    expect((await cache.get(TENANT_A, "container:MSCU1234567"))?.stale).toBe(false);
    clock.advance(10 * 60 * 1000);
    expect((await cache.get(TENANT_A, "container:MSCU1234567"))?.stale).toBe(true);
    expect(await cache.purgeExpired(clock.now().toISOString())).toBe(1);
  });

  it("forgets one tenant's answer once the service has refused it (ADR-0019)", async () => {
    const cache = new PGliteBusinessCache(store, new FixedClock(new Date("2026-12-22T08:00:00Z")));
    const entry = {
      key: "appwithai:list", entityType: "appwithai", payload: { total: 1 }, source: "appwithai",
      retrievedAt: "2026-12-22T08:00:00.000Z",
    };
    await cache.put({ ...entry, tenantId: TENANT_A });
    await cache.put({ ...entry, tenantId: TENANT_B });
    await cache.remove(TENANT_A, entry.key);
    expect(await cache.get(TENANT_A, entry.key)).toBeUndefined();
    expect(await cache.get(TENANT_B, entry.key)).toBeDefined();
  });

  it("queues device writes for the server (I-2, Part II §125)", async () => {
    const queue = new PGliteSyncQueue(store, new SeededIdGen("bbbbbbbb-0000-7000-8000"));
    await queue.enqueue({
      tenantId: TENANT_A, entity: "agent_memory", entityId: "88888888-8888-7888-8888-888888888881",
      operation: "insert", payload: { key: "preferred_language", value: "en" },
    });
    expect(await queue.size()).toBe(1);
    const [pending] = await queue.pending(10);
    expect(pending?.entity).toBe("agent_memory");
    await queue.markFailed(pending!.id, "offline");
    expect((await queue.pending(10))[0]?.attempts).toBe(1);
    await queue.markSent(pending!.id);
    expect(await queue.size()).toBe(0);
  });
});

describe("live queries (Part II §61)", () => {
  it("pushes updates when the underlying table changes", async () => {
    const { liveQuery } = await import("@lap/local-store");
    const seen: number[] = [];
    const handle = await liveQuery<{ n: string | number }>(
      db, "SELECT count(*) AS n FROM task WHERE tenant_id = $1", [TENANT_A],
      (rows) => seen.push(Number(rows[0]?.n ?? 0)),
    );
    await store.execute(
      `INSERT INTO task (id, tenant_id, agent_id, title, status)
       VALUES ($1,$2,$3,'Follow up on MSCU1234567','open')`,
      ["99999999-0000-7000-8000-000000000001", TENANT_A, AGENT],
    );
    await new Promise((r) => setTimeout(r, 300));
    await handle.unsubscribe();
    expect(seen.at(-1)).toBe(1);
  });
});
