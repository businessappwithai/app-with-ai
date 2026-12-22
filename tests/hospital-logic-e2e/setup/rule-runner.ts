/// <reference types="bun" />
/**
 * One business-rule scenario, start to finish: save the rule through `/rules`,
 * then write hospital records that the rule must act on — and records it must
 * leave alone — and read back what happened.
 *
 * Every rule is keyed on its scenario's marker, so the "left alone" half is as
 * much the assertion as the refusal: a rule that refused unmarked records would
 * be refusing the hospital's real work.
 */

import { expect } from "bun:test";
import type { RuleScenario } from "../catalogue/rules";
import {
  createRecord,
  explain,
  mustCreateRule,
  patch,
  press,
  readRecord,
  recordOutcome,
  remove,
  tryCreate,
  updateRule,
  admin,
  errorOf,
  type Rec,
  type RuleRow,
  type StoredRecord,
} from "./api";
import { columnsOf, machineOf, statesOf } from "./columns";
import {
  bareFirstHitTable,
  collectTable,
  expressionGraph,
  functionGraph,
  lit,
  markerIs,
  switchGraph,
} from "./jdm";
import { markerFor, nameFor } from "./run";
import type { ApiResponse } from "./app";

/** The reasons a refusal gives, from the `errors` list or the message. */
export function reasonsOf(response: ApiResponse): string[] {
  const body = errorOf(response);
  if (Array.isArray(body.errors)) return body.errors.map(String);
  return [String(body.message ?? "")];
}

/** The machine-readable code of an error answer. */
export const codeOf = (response: ApiResponse): string | undefined =>
  errorOf(response).details?.code ?? errorOf(response).code;

function expectRefused(response: ApiResponse, reason: string): void {
  expect(response.status, explain(response)).toBe(400);
  expect(reasonsOf(response)).toContain(reason);
}

function expectAccepted(response: ApiResponse): void {
  expect(response.ok, explain(response)).toBe(true);
}

/**
 * The rule let a delete through. Rules run before the write, so a delete the database
 * then stops because a parallel test has meanwhile picked this record as a parent
 * (409 REFERENCE_VIOLATION) was still accepted by the rule under test.
 */
function expectDeletePassedRule(response: ApiResponse): void {
  const refusedByReference = response.status === 409 && codeOf(response) === "REFERENCE_VIOLATION";
  expect(response.ok || refusedByReference, explain(response)).toBe(true);
}

export async function runRuleScenario(s: RuleScenario): Promise<void> {
  const { marker: column, effect } = columnsOf(s.table);
  const marker = markerFor(s.id);
  const name = nameFor(s.id);
  const reason = s.title;
  const flagged: Rec = { [column]: marker };
  /** A near miss: the marker with something after it is not the marker. */
  const nearMiss: Rec = { [column]: `${marker}-x` };
  const refuse = (operation: "CREATE" | "UPDATE" | "DELETE" | "ALL", rows = [reason]) =>
    mustCreateRule({
      table: s.table,
      name,
      title: s.title,
      operation,
      jdm: collectTable(
        rows.map((message) => ({ when: markerIs(column, marker), action: "prevent", message }))
      ),
    });
  let exercised = "";

  switch (s.kind) {
    case "prevent-create": {
      await refuse("CREATE");
      expectRefused(await tryCreate(s.table, flagged), reason);
      expectAccepted(await tryCreate(s.table, nearMiss));
      exercised = "create refused on the marker; a near-miss marker accepted";
      break;
    }

    case "prevent-update": {
      await refuse("UPDATE");
      const record = await createRecord(s.table, nearMiss);
      expectRefused(await patch(s.table, record.id, flagged), reason);
      expect((await readRecord(s.table, record.id))[column]).toBe(`${marker}-x`);
      expectAccepted(await patch(s.table, record.id, { [effect]: "unrelated change" }));
      exercised = "update to the marker refused and not stored; an unrelated update accepted";
      break;
    }

    case "prevent-delete": {
      await refuse("DELETE");
      const record = await createRecord(s.table, flagged);
      const refused = await remove(s.table, record.id);
      expectRefused(refused, reason);
      expect((await readRecord(s.table, record.id)).id).toBe(record.id);
      expectAccepted(await patch(s.table, record.id, nearMiss));
      expectDeletePassedRule(await remove(s.table, record.id));
      exercised = "delete refused while marked, record still there; accepted once unmarked";
      break;
    }

    case "prevent-all": {
      await refuse("ALL");
      expectRefused(await tryCreate(s.table, flagged), reason);
      const record = await createRecord(s.table, nearMiss);
      expectRefused(await patch(s.table, record.id, flagged), reason);
      exercised = "both create and update refused on the marker";
      break;
    }

    case "collect-two": {
      const second = `${reason} (second check)`;
      await refuse("CREATE", [reason, second]);
      const response = await tryCreate(s.table, flagged);
      expectRefused(response, reason);
      expect(reasonsOf(response)).toContain(second);
      exercised = "one refusal carrying both rows' reasons";
      break;
    }

    case "first-hit-bare": {
      const first = `${reason} (first row)`;
      await mustCreateRule({
        table: s.table,
        name,
        title: s.title,
        operation: "CREATE",
        jdm: bareFirstHitTable(column, [
          { cell: lit(marker), action: "prevent", message: first },
          { cell: lit(marker), action: "prevent", message: `${reason} (never reached)` },
          { cell: "", action: "allow", message: "accepted" },
        ]),
      });
      const response = await tryCreate(s.table, flagged);
      expectRefused(response, first);
      expect(reasonsOf(response)).not.toContain(`${reason} (never reached)`);
      expectAccepted(await tryCreate(s.table, nearMiss));
      exercised = "the first matching row refused; the later row never reached; catch-all accepts";
      break;
    }

    case "transform-create":
    case "transform-update": {
      const stamp = `stamped by ${name}`;
      const operation = s.kind === "transform-create" ? "CREATE" : "UPDATE";
      await mustCreateRule({
        table: s.table,
        name,
        title: s.title,
        operation,
        jdm: collectTable([
          {
            when: markerIs(column, marker),
            action: "transform",
            message: reason,
            transformData: { [effect]: stamp },
          },
        ]),
      });
      let record: StoredRecord;
      if (operation === "CREATE") {
        record = await createRecord(s.table, flagged);
      } else {
        record = await createRecord(s.table, nearMiss);
        expect((await readRecord(s.table, record.id))[effect]).not.toBe(stamp);
        expectAccepted(await patch(s.table, record.id, flagged));
      }
      expect((await readRecord(s.table, record.id))[effect]).toBe(stamp);
      const untouched = await createRecord(s.table, nearMiss);
      expect((await readRecord(s.table, untouched.id))[effect]).not.toBe(stamp);
      exercised =
        `${operation.toLowerCase()} of a marked record rewrote ${effect}; ` +
        "an unmarked one kept its own";
      break;
    }

    case "function-graph":
    case "expression-graph":
    case "switch-graph": {
      const jdm =
        s.kind === "function-graph"
          ? functionGraph(
              `input[${JSON.stringify(column)}] === ${JSON.stringify(marker)} ` +
                `? { action: 'prevent', message: ${JSON.stringify(reason)} } : { action: 'allow' }`
            )
          : s.kind === "expression-graph"
            ? expressionGraph({
                action: `${column} == ${lit(marker)} ? 'prevent' : 'allow'`,
                message: lit(reason),
              })
            : switchGraph(
                markerIs(column, marker),
                { action: "'prevent'", message: lit(reason) },
                { action: "'allow'" }
              );
      await mustCreateRule({ table: s.table, name, title: s.title, operation: "CREATE", jdm });
      expectRefused(await tryCreate(s.table, flagged), reason);
      expectAccepted(await tryCreate(s.table, nearMiss));
      exercised =
        `the ${s.kind.replace("-graph", "")} node refused the marker ` +
        "and allowed the near miss";
      break;
    }

    case "deactivated": {
      const id = await refuse("CREATE");
      expectRefused(await tryCreate(s.table, flagged), reason);
      expectAccepted(await updateRule(id, { isActive: false }));
      expectAccepted(await tryCreate(s.table, flagged));
      exercised = "refused while on; the same create accepted after isActive: false";
      break;
    }

    case "revised": {
      const id = await refuse("CREATE");
      const revisedMarker = `${marker}-v2`;
      expectRefused(await tryCreate(s.table, flagged), reason);
      const before = await admin().get<RuleRow>(`/rules/${id}`);
      const revised = await updateRule(id, {
        jdmContent: collectTable([
          {
            when: markerIs(column, revisedMarker),
            action: "prevent",
            message: `${reason} (revised)`,
          },
        ]),
      });
      expectAccepted(revised);
      const after = await admin().get<RuleRow>(`/rules/${id}`);
      expect(Number(after.data.version)).toBe(Number(before.data.version) + 1);
      expectAccepted(await tryCreate(s.table, flagged));
      expectRefused(await tryCreate(s.table, { [column]: revisedMarker }), `${reason} (revised)`);
      exercised = "new condition enforced, old one dropped, version up by one";
      break;
    }

    case "press-refusal": {
      await refuse("UPDATE");
      const machine = machineOf(s.table);
      const record = await createRecord(s.table, flagged);
      // Where the record starts is the application's answer, not ours: a model rule may
      // already have moved it (TriageOverride sends an emergency encounter to TRIAGED).
      const first = String(record[machine.statusField]);
      expect(statesOf(machine)).toContain(first);
      const second = machine.edges.find((edge) => edge.from === first)?.to;
      if (!second) throw new Error(`${s.table} has no move out of ${first}`);
      const refused = await press(s.table, record.id, { to: second });
      expect(refused.status, explain(refused)).toBe(422);
      expect(codeOf(refused)).toBe("RULE_REFUSED");
      expect((await readRecord(s.table, record.id))[machine.statusField]).toBe(first);
      expectAccepted(await patch(s.table, record.id, nearMiss));
      const moved = await press(s.table, record.id, { to: second });
      expect(moved.status, explain(moved)).toBe(200);
      expect(moved.data[machine.statusField]).toBe(second);
      exercised =
        `button to ${second} refused 422 RULE_REFUSED while marked, status kept; ` +
        "pressed once unmarked";
      break;
    }
  }

  recordOutcome({ category: "rule", scenario: s.id, table: s.table, kind: s.kind, exercised });
}
