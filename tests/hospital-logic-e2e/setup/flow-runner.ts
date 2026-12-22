/// <reference types="bun" />
/**
 * One table's status flows, drawn one after another: a table holds one flow at a time.
 *
 * For each flow: save it, confirm the application now follows it (`/lifecycles`
 * and `/workflows/transitions`), walk new records through it with the action
 * buttons — checking at every state that exactly the drawn moves are offered,
 * that an undrawn one is refused, that each press needs the record's version
 * and stamps `<state>_at` — lock it at the end state, exercise a move grant if
 * the flow has one, then delete the flow and confirm the model's line is back.
 */

import { expect } from "bun:test";
import type { FlowEdge, FlowScenario } from "../catalogue/status-flows";
import { diagramOf } from "../catalogue/status-flows";
import {
  actionsOf,
  admin,
  createFlow,
  createRecord,
  deleteWorkflow,
  explain,
  lifecycleOf,
  patch,
  press,
  readRecord,
  recordOutcome,
  remove,
  signedInAs,
  type Listing,
  type StoredRecord,
  type TransitionListing,
  type WorkflowDefinitionRow,
} from "./api";
import { entityOf, machineOf, statesOf } from "./columns";
import { codeOf } from "./rule-runner";
import { PREFIX, nameFor } from "./run";

const edgeKey = (e: { from: string; to: string }) => `${e.from}->${e.to}`;
const sorted = (keys: string[]) => [...keys].sort();

/** A flow an earlier, interrupted run left on the table would refuse this one: remove it. */
export async function clearStaleFlows(table: string): Promise<void> {
  const listed = await admin().get<Listing<WorkflowDefinitionRow>>(
    `/workflow-definitions?kind=state&entityName=${table}&limit=200`,
    {
      allowFailure: true,
    }
  );
  for (const definition of listed.data?.items ?? []) {
    if (String(definition.name).startsWith(PREFIX) && definition.entity_name === table) {
      await deleteWorkflow(String(definition.id));
    }
  }
}

/** The model's own flow is back: the same edges, every one moved by `advance`. */
export async function expectModelFlow(table: string): Promise<void> {
  const machine = machineOf(table);
  const lifecycle = await lifecycleOf(table);
  expect(lifecycle?.hasMachine).toBe(true);
  expect(sorted(lifecycle!.edges.map(edgeKey))).toEqual(sorted(machine.edges.map(edgeKey)));
  expect(new Set(lifecycle!.edges.map((e) => e.event))).toEqual(
    new Set(machine.edges.map((e) => e.trigger))
  );
}

/** A new record of the table, in the flow's first state. */
async function freshRecord(flow: FlowScenario): Promise<StoredRecord> {
  const field = machineOf(flow.table).statusField;
  for (let attempt = 0; attempt < 3; attempt++) {
    const record = await createRecord(flow.table);
    if (record[field] === flow.initial) return record;
  }
  throw new Error(`${flow.table}: three new records did not start in ${flow.initial}`);
}

async function expectOffered(flow: FlowScenario, id: string, at: string): Promise<void> {
  const drawn = flow.edges.filter((e) => e.from === at);
  const offered = (await actionsOf(flow.table, id)).filter((a) => (a.kind ?? "move") === "move");
  expect(sorted(offered.map((a) => `${a.event}:${a.to}`)), `actions from ${at}`).toEqual(
    sorted(drawn.map((e) => `${e.event}:${e.to}`))
  );
}

const hasColumn = (table: string, column: string) =>
  entityOf(table).fields.some((f) => f.name === column);

async function walk(flow: FlowScenario, by: "event" | "to", moves: FlowEdge[]): Promise<string> {
  const field = machineOf(flow.table).statusField;
  const record = await freshRecord(flow);
  // A first state called DRAFT keeps the draft phase; any other is active. Never final or error.
  expect(["active", "draft"]).toContain(record.doc_status ?? "");
  const states = statesOf(machineOf(flow.table));
  let version = Number(record.version);

  for (const move of moves) {
    await expectOffered(flow, record.id, move.from);

    // A move that is not drawn from here is refused, and changes nothing.
    const successors = new Set(flow.edges.filter((e) => e.from === move.from).map((e) => e.to));
    const undrawn = states.find((s) => s !== move.from && !successors.has(s));
    if (undrawn) {
      const refused = await press(flow.table, record.id, { to: undrawn });
      expect(refused.status, explain(refused)).toBe(409);
      expect(codeOf(refused)).toBe("INVALID_TRANSITION");
    }

    const pressed = await press(
      flow.table,
      record.id,
      by === "event" ? { event: move.event } : { to: move.to },
      {
        ifMatch: `"${version}"`,
      }
    );
    expect(pressed.status, explain(pressed)).toBe(200);
    expect(pressed.data[field]).toBe(move.to);
    expect(Number(pressed.data.version)).toBe(version + 1);
    version = Number(pressed.data.version);
    const stamp = `${move.to.toLowerCase()}_at`;
    if (hasColumn(flow.table, stamp)) expect(pressed.data[stamp]).toBeTruthy();
  }

  // The end state is Final: no buttons, no edits, no delete.
  const final = await readRecord(flow.table, record.id);
  expect(final[field]).toBe(flow.terminal);
  expect(final.doc_status).toBe("final");
  // The only button left on a Final record is the administrator's Reopen.
  const left = await actionsOf(flow.table, record.id);
  expect(left.filter((a) => (a.kind ?? "move") === "move")).toHaveLength(0);
  expect(left.map((a) => a.kind)).toEqual(["reopen"]);
  const edited = await patch(flow.table, record.id, { [field]: flow.initial });
  expect(edited.status, explain(edited)).toBeGreaterThanOrEqual(400);
  const deleted = await remove(flow.table, record.id);
  expect(deleted.status, explain(deleted)).toBe(409);
  expect(codeOf(deleted)).toBe("RECORD_FINAL");
  return record.id;
}

async function exerciseGrant(flow: FlowScenario, definitionId: string): Promise<string> {
  const grant = flow.grant!;
  const first = flow.walks[0]!.moves[0]!;
  const saved = await admin().put(
    `/workflow-definitions/${definitionId}/grants`,
    { grants: [{ from: first.from, to: first.to, roles: [grant.granted] }] },
    { allowFailure: true }
  );
  expect(saved.ok, explain(saved)).toBe(true);

  const record = await freshRecord(flow);
  const offered = (await actionsOf(flow.table, record.id)).find((a) => a.to === first.to);
  expect(offered?.restricted).toBe(true);
  expect(offered?.roles ?? []).toContain(grant.granted);

  const refused = await press(
    flow.table,
    record.id,
    { event: first.event },
    { client: await signedInAs(grant.denied) }
  );
  expect(refused.status, explain(refused)).toBe(403);
  expect(codeOf(refused)).toBe("TRANSITION_FORBIDDEN");
  expect((await readRecord(flow.table, record.id))[machineOf(flow.table).statusField]).toBe(
    flow.initial
  );

  const allowed = await press(
    flow.table,
    record.id,
    { event: first.event },
    { client: await signedInAs(grant.granted) }
  );
  expect(allowed.status, explain(allowed)).toBe(200);
  expect(allowed.data[machineOf(flow.table).statusField]).toBe(first.to);
  return (
    `${grant.granted} pressed ${first.event}; ` + `${grant.denied} refused 403 TRANSITION_FORBIDDEN`
  );
}

export async function runFlowScenario(flow: FlowScenario): Promise<void> {
  const created = await createFlow(flow.table, nameFor(flow.id), diagramOf(flow));
  expect(created.status, explain(created)).toBe(201);
  expect(created.data.kind).toBe("state");
  expect(created.data.bpmn_xml ?? null).toBeNull();
  const id = String(created.data.id);

  try {
    // The application follows the drawn flow, edge for edge and button for button.
    const lifecycle = await lifecycleOf(flow.table);
    expect(lifecycle?.afterDraft).toBe(flow.initial);
    expect(lifecycle?.terminal).toContain(flow.terminal);
    expect(sorted(lifecycle!.edges.map((e) => `${edgeKey(e)}:${e.event}`))).toEqual(
      sorted(flow.edges.map((e) => `${edgeKey(e)}:${e.event}`))
    );
    const transitions = await admin().get<TransitionListing>(
      `/workflows/transitions?table=${flow.table}`
    );
    const listed = transitions.data?.byTable?.[flow.table] ?? [];
    expect(sorted(listed.map(edgeKey))).toEqual(sorted(flow.edges.map(edgeKey)));

    const walked: string[] = [];
    for (const w of flow.walks) {
      await walk(flow, w.by, w.moves);
      const how = w.by === "event" ? "by event name" : "by target state";
      walked.push(`${w.moves.length} ${w.moves.length === 1 ? "move" : "moves"} ${how}`);
    }
    const granted = flow.grant ? `; ${await exerciseGrant(flow, id)}` : "";

    recordOutcome({
      category: "status-flow",
      scenario: flow.id,
      table: flow.table,
      kind: flow.variant,
      exercised: `walked ${walked.join(", then ")} to Final${granted}`,
    });
  } finally {
    const removed = await deleteWorkflow(id);
    expect(removed.ok, explain(removed)).toBe(true);
    expect(removed.data.revertedToModel).toBe(true);
  }
  await expectModelFlow(flow.table);
}
