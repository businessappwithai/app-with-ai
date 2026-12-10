/**
 * The status flows the suite draws in the running hospital application — at least 100.
 *
 * A status flow is a `kind: state` definition: a `stateDiagram-v2` the
 * application follows in place of the model's lifecycle for that record type.
 * Every model machine in the hospital is a straight line moved by one event,
 * `advance`; each flow here redraws one into a different shape, with named
 * buttons, over **the same states** — so no record already sitting in one of
 * them is stranded (the application refuses a flow that drops a state in use)
 * and deleting the flow always restores the model's line.
 *
 * Three variants per table, drawn one after another because a table holds one
 * flow at a time:
 *
 * Each line: variant: shape; walked.
 *
 * - branch: the line, plus a close-early edge from the first state to the last; one record closes
 *   early, one walks the line, by event
 * - fast-track: the line, plus skips over every other state; by target state, taking every skip
 * - rework: the line, plus a loop back from the second-to-last state; to the loop, back, and on to
 *   the end
 *
 * Ten branch flows also carry a move grant: one role may press the first move,
 * another role that can read the record may not.
 */

import { generated } from "../setup/app";
import { FLOW_TABLES, entityOf, machineOf, statesOf } from "../setup/columns";

export type FlowVariant = "branch" | "fast-track" | "rework";

export interface FlowEdge {
  from: string;
  to: string;
  event: string;
}

export interface FlowWalk {
  /** How the walk names each move: by its button's event, or by the state it enters. */
  by: "event" | "to";
  moves: FlowEdge[];
}

export interface FlowScenario {
  id: string;
  title: string;
  table: string;
  variant: FlowVariant;
  initial: string;
  terminal: string;
  edges: FlowEdge[];
  walks: FlowWalk[];
  /** A grant on the first move of the first walk, and a role that may read but not press it. */
  grant?: { granted: string; denied: string };
}

const event = (prefix: string, state: string) => `${prefix}_${state.toLowerCase()}`;

/** The edges of the model's line, renamed after the state each enters. */
function line(states: string[]): FlowEdge[] {
  return states.slice(1).map((to, i) => ({ from: states[i]!, to, event: event("to", to) }));
}

/** Follow `next` from the initial state to the terminal, choosing with `pick`. */
function walk(
  edges: FlowEdge[],
  from: string,
  to: string,
  pick: (out: FlowEdge[]) => FlowEdge
): FlowEdge[] {
  const moves: FlowEdge[] = [];
  let at = from;
  while (at !== to && moves.length < 64) {
    const out = edges.filter((e) => e.from === at);
    if (out.length === 0) throw new Error(`No move out of ${at}`);
    const move = pick(out);
    moves.push(move);
    at = move.to;
  }
  return moves;
}

function shape(variant: FlowVariant, states: string[]): Pick<FlowScenario, "edges" | "walks"> {
  const first = states[0]!;
  const last = states[states.length - 1]!;
  const chain = line(states);
  const along = (out: FlowEdge[]) => out.find((e) => e.event.startsWith("to_")) ?? out[0]!;

  if (variant === "branch") {
    const early: FlowEdge = { from: first, to: last, event: "close_early" };
    const edges = [...chain, early];
    return {
      edges,
      walks: [
        { by: "event", moves: [early] },
        { by: "event", moves: walk(edges, first, last, along) },
      ],
    };
  }

  if (variant === "fast-track") {
    const skips: FlowEdge[] = [];
    for (let i = 0; i + 2 < states.length; i += 2) {
      skips.push({ from: states[i]!, to: states[i + 2]!, event: event("skip_to", states[i + 2]!) });
    }
    const edges = [...chain, ...skips];
    const fastest = (out: FlowEdge[]) =>
      out.find((e) => e.event.startsWith("skip_to")) ?? along(out);
    return { edges, walks: [{ by: "to", moves: walk(edges, first, last, fastest) }] };
  }

  // rework: back from the second-to-last state to the second (or the first, on a three-state line).
  const from = states[states.length - 2]!;
  const back = states.length > 3 ? states[1]! : first;
  const rework: FlowEdge = { from, to: back, event: "rework" };
  const edges = [...chain, rework];
  const toLoop = walk(chain, first, from, along);
  const onward = walk(chain, back, last, along);
  return { edges, walks: [{ by: "event", moves: [...toLoop, rework, ...onward] }] };
}

/** The diagram the editor writes for a flow. */
export function diagramOf(flow: Pick<FlowScenario, "initial" | "terminal" | "edges">): string {
  return [
    "stateDiagram-v2",
    `  [*] --> ${flow.initial}`,
    ...flow.edges.map((e) => `  ${e.from} --> ${e.to} : ${e.event}`),
    `  ${flow.terminal} --> [*]`,
  ].join("\n");
}

const VARIANTS: FlowVariant[] = ["branch", "fast-track", "rework"];
const GRANTED_FLOWS = 10;

/** Two seeded roles that may both read a table: one to grant a move to, one to refuse. */
function rolesReading(table: string): { granted: string; denied: string } | undefined {
  const named = generated.rolesFor(entityOf(table).route, "read");
  const seeded = generated.roleAccounts.filter((a) => !a.isAdmin && a.declaredAs !== "admin");
  const readers = seeded
    .map((a) => a.declaredAs)
    .filter((role) => role !== "auditor" && (!named || named.includes(role)));
  const [granted, denied] = readers;
  return granted && denied ? { granted, denied } : undefined;
}

let serial = 0;
let granted = 0;

export const FLOW_SCENARIOS: FlowScenario[] = FLOW_TABLES.flatMap((table) => {
  const states = statesOf(machineOf(table));
  const name = entityOf(table).displayName;
  return VARIANTS.map((variant) => {
    const drawn = shape(variant, states);
    const grant = variant === "branch" && granted < GRANTED_FLOWS ? rolesReading(table) : undefined;
    if (grant) granted++;
    return {
      id: `f${String(++serial).padStart(3, "0")}`,
      title: `${name}: ${variant} flow over ${states.length} states`,
      table,
      variant,
      initial: states[0]!,
      terminal: states[states.length - 1]!,
      ...drawn,
      ...(grant ? { grant } : {}),
    };
  });
});

/** The flows of one shard: whole tables, so a table's flows stay in one test. */
export const flowShard = (index: number, of: number): FlowScenario[] => {
  const tables = FLOW_TABLES.filter((_, i) => i % of === index);
  return FLOW_SCENARIOS.filter((f) => tables.includes(f.table));
};
