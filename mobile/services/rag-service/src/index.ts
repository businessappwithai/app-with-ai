import type { KnowledgeQuery, RagService } from "@lap/agent-domain";
import type { ServerStore } from "@lap/agent-api";

/**
 * Server-side retrieval (Part II §34's remote half). The device asks for this only when its
 * local index is insufficient or its RAG profile is hybrid; the response shape is identical to
 * local retrieval so the ContextManager cannot tell them apart (I-3).
 */
export class ServerRagService implements RagService {
  constructor(private readonly store: ServerStore) {}

  async search(query: KnowledgeQuery): Promise<{
    items: { id: string; sourceId: string; title: string; section?: string | undefined;
      content: string; score: number; version: string }[];
    degraded: boolean;
  }> {
    const items = await this.store.searchKnowledge(query);
    return {
      items: items.map((item, i) => ({
        id: item.provenance.sourceId ?? `remote:${i}`,
        sourceId: item.provenance.sourceType,
        title: item.provenance.title ?? item.provenance.sourceType,
        section: item.provenance.section,
        content: item.content,
        score: item.score ?? 0.5,
        version: item.provenance.version ?? "remote",
      })),
      degraded: false,
    };
  }
}
