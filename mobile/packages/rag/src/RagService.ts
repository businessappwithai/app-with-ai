import {
  AppError, RAG_CONFIDENCE_FLOOR,
  type ContextItem, type Embedder, type EvidenceItem, type KnowledgeQuery,
  type KnowledgeRepository, type RagProfile, type RagService, type RemoteAgentStore,
  type NetworkMonitor,
} from "@lap/agent-domain";
import { type Logger, nullLogger, truncateToTokens, withTimeout } from "@lap/shared-kernel";

export const DEFAULT_RAG_PROFILE: RagProfile = {
  code: "default",
  version: "1",
  retrieveK: 12,
  selectK: 4,
  minScore: RAG_CONFIDENCE_FLOOR,
  maxChunkTokens: 220,
  sources: [],
  strategy: "local_first",
};

export interface RagOptions {
  profile?: RagProfile;
  logger?: Logger;
  remote?: RemoteAgentStore | undefined;
  network?: NetworkMonitor | undefined;
  remoteTimeoutMs?: number;
}

/**
 * Part II §33–34, §71 — retrieve wide, rerank, select few, compress.
 *
 * `degraded` is part of the contract, not an afterthought: when the remote half of a hybrid
 * search is unreachable the caller still gets local results, and the runtime discloses that the
 * answer was assembled from cached knowledge (Part II §128, I-13).
 */
export class DefaultRagService implements RagService {
  private readonly profile: RagProfile;
  private readonly log: Logger;

  constructor(
    private readonly knowledge: KnowledgeRepository,
    private readonly embedder: Embedder,
    private readonly options: RagOptions = {},
  ) {
    this.profile = options.profile ?? DEFAULT_RAG_PROFILE;
    this.log = options.logger ?? nullLogger;
  }

  async search(query: KnowledgeQuery): Promise<{ items: EvidenceItem[]; degraded: boolean }> {
    const profile = this.profile;
    const [embedding] = await this.embedder.embed([query.text]);
    if (embedding === undefined) {
      throw AppError.of("internal", "embedder returned no vector for the query");
    }

    const local = await this.knowledge.search(
      {
        ...query,
        // Retrieve wide, select few (§71): how many the caller wants back is not how many are worth
        // reranking. Six candidates out of a thousand chunks left the right page out (ISSUE-005).
        limit: Math.max(query.limit ?? 0, profile.retrieveK),
        minScore: 0,
        // The profile selects which sources are readable; the query names the profile.
        sources: query.sources ?? (profile.sources.length > 0 ? profile.sources : undefined),
      },
      embedding,
    );

    let remote: EvidenceItem[] = [];
    let degraded = false;
    if (this.wantsRemote(profile)) {
      const result = await this.searchRemote(query);
      remote = result.items.filter((e) => onOffer(e, query.pages));
      degraded = result.degraded;
    }

    const merged = dedupe([...local, ...remote]);
    const reranked = rerank(merged, query.text);
    const selected = wholeSection(
      reranked.filter((e) => e.score >= (query.minScore ?? profile.minScore)), reranked,
    ).slice(0, profile.selectK);

    return {
      items: selected.map((e) => ({
        ...e,
        content: truncateToTokens(e.content, profile.maxChunkTokens),
      })),
      degraded,
    };
  }

  private wantsRemote(profile: RagProfile): boolean {
    if (profile.strategy === "local_only") return false;
    if (this.options.remote === undefined) return false;
    return this.options.network?.isOnline() ?? true;
  }

  private async searchRemote(
    query: KnowledgeQuery,
  ): Promise<{ items: EvidenceItem[]; degraded: boolean }> {
    const remote = this.options.remote;
    if (remote === undefined) return { items: [], degraded: true };
    try {
      const items = await withTimeout(
        () => remote.retrieveKnowledge(query),
        this.options.remoteTimeoutMs ?? 2500,
        "rag.remote",
      );
      return { items: items.map(toEvidenceItem), degraded: false };
    } catch (e) {
      // I-13: losing the server degrades retrieval, it does not fail the turn.
      this.log.warn("remote rag unavailable, using local index", {
        error: AppError.from(e, "unavailable").message,
      });
      return { items: [], degraded: true };
    }
  }
}

function toEvidenceItem(item: ContextItem): EvidenceItem {
  return {
    id: item.provenance.sourceId ?? `${item.provenance.sourceType}:${item.content.slice(0, 24)}`,
    sourceId: item.provenance.sourceType,
    title: item.provenance.title ?? item.provenance.sourceType,
    section: item.provenance.section,
    content: item.content,
    score: item.score ?? 0.5,
    version: item.provenance.version ?? "remote",
  };
}

/** ADR-0019: the server's index knows nothing of what is on this phone, so its half is held here. */
function onOffer(item: EvidenceItem, pages: KnowledgeQuery["pages"]): boolean {
  return pages === undefined || item.sourceId !== pages.source
    || pages.titles.some((t) => t.trim().toLowerCase() === item.title.trim().toLowerCase());
}

/** The same chunk can arrive from both halves of a hybrid search; keep the better-scored copy. */
export function dedupe(items: readonly EvidenceItem[]): EvidenceItem[] {
  const byKey = new Map<string, EvidenceItem>();
  for (const item of items) {
    const key = `${item.sourceId}|${item.section ?? ""}|${item.content.slice(0, 64)}`;
    const existing = byKey.get(key);
    if (existing === undefined || item.score > existing.score) byKey.set(key, item);
  }
  return [...byKey.values()];
}

/**
 * The best chunk's section, whole and in reading order, before anything else: a procedure or a list
 * cut across chunks answers only when its parts are read together ("discharge" is the fifth button
 * of seven). They take the best chunk's score — they are one passage. `candidates` is everything
 * retrieved, so a part that says too little on its own to pass the floor is still kept.
 */
export function wholeSection(
  selected: readonly EvidenceItem[], candidates: readonly EvidenceItem[],
): EvidenceItem[] {
  const best = selected[0];
  if (best?.section === undefined || best.position === undefined) return [...selected];
  const same = (e: EvidenceItem): boolean =>
    e.sourceId === best.sourceId && e.title === best.title && e.section === best.section;
  return [
    ...candidates.filter(same).sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
      .map((e) => ({ ...e, score: best.score })),
    ...selected.filter((e) => !same(e)),
  ];
}

const TITLE_NAMED = 0.1;

/** "admissions" → "admission": enough that a plural in the question names its page. */
function stem(term: string): string {
  if (term.length > 4 && term.endsWith("ies")) return `${term.slice(0, -3)}y`;
  return term.length > 3 && term.endsWith("s") && !term.endsWith("ss") ? term.slice(0, -1) : term;
}

/**
 * Part II §71's rerank stage. A cross-encoder is out of budget on a 2 GB device, so this blends
 * the vector score with lexical coverage of the query terms — cheap, and it reliably demotes
 * chunks that are topically near but do not actually mention what was asked. A page whose whole
 * title the question names ("discharge an admission" → Admission) outranks one that shares a word
 * with it (Discharge Summary): the title says what the page is about.
 */
export function rerank(items: readonly EvidenceItem[], queryText: string): EvidenceItem[] {
  const terms = queryText
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2)
    .map(stem);
  const asked = new Set(terms);

  return [...items]
    .map((item) => {
      const haystack = `${item.title} ${item.section ?? ""} ${item.content}`.toLowerCase();
      const hits = terms.filter((t) => haystack.includes(t)).length;
      const coverage = terms.length === 0 ? 0 : hits / terms.length;
      const title = item.title.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t !== "").map(stem);
      const named = title.length > 0 && title.every((t) => asked.has(t)) ? TITLE_NAMED : 0;
      return { ...item, score: Math.min(1, 0.7 * item.score + 0.3 * coverage + named) };
    })
    .sort((a, b) => b.score - a.score);
}
