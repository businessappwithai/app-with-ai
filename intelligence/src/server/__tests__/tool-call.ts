/**
 * Running one of the assistant's tools from a test, the way the agent runtime
 * does: by name, with the model's arguments and an empty run context.
 */
import type { buildTools } from "../tools";

type Tools = ReturnType<typeof buildTools>;

/** What a tool answers, as far as the tests read it. */
export interface ToolAnswer {
  available?: boolean;
  reason?: string;
  note?: string;
  awaitingConfirmation?: boolean;
  proposal?: { id: string; summary: string };
  data?: Record<string, unknown>;
}

/** The arguments arrive from the model unchecked; the tool's own schema is what judges them. */
type Execute = (args: unknown, context: Record<string, never>) => Promise<unknown>;

export async function callTool(tools: Tools, name: string, args: unknown): Promise<ToolAnswer> {
  const tool = tools.find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`The assistant has no tool called ${name}`);
  const execute = tool.execute as Execute;
  return (await execute(args, {})) as ToolAnswer;
}

/** The proposal a `propose_*` tool answered with; fails the test when there is none. */
export function proposalOf(answer: ToolAnswer): { id: string; summary: string } {
  if (!answer.proposal) throw new Error(`No proposal in ${JSON.stringify(answer)}`);
  return answer.proposal;
}
