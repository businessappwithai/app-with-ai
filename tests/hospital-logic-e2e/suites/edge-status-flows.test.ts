/**
 * Edge cases of status flows and action buttons.
 *
 * Flows that must be refused (no status column, no start, a second flow, a flow
 * that strands records), a flow edited and switched off, and the press itself
 * pushed at its limits: no version, a malformed one, a stale one, two presses of
 * one version at once, a move that is not drawn, a record that does not exist,
 * a form writing the status directly, and reopening a Final record.
 *
 * These deliberately break flows, so they run one at a time, on the two machine
 * tables reserved for them (`EDGE_FLOW_TABLES`) — never on a table another file uses.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  admin,
  cleanup,
  createFlow,
  createRecord,
  deleteWorkflow,
  explain,
  lifecycleOf,
  patch,
  press,
  readRecord,
  ready,
  remove,
  updateWorkflow,
} from "../setup/api";
import {
  DOC_STATUS_FLOW_TABLE,
  EDGE_FLOW_TABLES,
  entityOf,
  machineOf,
  statesOf,
} from "../setup/columns";
import { codeOf } from "../setup/rule-runner";
import { nameFor } from "../setup/run";
import { clearStaleFlows, expectModelFlow } from "../setup/flow-runner";

const [flowTable, pressTable] = EDGE_FLOW_TABLES as [string, string];
const states = statesOf(machineOf(flowTable));
const lineOf = (list: string[], event = "go") =>
  [
    "stateDiagram-v2",
    `  [*] --> ${list[0]}`,
    ...list.slice(1).map((to, i) => `  ${list[i]} --> ${to} : ${event}_${i}`),
    `  ${list[list.length - 1]} --> [*]`,
  ].join("\n");

/**
 * One test at a time. `describe.serial` alone is not enough: under the runner's
 * `--concurrent` flag Bun 1.4.5 still started two of these together, and one test's
 * flow was read as the other's. Each test waits for the one before it to finish.
 */
let previous: Promise<unknown> = Promise.resolve();
const inTurn = (name: string, body: () => Promise<void>) =>
  test(name, () => {
    const mine = previous.then(body);
    previous = mine.catch(() => undefined);
    return mine;
  });

describe.serial(`status flows and buttons: edge cases [${flowTable}, ${pressTable}]`, () => {
  beforeAll(async () => {
    await ready();
    await clearStaleFlows(DOC_STATUS_FLOW_TABLE);
    for (const table of EDGE_FLOW_TABLES) {
      await clearStaleFlows(table);
      await expectModelFlow(table);
    }
  });
  afterAll(async () => {
    await cleanup();
    for (const table of EDGE_FLOW_TABLES) await expectModelFlow(table);
  });

  inTurn("a flow for a table the application does not have is refused", async () => {
    // A table with no status column is not refused: its flow runs on doc_status, by design
    // (and drawing one rewrites every draft and final row of it, so it is not tried here).
    const response = await createFlow(
      `bus_hl_no_such_table_${Date.now()}`,
      nameFor("ef-notable"),
      lineOf(["A", "B"])
    );
    expect(response.status, explain(response)).toBe(400);
  });

  inTurn("a diagram with no start, or that is not a state diagram, is refused", async () => {
    const noStart = [
      "stateDiagram-v2",
      ...states.slice(1).map((to, i) => `  ${states[i]} --> ${to} : go_${i}`),
    ].join("\n");
    expect((await createFlow(flowTable, nameFor("ef-nostart"), noStart)).status).toBe(400);
    expect(
      (await createFlow(flowTable, nameFor("ef-flowchart"), "flowchart TD\n  A --> B")).status
    ).toBe(400);
    await expectModelFlow(flowTable);
  });

  inTurn("a table holds one flow: a second is refused until the first is deleted", async () => {
    const first = await createFlow(flowTable, nameFor("ef-one"), lineOf(states, "one"));
    expect(first.status, explain(first)).toBe(201);
    const id = String(first.data.id);
    let removed = false;
    try {
      const second = await createFlow(flowTable, nameFor("ef-two"), lineOf(states, "two"));
      expect(second.status, explain(second)).toBe(400);
      const drawn = (await lifecycleOf(flowTable))!.edges;
      expect(drawn.map((e) => e.event).filter((e) => !e.startsWith("one_"))).toEqual([]);
      const deleted = await deleteWorkflow(id);
      removed = true;
      expect(deleted.data.revertedToModel).toBe(true);
      expect((await deleteWorkflow(id)).status).toBe(404);
    } finally {
      if (!removed) await deleteWorkflow(id);
    }
    await expectModelFlow(flowTable);
  });

  inTurn("a flow that drops a state records are sitting in is refused 409", async () => {
    // Put a record in the last state, so a flow without it would strand that record.
    const record = await createRecord(flowTable);
    const machine = machineOf(flowTable);
    for (const move of machine.edges.filter(
      (e) => states.indexOf(e.from) >= states.indexOf(String(record[machine.statusField]))
    )) {
      const pressed = await press(flowTable, record.id, { to: move.to });
      if (!pressed.ok) break;
    }
    const last = states[states.length - 1]!;
    expect((await readRecord(flowTable, record.id))[machine.statusField]).toBe(last);
    const stranding = await createFlow(
      flowTable,
      nameFor("ef-strand"),
      lineOf(states.slice(0, -1))
    );
    expect(stranding.status, explain(stranding)).toBe(409);
    expect(codeOf(stranding)).toBe("LIFECYCLE_STATES_IN_USE");
    await expectModelFlow(flowTable);
  });

  inTurn("a flow on a table with no status machine: on, off, on again, removed", async () => {
    // The table runs on doc_status (draft / final / error). A drawn flow moves its
    // records into the flow; switching the flow off, or deleting it, has to put
    // them back where an accepted save on such a table leaves them: Final.
    const table = DOC_STATUS_FLOW_TABLE;
    const diagram = lineOf(["OPEN", "DONE"], "ds");
    const created = await createFlow(table, nameFor("ef-docstatus"), diagram);
    expect(created.status, explain(created)).toBe(201);
    const id = String(created.data.id);
    let removed = false;
    try {
      const record = await createRecord(table);
      expect((await readRecord(table, record.id)).doc_status).toBe("OPEN");
      expect((await lifecycleOf(table))?.edges.map((e) => e.event)).toEqual(["ds_0"]);

      const off = await updateWorkflow(id, { isActive: false });
      expect(off.ok, explain(off)).toBe(true);
      expect(await lifecycleOf(table)).toBeUndefined();
      expect((await readRecord(table, record.id)).doc_status).toBe("final");

      const on = await updateWorkflow(id, { isActive: true });
      expect(on.ok, explain(on)).toBe(true);
      expect((await readRecord(table, record.id)).doc_status).toBe("OPEN");
      const pressed = await press(table, record.id, { to: "DONE" });
      expect(pressed.status, explain(pressed)).toBe(200);

      const deleted = await deleteWorkflow(id);
      removed = deleted.ok;
      expect(deleted.ok, explain(deleted)).toBe(true);
      expect(deleted.data.revertedToModel).toBe(false);
      expect(await lifecycleOf(table)).toBeUndefined();
      expect((await readRecord(table, record.id)).doc_status).toBe("final");
      const edited = await patch(table, record.id, {});
      expect(edited.ok, explain(edited)).toBe(true);
    } finally {
      if (!removed) await deleteWorkflow(id);
    }
  });

  inTurn(
    "a flow can be redrawn in place, switched off back to the model, and on again",
    async () => {
      const created = await createFlow(flowTable, nameFor("ef-edit"), lineOf(states, "draft"));
      expect(created.status, explain(created)).toBe(201);
      const id = String(created.data.id);
      let removed = false;
      try {
        const redrawn = await updateWorkflow(id, { mermaid: lineOf(states, "edited") });
        expect(redrawn.ok, explain(redrawn)).toBe(true);
        const edited = (await lifecycleOf(flowTable))!.edges;
        expect(edited.every((e) => e.event.startsWith("edited_"))).toBe(true);
        expect((await updateWorkflow(id, { isActive: false })).ok).toBe(true);
        await expectModelFlow(flowTable);
        expect((await updateWorkflow(id, { isActive: true })).ok).toBe(true);
        const again = (await lifecycleOf(flowTable))!.edges;
        expect(again.every((e) => e.event.startsWith("edited_"))).toBe(true);
        removed = (await deleteWorkflow(id)).ok;
        expect(removed).toBe(true);
      } finally {
        if (!removed) await deleteWorkflow(id);
      }
      await expectModelFlow(flowTable);
    }
  );

  inTurn(
    "a press needs the record's version: none is 428, a malformed one 400, a stale one 409",
    async () => {
      const machine = machineOf(pressTable);
      const record = await createRecord(pressTable);
      const to = machine.edges.find((e) => e.from === record[machine.statusField])!.to;
      const none = await press(pressTable, record.id, { to }, { ifMatch: null });
      expect(none.status, explain(none)).toBe(428);
      const malformed = await press(pressTable, record.id, { to }, { ifMatch: "not-a-version" });
      expect(malformed.status, explain(malformed)).toBe(400);
      expect((await patch(pressTable, record.id, {})).ok).toBe(true); // version moves on
      const stale = await press(pressTable, record.id, { to }, { ifMatch: `"${record.version}"` });
      expect(stale.status, explain(stale)).toBe(409);
      expect(codeOf(stale)).toBe("VERSION_CONFLICT");
      expect((await readRecord(pressTable, record.id))[machine.statusField]).toBe(
        record[machine.statusField]
      );
    }
  );

  inTurn("two presses of one version at once: exactly one moves the record", async () => {
    const machine = machineOf(pressTable);
    const record = await createRecord(pressTable);
    const to = machine.edges.find((e) => e.from === record[machine.statusField])!.to;
    const version = `"${(await readRecord(pressTable, record.id)).version}"`;
    const both = await Promise.all([
      press(pressTable, record.id, { to }, { ifMatch: version }),
      press(pressTable, record.id, { to }, { ifMatch: version }),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    const after = await readRecord(pressTable, record.id);
    expect(after[machine.statusField]).toBe(to);
    expect(Number(after.version)).toBe(Number(record.version) + 1);
  });

  inTurn("a press must name a move, a drawn one, of a record that exists", async () => {
    const machine = machineOf(pressTable);
    const record = await createRecord(pressTable);
    const empty = await press(pressTable, record.id, {});
    expect(empty.status, explain(empty)).toBe(400);
    const teleport = await press(pressTable, record.id, { event: "teleport" });
    expect(teleport.status, explain(teleport)).toBe(409);
    expect(codeOf(teleport)).toBe("INVALID_TRANSITION");
    const missing = await press(
      pressTable,
      "00000000-0000-4000-8000-000000000000",
      { event: machine.edges[0]!.trigger },
      { ifMatch: '"1"' }
    );
    expect(missing.status, explain(missing)).toBe(404);
  });

  inTurn("a form may not write the status itself", async () => {
    const machine = machineOf(pressTable);
    const record = await createRecord(pressTable);
    const to = machine.edges.find((e) => e.from === record[machine.statusField])!.to;
    const written = await patch(pressTable, record.id, { [machine.statusField]: to });
    expect(written.status, explain(written)).toBe(403);
    expect(codeOf(written)).toBe("STATE_FIELD_SYSTEM_MANAGED");
    expect((await readRecord(pressTable, record.id))[machine.statusField]).toBe(
      record[machine.statusField]
    );
  });

  inTurn("a Final record is locked until the administrator reopens it", async () => {
    const machine = machineOf(pressTable);
    const record = await createRecord(pressTable);
    let at = String(record[machine.statusField]);
    while (!machine.terminal.includes(at)) {
      const move = machine.edges.find((e) => e.from === at);
      if (!move) break;
      const pressed = await press(pressTable, record.id, { to: move.to });
      expect(pressed.status, explain(pressed)).toBe(200);
      at = move.to;
    }
    const final = await readRecord(pressTable, record.id);
    expect(final.doc_status).toBe("final");
    const edited = await patch(pressTable, record.id, {
      [Object.keys(final).find((k) => k.endsWith("_reason")) ?? "id"]: "late",
    });
    expect(edited.status, explain(edited)).toBe(409);
    expect(codeOf(edited)).toBe("RECORD_FINAL");
    expect((await remove(pressTable, record.id)).status).toBe(409);
    const reopened = await press(pressTable, record.id, { event: "reopen" });
    expect(reopened.status, explain(reopened)).toBe(200);
    expect(reopened.data.doc_status).not.toBe("final");
    const display = entityOf(pressTable).fields.find(
      (f) => f.type === "text" || f.type === "string"
    );
    if (display) expect((await patch(pressTable, record.id, {})).ok).toBe(true);
  });

  inTurn(
    "the transitions the application lists match the model once every edge case is done",
    async () => {
      const listed = await admin().get(`/workflows/transitions?table=${pressTable}`);
      const edges = (listed.data?.byTable?.[pressTable] ?? []) as Array<{
        from: string;
        to: string;
      }>;
      expect(edges.map((e) => `${e.from}->${e.to}`).sort()).toEqual(
        machineOf(pressTable)
          .edges.map((e) => `${e.from}->${e.to}`)
          .sort()
      );
    }
  );
});
