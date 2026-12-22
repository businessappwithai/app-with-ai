import type { AgentDefinition, RemoteAgentStore } from "@lap/agent-domain";
import type { EditScope } from "./editRecord.js";

const RECORD_SUGGESTIONS = 2;

/**
 * The starter questions this person can get an answer to. A generated package ranks the record
 * types worth asking about; which of them this person may read is the application's answer at
 * sign-in, so nobody is offered a question their roles are refused. With no answer (offline, or an
 * agent with no application) only the questions that name no record type are offered.
 */
export async function suggestionsFor(
  definition: AgentDefinition, remote: RemoteAgentStore, scope: EditScope,
): Promise<readonly string[]> {
  const general = definition.suggestions ?? [];
  const ranked = definition.suggestedRecords ?? [];
  if (ranked.length === 0) return general;
  const result = await remote.fetchBusinessData({
    ...scope, service: "appwithai", operation: "list_entities", arguments: {},
  });
  if (!result.ok) return general;
  const listed = result.value.data["entities"];
  const key = (name: string): string => name.toLowerCase().replace(/[\s_-]+/g, "");
  const readable = new Set((Array.isArray(listed) ? listed : []).flatMap((e) => {
    const name = (e as { name?: unknown } | null)?.name;
    return typeof name === "string" ? [key(name)] : [];
  }));
  const seen = ranked.filter((r) => readable.has(key(r.name)));
  const waiting = seen.find((r) => r.moves);
  return [
    ...(waiting === undefined ? [] : [`Which ${waiting.plural} are waiting for me?`]),
    ...seen.slice(0, RECORD_SUGGESTIONS).map((r) => `Show me ${r.plural}`),
    ...general,
  ];
}
