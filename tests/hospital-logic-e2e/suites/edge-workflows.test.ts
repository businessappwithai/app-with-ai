/**
 * Edge cases of workflows: bindings the API must refuse, who may save one, and
 * what a workflow does when it is empty, switched off, deleted, guarded twice,
 * asked to divide by zero, to read a value nothing published, or to move a
 * record's status along an edge that is not drawn.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  admin,
  cleanup,
  createRecord,
  createWorkflow,
  deleteWorkflow,
  explain,
  mustCreateWorkflow,
  patch,
  readRecord,
  ready,
  runsNamed,
  signedInAs,
  updateWorkflow,
  type Listing,
  type WorkflowDefinitionRow,
} from "../setup/api";
import { CRUD_HOSTS, PRESS_TABLES, columnsOf, machineOf, statesOf } from "../setup/columns";
import { markerFor, nameFor } from "../setup/run";
import { flowchart, guardOn } from "../setup/workflow-runner";

const plain = CRUD_HOSTS.find((t) => !PRESS_TABLES.includes(t))!;
const machineTable = PRESS_TABLES[PRESS_TABLES.length - 1]!;
const { marker: column, effect } = columnsOf(plain);
const setEffect = (value: string) => `type: UpdateEntity field: ${effect} value: ${value}`;
const oneStep = (value: string) => [{ id: "s1", label: "Write", props: setEffect(value) }];

describe(`workflows: edge cases [${plain}, ${machineTable}]`, () => {
  beforeAll(ready);
  afterAll(cleanup);

  test.concurrent("bindings the application cannot honour are refused", async () => {
    const machine = machineOf(machineTable);
    // Guarded on a marker nothing carries, so a binding wrongly accepted still touches nothing.
    const mermaid = flowchart(oneStep("x"), guardOn(column, markerFor("ew-bind")));
    const cases: Array<[string, string, string]> = [
      ["unknown operation", plain, "SOMETIMES"],
      ["lower-case status", machineTable, `ENTER:${statesOf(machine)[1]!.toLowerCase()}`],
      ["a status nothing enters", machineTable, "ENTER:NO_SUCH_STATE"],
      ["a button nothing draws", machineTable, "TRANSITION:TELEPORT"],
      ["a status on a table with no status flow", plain, "ENTER:ACTIVE"],
    ];
    for (const [label, table, operation] of cases) {
      const response = await createWorkflow({
        name: nameFor(`ew-bind-${label.length}`),
        table,
        operation,
        mermaid,
      });
      expect(response.status, `${label}: ${explain(response)}`).toBe(400);
    }
    const notAFlowchart = await createWorkflow({
      name: nameFor("ew-seq"),
      table: plain,
      operation: "UPDATE",
      mermaid: "sequenceDiagram\n  A->>B: hi",
    });
    expect(notAFlowchart.status, explain(notAFlowchart)).toBe(400);
  });

  test.concurrent(
    "only an administrator may create, change or delete a workflow; anyone signed in may read",
    async () => {
      const nurse = await signedInAs("nurse");
      const byNurse = await createWorkflow({
        name: nameFor("ew-nurse"),
        table: plain,
        operation: "UPDATE",
        mermaid: flowchart(oneStep("x"), guardOn(column, markerFor("ew-nurse"))),
        client: nurse,
      });
      expect(byNurse.status, explain(byNurse)).toBe(403);
      const id = await mustCreateWorkflow({
        name: nameFor("ew-nurse2"),
        table: plain,
        operation: "UPDATE",
        mermaid: flowchart(oneStep("x"), guardOn(column, markerFor("ew-nurse2"))),
      });
      expect(
        (
          await nurse.put(
            `/workflow-definitions/${id}`,
            { isActive: false },
            { allowFailure: true }
          )
        ).status
      ).toBe(403);
      expect(
        (await nurse.delete(`/workflow-definitions/${id}`, { allowFailure: true })).status
      ).toBe(403);
      expect((await nurse.get(`/workflow-definitions/${id}`, { allowFailure: true })).status).toBe(
        200
      );
    }
  );

  test.concurrent("a workflow the model declares cannot be deleted or rebound", async () => {
    const listed = await admin().get<Listing<WorkflowDefinitionRow>>(
      "/workflow-definitions?entityName=bus_invoice&limit=200"
    );
    const declared = (listed.data?.items ?? []).find((d) => d.name === "InvoiceCalculation");
    expect(declared, "the hospital model declares InvoiceCalculation").toBeTruthy();
    expect((await deleteWorkflow(declared!.id)).status).toBe(400);
    expect((await updateWorkflow(declared!.id, { operation: "DELETE" })).status).toBe(400);
    expect(
      (await admin().get<WorkflowDefinitionRow>(`/workflow-definitions/${declared!.id}`)).data
        .operation
    ).toBe(declared!.operation);
  });

  test.concurrent(
    "a flowchart with no steps saves, compiles to nothing and never runs",
    async () => {
      const marker = markerFor("ew-empty");
      const name = nameFor("ew-empty");
      const saved = await createWorkflow({
        name,
        table: plain,
        operation: "UPDATE",
        mermaid: `flowchart TD\n${guardOn(column, marker)}\n  A([Start]) --> Z([Done])`,
      });
      expect(saved.status, explain(saved)).toBe(201);
      expect(saved.data.bpmn_xml ?? null).toBeNull();
      const record = await createRecord(plain);
      expect((await patch(plain, record.id, { [column]: marker })).ok).toBe(true);
      expect(await runsNamed(plain, record.id, name, 500)).toHaveLength(0);
    }
  );

  test.concurrent("a step of a type the executor does not know is dropped, not run", async () => {
    const marker = markerFor("ew-unknown");
    const saved = await createWorkflow({
      name: nameFor("ew-unknown"),
      table: plain,
      operation: "UPDATE",
      mermaid: flowchart(
        [{ id: "s1", label: "Teleport", props: "type: Teleport to: mars" }],
        guardOn(column, marker)
      ),
    });
    expect(saved.status, explain(saved)).toBe(201);
    expect(saved.data.bpmn_xml ?? null).toBeNull();
  });

  test.concurrent(
    "saved switched off it never runs; switched on it runs on the next write",
    async () => {
      const marker = markerFor("ew-off");
      const name = nameFor("ew-off");
      const id = await mustCreateWorkflow({
        name,
        table: plain,
        operation: "UPDATE",
        isActive: false,
        mermaid: flowchart(oneStep("now-on"), guardOn(column, marker)),
      });
      const record = await createRecord(plain, { [column]: marker });
      expect((await patch(plain, record.id, { [effect]: "first" })).ok).toBe(true);
      expect(await runsNamed(plain, record.id, name, 500)).toHaveLength(0);
      expect((await readRecord(plain, record.id))[effect]).toBe("first");
      expect((await updateWorkflow(id, { isActive: true })).ok).toBe(true);
      expect((await patch(plain, record.id, { [effect]: "second" })).ok).toBe(true);
      expect((await readRecord(plain, record.id))[effect]).toBe("now-on");
    }
  );

  test.concurrent("a deleted workflow stops running and keeps its history", async () => {
    const marker = markerFor("ew-del");
    const name = nameFor("ew-del");
    const id = await mustCreateWorkflow({
      name,
      table: plain,
      operation: "UPDATE",
      mermaid: flowchart(oneStep("ran"), guardOn(column, marker)),
    });
    const record = await createRecord(plain, { [column]: marker });
    expect((await patch(plain, record.id, { [effect]: "a" })).ok).toBe(true);
    expect(await runsNamed(plain, record.id, name)).toHaveLength(1);
    expect((await deleteWorkflow(id)).ok).toBe(true);
    expect((await deleteWorkflow(id)).status).toBe(404);
    expect((await patch(plain, record.id, { [effect]: "b" })).ok).toBe(true);
    expect((await readRecord(plain, record.id))[effect]).toBe("b");
    expect(await runsNamed(plain, record.id, name, 500)).toHaveLength(1);
  });

  test.concurrent(
    "every guard must hold, and each operator reads the record as written",
    async () => {
      const marker = markerFor("ew-guards");
      const name = nameFor("ew-guards");
      const prefix = marker.slice(0, -2);
      const guards = [
        `%%guard ${column} startsWith ${JSON.stringify(prefix)}`,
        `%%guard ${column} contains "-guards"`,
        `%%guard ${effect} isNotEmpty`,
        `%%guard ${effect} neq "skip"`,
      ].join("\n");
      await mustCreateWorkflow({
        name,
        table: plain,
        operation: "UPDATE",
        mermaid: flowchart(oneStep("guarded"), guards),
      });
      const record = await createRecord(plain, { [column]: marker });
      // One guard fails at a time: no run.
      expect((await patch(plain, record.id, { [effect]: "skip" })).ok).toBe(true);
      expect((await patch(plain, record.id, { [column]: `x${marker}`, [effect]: "go" })).ok).toBe(
        true
      );
      expect(await runsNamed(plain, record.id, name, 500)).toHaveLength(0);
      // All hold: it runs.
      expect((await patch(plain, record.id, { [column]: marker, [effect]: "go" })).ok).toBe(true);
      expect((await readRecord(plain, record.id))[effect]).toBe("guarded");
      expect(await runsNamed(plain, record.id, name)).toHaveLength(1);
    }
  );

  test.concurrent(
    "dividing by zero, or reading a value nothing published, is skipped — not written",
    async () => {
      const marker = markerFor("ew-skip");
      const name = nameFor("ew-skip");
      await mustCreateWorkflow({
        name,
        table: plain,
        operation: "UPDATE",
        mermaid: flowchart(
          [
            { id: "s1", label: "Zero", props: "type: Formula operation: set left: 0 as: zero" },
            {
              id: "s2",
              label: "Divide",
              props: "type: Formula operation: divide left: {{zero}} right: 0 as: q",
            },
            { id: "s3", label: "Write", props: `type: UpdateEntity field: ${effect} value: {{q}}` },
          ],
          guardOn(column, marker)
        ),
      });
      const record = await createRecord(plain, { [effect]: "untouched" });
      expect((await patch(plain, record.id, { [column]: marker })).ok).toBe(true);
      const [run] = await runsNamed(plain, record.id, name);
      expect(run?.status).toBe("success");
      const steps = JSON.stringify(run?.mutations_applied ?? null);
      expect(steps).toContain("division by zero");
      expect((await readRecord(plain, record.id))[effect]).toBe("untouched");
    }
  );

  test.concurrent(
    "an UpdateEntity of the status along an undrawn edge leaves the status alone",
    async () => {
      const machine = machineOf(machineTable);
      const { marker: col } = columnsOf(machineTable);
      const marker = markerFor("ew-jump");
      const name = nameFor("ew-jump");
      const record = await createRecord(machineTable, { [col]: marker });
      const at = String(record[machine.statusField]);
      const reachable = new Set(
        machine.edges.filter((e) => e.to !== at && e.from === at).map((e) => e.to)
      );
      const target = machine.terminal.find(
        (t) =>
          t !== at && !reachable.has(t) && !machine.edges.some((e) => e.to === t && e.from === at)
      );
      if (!target) return; // the first move already ends the machine: nothing undrawn to try
      // No edge reaches the target from where the record is, so the step must skip.
      await mustCreateWorkflow({
        name,
        table: machineTable,
        operation: "UPDATE",
        mermaid: flowchart(
          [
            {
              id: "s1",
              label: "Jump",
              props: `type: UpdateEntity field: ${machine.statusField} value: ${target}`,
            },
          ],
          guardOn(col, marker)
        ),
      });
      const { effect: eff } = columnsOf(machineTable);
      expect((await patch(machineTable, record.id, { [eff]: "nudge" })).ok).toBe(true);
      const after = await readRecord(machineTable, record.id);
      const runs = await runsNamed(machineTable, record.id, name);
      expect(runs).toHaveLength(1);
      const reachedFromSomewhere = machine.edges.some((e) => e.to === target && e.from === at);
      if (!reachedFromSomewhere) expect(after[machine.statusField]).toBe(at);
    }
  );
});
