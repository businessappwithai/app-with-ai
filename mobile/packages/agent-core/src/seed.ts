import {
  type AgentDefinition, type Embedder, type KnowledgeRepository, type LocalAgentStore,
  type TenantId, type Uuid,
} from "@lap/agent-domain";
import { type IdGen, Uuid7Gen, type Logger, nullLogger } from "@lap/shared-kernel";
import { chunkDocument, checksum } from "@lap/rag";
import { AGENT_PACKAGES } from "./agents.generated.js";

export interface SeedOptions {
  local: LocalAgentStore;
  knowledge: KnowledgeRepository;
  embedder: Embedder;
  tenantId: TenantId;
  agents: readonly AgentDefinition[];
  ids?: IdGen;
  logger?: Logger;
}

export interface SeedResult {
  agents: { code: string; agentId: Uuid }[];
  documents: number;
  chunks: number;
  skipped: number;
}

/**
 * Part II §73 + §139 — installs the agent packages and their knowledge into the device database.
 *
 * This is what makes the MVP work on a phone that has never seen the server: agent rows exist
 * locally, the knowledge is chunked and embedded locally, and retrieval is available offline
 * (I-13). When Electric later syncs the authoritative rows, the server's copy wins (I-2), which
 * is why every id here is derived deterministically from the tenant and the package id rather
 * than generated fresh — a re-seed converges instead of duplicating.
 */
export async function seedDevice(options: SeedOptions): Promise<SeedResult> {
  const log = options.logger ?? nullLogger;
  const ids = options.ids ?? new Uuid7Gen();
  const result: SeedResult = { agents: [], documents: 0, chunks: 0, skipped: 0 };

  for (const definition of options.agents) {
    const agentTypeId = deterministicUuid(`agent_type:${definition.code}`);
    const agentId = agentIdFor(options.tenantId, definition.code);

    await options.local.execute(
      `INSERT INTO agent_type (id, code, name, version, configuration)
       VALUES ($1,$2,$3,$4,$5::jsonb)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, version = EXCLUDED.version`,
      [agentTypeId, definition.code, definition.name, definition.packageVersion,
        JSON.stringify({ packageId: definition.packageId })],
    );
    await options.local.execute(
      `INSERT INTO agent (id, agent_type_id, tenant_id, name, status, configuration)
       VALUES ($1,$2,$3,$4,'active',$5::jsonb)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, status = 'active'`,
      [agentId, agentTypeId, options.tenantId, definition.name,
        JSON.stringify({ channels: definition.channels })],
    );
    result.agents.push({ code: definition.code, agentId });

    const pkg = Object.values(AGENT_PACKAGES)
      .find((p) => (p.manifest["package"] as { id?: string } | undefined)?.id
        === definition.packageId);
    if (pkg === undefined) continue;

    const knowledgeSourceId = deterministicUuid(`ks:${options.tenantId}:${definition.rag.profile}`);
    await options.local.execute(
      `INSERT INTO knowledge_source
         (id, tenant_id, agent_type_id, code, name, source_type, version, status)
       VALUES ($1,$2,$3,$4,$5,'manual',$6,'active')
       ON CONFLICT (id) DO UPDATE SET version = EXCLUDED.version`,
      [knowledgeSourceId, options.tenantId, agentTypeId, definition.rag.profile,
        `${definition.name} knowledge`, definition.rag.version],
    );

    for (const doc of pkg.knowledge) {
      const documentId = deterministicUuid(`doc:${options.tenantId}:${doc.path}`);
      const sum = checksum(doc.content);

      // Part II §73: unchanged documents are not re-chunked or re-embedded.
      const existing = await options.local.query<{ checksum: string | null }>(
        "SELECT checksum FROM document WHERE id = $1", [documentId],
      );
      if (existing[0]?.checksum === sum) {
        result.skipped += 1;
        continue;
      }

      const chunks = chunkDocument(doc.content);
      // Embed heading + section + body. Headings carry the term people actually ask about
      // ("VGM", "Demurrage") while the prose spells it out, so leaving them out of the vector
      // loses exactly the queries a glossary exists to answer.
      const embeddings = await options.embedder.embed(
        chunks.map((c) => embeddableText(doc.title, c.section, c.content)),
      );

      // One transaction per document: the checksum that marks a document done is written with its
      // chunks, so an interrupted seed never leaves a document that the next launch skips with
      // chunks missing. It is also one write-back to IndexedDB instead of one per statement.
      let written = 0;
      await options.local.transaction(async () => {
        await options.local.execute(
          `INSERT INTO document (id, knowledge_source_id, title, document_type, language, checksum)
           VALUES ($1,$2,$3,'markdown','en',$4)
           ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, checksum = EXCLUDED.checksum`,
          [documentId, knowledgeSourceId, doc.title, sum],
        );
        for (const [i, chunk] of chunks.entries()) {
          const embedding = embeddings[i];
          if (embedding === undefined) continue;
          await options.knowledge.upsertChunk({
            id: deterministicUuid(`chunk:${documentId}:${chunk.sequenceNo}`),
            tenantId: options.tenantId,
            documentId,
            sequenceNo: chunk.sequenceNo,
            content: chunk.content,
            ...(chunk.section === undefined ? {} : { section: chunk.section }),
            title: doc.title,
            sourceCode: doc.sourceCode,
            version: definition.rag.version,
          }, embedding);
          written += 1;
        }
      });
      result.documents += 1;
      result.chunks += written;
    }
  }

  log.info("device seeded", {
    agents: result.agents.length, documents: result.documents, chunks: result.chunks,
    skipped: result.skipped,
  });
  // `ids` stays part of the contract for callers that want non-deterministic seeding.
  void ids;
  return result;
}

/** The text a chunk is indexed under: its document title, its section, then its body. */
export function embeddableText(
  title: string,
  section: string | undefined,
  content: string,
): string {
  return [title, section, content].filter((p) => p !== undefined && p !== "").join("\n");
}

/**
 * Stable UUIDv4-shaped id derived from a name. Seeding must converge across devices and reruns,
 * and the server's own rows are keyed the same way, so a synced row overwrites the seeded one
 * instead of colliding with it (I-2).
 */
/**
 * The id of an agent for a tenant. The device derives it rather than being told: the same tenant
 * and agent code always give the same id, so local rows, memory scope and agent-scoped sync shapes
 * all agree. A server that provisions agent rows must use this same rule for them to line up.
 */
export function agentIdFor(tenantId: string, code: string): string {
  return deterministicUuid(`agent:${tenantId}:${code}`);
}

export function deterministicUuid(name: string): string {
  let h1 = 0x9e3779b9;
  let h2 = 0x85ebca6b;
  let h3 = 0xc2b2ae35;
  let h4 = 0x27d4eb2f;
  for (let i = 0; i < name.length; i++) {
    const c = name.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761) >>> 0;
    h2 = Math.imul(h2 ^ h1, 1597334677) >>> 0;
    h3 = Math.imul(h3 ^ h2, 2246822519) >>> 0;
    h4 = Math.imul(h4 ^ h3, 3266489917) >>> 0;
  }
  const hex = [h1, h2, h3, h4].map((h) => (h >>> 0).toString(16).padStart(8, "0")).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}
