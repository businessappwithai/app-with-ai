import type { AgentSession, KnowledgePages, ToolRegistry } from "@lap/agent-domain";

export const ENTITIES_TOOL = "appwithai.entities.list";

/** The knowledge source a generated agent keeps its pages in: one page per record type, and an index. */
export const GUIDE_SOURCE = "application_guide";

/**
 * ADR-0019 — the guide's pages this person may be answered from: the record types the application
 * says are on the phone for them. A page is titled with its record type's name, so the names are the
 * list; the index, which names every record type, is never on it.
 *
 * The answer is the tool's own, so it is cached, kept per person and available offline exactly as the
 * list of record types is. When it cannot be had, no page is used: help for a window that may be
 * switched off is not shown on a guess.
 */
export async function guidePages(
  tools: ToolRegistry, session: AgentSession, grants: readonly string[], offline: boolean,
): Promise<{ pages: KnowledgePages; disclosure?: string }> {
  const { result } = await tools.execute({ name: ENTITIES_TOOL, args: {} }, {
    session, tenantId: session.tenantId, agentId: session.agentId, grants: [...grants], offline,
  });
  if (!result.ok) {
    return {
      pages: { source: GUIDE_SOURCE, titles: [] },
      disclosure: "I couldn't check which help pages are in the phone app, so I used none.",
    };
  }
  const entities = (result.data as { entities?: unknown } | null)?.entities;
  const titles = (Array.isArray(entities) ? entities as unknown[] : []).flatMap((e) => {
    const name = (e as { name?: unknown } | null)?.name;
    return typeof name === "string" ? [name] : [];
  });
  return { pages: { source: GUIDE_SOURCE, titles } };
}
