/// <reference types="bun" />
/**
 * One workflow scenario, start to finish: save the automation through
 * `/workflow-definitions` as the Rules & workflows screen would, write or press
 * hospital records that should start it — and records that should not — then
 * read the records and the run history (`sys_workflow_runs`) for what it did.
 *
 * Automations are guarded on the scenario's marker (`%%guard <column> eq "…"`),
 * so a record that does not carry it must show no run of this workflow at all.
 */

import { expect } from "bun:test";
import type { WorkflowScenario } from "../catalogue/workflows";
import { harness, type ApiResponse } from "./app";
import {
  createRecord,
  explain,
  mustCreateRule,
  mustCreateWorkflow,
  patch,
  press,
  readRecord,
  recordOutcome,
  remove,
  runsNamed,
  updateWorkflow,
  errorOf,
  type Rec,
  type Run,
} from "./api";
import { columnsOf, entityOf, machineOf } from "./columns";
import { collectTable, lookupTable, markerIs } from "./jdm";
import { codeOf } from "./rule-runner";
import { markerFor, nameFor } from "./run";

/** A flowchart of steps run in the order given, with an optional marker guard. */
export function flowchart(
  steps: Array<{ id: string; label: string; props: string }>,
  guard?: string
): string {
  const chain = ["A([Start])", ...steps.map((s) => `${s.id}[${s.label}]`), "Z([Done])"];
  return [
    "flowchart TD",
    ...(guard ? [guard] : []),
    ...chain.slice(1).map((to, i) => `  ${chain[i]} --> ${to}`),
    ...steps.map((s) => `%%step ${s.id} ${s.props}`),
  ].join("\n");
}

export const guardOn = (column: string, marker: string) =>
  `%%guard ${column} eq ${JSON.stringify(marker)}`;

const succeeded = (runs: Run[]) => runs.filter((r) => r.status === "success");

function expectOk(response: ApiResponse): void {
  expect(response.ok, explain(response)).toBe(true);
}

/** The mutations a run applied, as the executor recorded them. */
function mutationsOf(run: Run | undefined): Array<Record<string, unknown>> {
  const raw = run?.mutations_applied;
  const list = typeof raw === "string" ? JSON.parse(raw) : raw;
  return Array.isArray(list) ? list : [];
}

/** A record payload as CreateEntity's field map: every value written literally. */
async function fieldMapFor(table: string, overrides: Rec): Promise<string> {
  const record = await harness.buildValidRecord(entityOf(table), overrides);
  const map: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (value === undefined || value === null) continue;
    map[key] = typeof value === "object" ? JSON.stringify(value) : value;
  }
  return JSON.stringify(map);
}

export async function runWorkflowScenario(s: WorkflowScenario): Promise<void> {
  const { marker: column, effect } = columnsOf(s.table);
  const marker = markerFor(s.id);
  const name = nameFor(s.id);
  const flagged: Rec = { [column]: marker };
  const nearMiss: Rec = { [column]: `${marker}-x` };
  const guard = guardOn(column, marker);
  const value = `set-by-${s.id}`;
  const setEffect = (to: string) => `type: UpdateEntity field: ${effect} value: ${to}`;
  const save = (
    operation: string,
    steps: Parameters<typeof flowchart>[0],
    extra: { triggerType?: "rule" } = {}
  ) =>
    mustCreateWorkflow({
      name,
      table: s.table,
      operation,
      mermaid: flowchart(steps, extra.triggerType ? undefined : guard),
      ...extra,
    });
  const effectOf = async (id: string) => (await readRecord(s.table, id))[effect];
  let exercised = "";

  switch (s.kind) {
    case "create-set": {
      await save("CREATE", [{ id: "s1", label: "Write note", props: setEffect(value) }]);
      const record = await createRecord(s.table, flagged);
      expect(await effectOf(record.id)).toBe(value);
      expect(succeeded(await runsNamed(s.table, record.id, name))).toHaveLength(1);
      const other = await createRecord(s.table, nearMiss);
      expect(await runsNamed(s.table, other.id, name, 0)).toHaveLength(0);
      exercised = "marked create ran it once and wrote the note; a near miss did not start it";
      break;
    }

    case "update-guarded": {
      await save("UPDATE", [{ id: "s1", label: "Record review", props: setEffect(value) }]);
      const record = await createRecord(s.table, nearMiss);
      expectOk(await patch(s.table, record.id, { [effect]: "before review" }));
      expect(await runsNamed(s.table, record.id, name, 0)).toHaveLength(0);
      expectOk(await patch(s.table, record.id, flagged));
      expect(await effectOf(record.id)).toBe(value);
      expectOk(await patch(s.table, record.id, { [effect]: "overwritten" }));
      expect(await effectOf(record.id)).toBe(value);
      expect(succeeded(await runsNamed(s.table, record.id, name))).toHaveLength(2);
      exercised = "no run while unmarked; one run per marked update, each rewriting the note";
      break;
    }

    case "all-writes": {
      await save("ALL", [{ id: "s1", label: "Audit note", props: setEffect(value) }]);
      const record = await createRecord(s.table, flagged);
      expect(await effectOf(record.id)).toBe(value);
      expectOk(await patch(s.table, record.id, { [effect]: "edited" }));
      expect(await effectOf(record.id)).toBe(value);
      const runs = succeeded(await runsNamed(s.table, record.id, name));
      expect(runs.map((r) => r.operation).sort()).toEqual(["CREATE", "UPDATE"]);
      exercised = "ran on the create and again on the update";
      break;
    }

    case "delete-run": {
      await save("DELETE", [
        {
          id: "s1",
          label: "Log removal",
          props: "type: Formula operation: set left: removed as: farewell",
        },
      ]);
      const record = await createRecord(s.table, flagged);
      expectOk(await remove(s.table, record.id));
      const runs = succeeded(await runsNamed(s.table, record.id, name));
      expect(runs).toHaveLength(1);
      expect(runs[0]!.operation).toBe("DELETE");
      expect(mutationsOf(runs[0])).toContainEqual(
        expect.objectContaining({ target: "farewell", value: "removed" })
      );
      const other = await createRecord(s.table, nearMiss);
      expectOk(await remove(s.table, other.id));
      expect(await runsNamed(s.table, other.id, name, 0)).toHaveLength(0);
      exercised = "a DELETE run with the Formula's value; no run for an unmarked delete";
      break;
    }

    case "formula-chain": {
      await save("CREATE", [
        { id: "s1", label: "Start at six", props: "type: Formula operation: set left: 6 as: a" },
        {
          id: "s2",
          label: "Times seven",
          props: "type: Formula operation: multiply left: {{a}} right: 7 as: b",
        },
        {
          id: "s3",
          label: "Plus eight",
          props: "type: Formula operation: add left: {{b}} right: 8 as: c",
        },
        {
          id: "s4",
          label: "Less twenty",
          props: "type: Formula operation: subtract left: {{c}} right: 20 as: d",
        },
        {
          id: "s5",
          label: "Quartered",
          props: "type: Formula operation: divide left: {{d}} right: 4 as: e",
        },
        { id: "s6", label: "Write score", props: setEffect("{{e}}") },
      ]);
      const record = await createRecord(s.table, flagged);
      // ((6 × 7) + 8 − 20) ÷ 4
      expect(String(await effectOf(record.id))).toBe("7.5");
      exercised = "set, multiply, add, subtract, divide chained through variables: 7.5 written";
      break;
    }

    case "formula-copy": {
      await save("UPDATE", [
        {
          id: "s1",
          label: "Carry flag",
          props: `type: Formula operation: copy left: {{${column}}} as: carried`,
        },
        { id: "s2", label: "Write summary", props: setEffect("{{carried}}") },
      ]);
      const record = await createRecord(s.table, nearMiss);
      expectOk(await patch(s.table, record.id, flagged));
      expect(await effectOf(record.id)).toBe(marker);
      exercised = `the record's ${column} copied into ${effect}`;
      break;
    }

    case "decision-inline": {
      const table = JSON.stringify({
        hitPolicy: "first",
        inputs: [{ id: "i1", name: "flag", field: column }],
        outputs: [{ id: "o1", name: "grade", field: "grade" }],
        rules: [
          { _id: "r1", i1: `'${marker}'`, o1: "'gold'" },
          { _id: "r2", i1: "", o1: "'none'" },
        ],
      });
      await save("UPDATE", [
        { id: "s1", label: "Grade", props: `type: Decision table: ${table}` },
        { id: "s2", label: "Write grade", props: setEffect("{{grade}}") },
      ]);
      const record = await createRecord(s.table, nearMiss);
      expectOk(await patch(s.table, record.id, flagged));
      expect(await effectOf(record.id)).toBe("gold");
      exercised = "the inline table's first matching row published grade=gold, then written";
      break;
    }

    case "decision-rule": {
      const lookup = `${name}-lookup`;
      await mustCreateRule({
        table: s.table,
        name: lookup,
        operation: "UPDATE",
        jdm: lookupTable([
          { when: markerIs(column, marker), outputs: { grade: "silver" } },
          { when: "", outputs: { grade: "none" } },
        ]),
      });
      await save("UPDATE", [
        { id: "s1", label: "Grade by rule", props: `type: Decision ruleTable: ${lookup}` },
        { id: "s2", label: "Write grade", props: setEffect("{{grade}}") },
      ]);
      const record = await createRecord(s.table, nearMiss);
      expectOk(await patch(s.table, record.id, flagged));
      expect(await effectOf(record.id)).toBe("silver");
      exercised = "a saved rule read by name published grade=silver, then written";
      break;
    }

    case "create-entity": {
      const fields = await fieldMapFor(s.table, {
        [column]: `${marker}-child`,
        [effect]: "follow-up",
      });
      await save("UPDATE", [
        {
          id: "s1",
          label: "Open follow-up",
          props: `type: CreateEntity entity: ${s.table} fields: ${fields} as: childId`,
        },
      ]);
      const record = await createRecord(s.table, nearMiss);
      expectOk(await patch(s.table, record.id, flagged));
      const [run] = succeeded(await runsNamed(s.table, record.id, name));
      const created = mutationsOf(run).find((m) => m.nodeType === "CreateEntity");
      expect(created?.createdId, JSON.stringify(run ?? null)).toBeTruthy();
      const child = await readRecord(s.table, String(created!.createdId));
      expect(child[column]).toBe(`${marker}-child`);
      expect(child[effect]).toBe("follow-up");
      exercised = "CreateEntity inserted a follow-up record, readable through the API";
      break;
    }

    case "step-order": {
      await save("CREATE", [
        { id: "s1", label: "First correction", props: setEffect(`first-${s.id}`) },
        { id: "s2", label: "Second correction", props: setEffect(`second-${s.id}`) },
      ]);
      const record = await createRecord(s.table, flagged);
      expect(await effectOf(record.id)).toBe(`second-${s.id}`);
      exercised = "two writes of one column in drawn order: the later one stands";
      break;
    }

    case "rest-nonfatal": {
      await save("UPDATE", [
        {
          id: "s1",
          label: "Notify",
          props: "type: REST url: http://127.0.0.1:9/hospital-logic method: POST",
        },
        { id: "s2", label: "Write note", props: setEffect(value) },
      ]);
      const record = await createRecord(s.table, nearMiss);
      expectOk(await patch(s.table, record.id, flagged));
      expect(await effectOf(record.id)).toBe(value);
      const [run] = succeeded(await runsNamed(s.table, record.id, name));
      const rest = mutationsOf(run).find((m) => m.nodeType === "REST");
      expect(rest?.error ?? rest?.ok === false, JSON.stringify(rest ?? null)).toBeTruthy();
      exercised = "the unreachable web service recorded as an error, the next step still ran";
      break;
    }

    case "enter-state":
    case "transition-event":
    case "enter-failure": {
      const machine = machineOf(s.table);
      const record = await createRecord(s.table, flagged);
      const from = String(record[machine.statusField]);
      const move = machine.edges.find((e) => e.from === from);
      if (!move) throw new Error(`${s.table} has no move out of ${from}`);
      const operation =
        s.kind === "transition-event"
          ? `TRANSITION:${move.trigger.toUpperCase()}`
          : `ENTER:${move.to.toUpperCase()}`;
      const steps =
        s.kind === "enter-failure"
          ? [
              {
                id: "s1",
                label: "Raise request",
                props: `type: CreateEntity entity: ${s.table} fields: {"hl_no_such_column":"x"}`,
              },
            ]
          : [{ id: "s1", label: "Prepare", props: setEffect(value) }];
      const id = await save(operation, steps);
      const before = await readRecord(s.table, record.id);

      if (s.kind === "enter-failure") {
        const typed = `typed-${s.id}`;
        const refused = await press(s.table, record.id, { to: move.to, data: { [effect]: typed } });
        expect(refused.status, explain(refused)).toBe(422);
        expect(codeOf(refused)).toBe("WORKFLOW_FAILED");
        expect(errorOf(refused).details?.phase).toBe("workflow");
        const after = await readRecord(s.table, record.id);
        expect(after[machine.statusField]).toBe(from);
        expect(after[effect]).toBe(typed);
        expect(Number(after.version)).toBe(Number(before.version) + 1);
        expect(String(after.doc_status_message ?? "")).toContain(name);
        const failed = (await runsNamed(s.table, record.id, name)).filter(
          (r) => r.status === "error"
        );
        expect(failed.map((r) => r.operation)).toContain(operation);
        expectOk(await updateWorkflow(id, { isActive: false }));
        const retried = await press(s.table, record.id, { to: move.to });
        expect(retried.status, explain(retried)).toBe(200);
        expect(retried.data[machine.statusField]).toBe(move.to);
        exercised =
          `422 WORKFLOW_FAILED into ${move.to}: typed value saved, version +1, ` +
          "status kept, error run; moved once switched off";
        break;
      }

      const pressed = await press(
        s.table,
        record.id,
        s.kind === "transition-event" ? { event: move.trigger } : { to: move.to }
      );
      expect(pressed.status, explain(pressed)).toBe(200);
      expect(pressed.data[machine.statusField]).toBe(move.to);
      // `ranWorkflows` names the phases the press ran; which workflow ran is the run history's.
      const phase =
        s.kind === "transition-event" ? `transition:${move.trigger}` : `enter:${move.to}`;
      expect((pressed.data.ranWorkflows ?? []).map((p) => p.toLowerCase())).toContain(
        phase.toLowerCase()
      );
      expect(await effectOf(record.id)).toBe(value);
      const runs = succeeded(await runsNamed(s.table, record.id, name));
      expect(runs.map((r) => r.operation)).toEqual([operation]);
      const other = await createRecord(s.table, nearMiss);
      const otherMove = machine.edges.find((e) => e.from === String(other[machine.statusField]));
      if (otherMove) {
        const quiet = await press(s.table, other.id, { to: otherMove.to });
        expect(quiet.status, explain(quiet)).toBe(200);
        expect(await runsNamed(s.table, other.id, name, 0)).toHaveLength(0);
      }
      exercised =
        `pressing ${move.trigger} into ${move.to} ran it (${operation}); ` +
        "an unmarked press did not";
      break;
    }

    case "rule-started": {
      await save("UPDATE", [{ id: "s1", label: "Escalate", props: setEffect(value) }], {
        triggerType: "rule",
      });
      await mustCreateRule({
        table: s.table,
        name: `${name}-starter`,
        operation: "CREATE",
        jdm: collectTable([
          {
            when: markerIs(column, marker),
            action: "trigger-workflow",
            message: s.title,
            workflowName: name,
          },
        ]),
      });
      const record = await createRecord(s.table, flagged);
      expect(await effectOf(record.id)).toBe(value);
      expect(succeeded(await runsNamed(s.table, record.id, name)).length).toBeGreaterThanOrEqual(1);
      const other = await createRecord(s.table, nearMiss);
      expect(await runsNamed(s.table, other.id, name, 0)).toHaveLength(0);
      expect((await readRecord(s.table, other.id))[effect]).not.toBe(value);
      exercised =
        "started by its trigger-workflow rule for the marked record only, " +
        "never by the write itself";
      break;
    }
  }

  recordOutcome({ category: "workflow", scenario: s.id, table: s.table, kind: s.kind, exercised });
}
