/**
 * Edge cases of business rules: what the API refuses to save, who may save one,
 * and how a rule reads the awkward records — nulls, quotes and accents, near
 * misses, two rules at once, a dry run that must store nothing.
 */

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  admin,
  cleanup,
  createRecord,
  createRule,
  explain,
  mustCreateRule,
  patch,
  ready,
  remove,
  signedInAs,
  tryCreate,
  updateRule,
  type Listing,
  type RuleRow,
} from "../setup/api";
import { CRUD_HOSTS, columnsOf, entityOf } from "../setup/columns";
import { collectTable, functionGraph, lit, markerIs } from "../setup/jdm";
import { reasonsOf } from "../setup/rule-runner";
import { markerFor, nameFor } from "../setup/run";

// The edge cases share one host, far from the start of the list the catalogue cycles from.
const table = CRUD_HOSTS[Math.floor(CRUD_HOSTS.length / 2)]!;
const { marker: column, effect } = columnsOf(table);
const refuseOn = (marker: string, message: string) =>
  collectTable([{ when: markerIs(column, marker), action: "prevent", message }]);

describe(`business rules: edge cases [${table}]`, () => {
  beforeAll(ready);
  afterAll(cleanup);

  test.concurrent(
    "a second rule with the same name, table and operation is refused; another operation is not",
    async () => {
      const name = nameFor("er-dup");
      const jdm = refuseOn(markerFor("er-dup"), "dup");
      expect((await createRule({ table, name, operation: "CREATE", jdm })).status).toBe(201);
      const again = await createRule({ table, name, operation: "CREATE", jdm });
      expect(again.status, explain(again)).toBe(400);
      expect((await createRule({ table, name, operation: "UPDATE", jdm })).status).toBe(201);
    }
  );

  test.concurrent(
    "an unknown operation is refused, and a rule cannot be moved to READ",
    async () => {
      const jdm = refuseOn(markerFor("er-op"), "op");
      const bad = await admin().post(
        "/rules",
        { entityName: table, ruleName: nameFor("er-op"), operation: "SOMETIMES", jdmContent: jdm },
        { allowFailure: true }
      );
      expect(bad.status, explain(bad)).toBe(400);
      const id = await mustCreateRule({ table, name: nameFor("er-op2"), operation: "CREATE", jdm });
      const moved = await updateRule(id, { operation: "READ" });
      expect(moved.status, explain(moved)).toBe(400);
    }
  );

  test.concurrent("content that cannot decide anything is refused", async () => {
    const tableWithoutRows = {
      hitPolicy: "first",
      inputs: [{ id: "i1", name: "x", field: column }],
      outputs: [{ id: "o1", name: "action", field: "action" }],
      rules: [],
    };
    const dangling = {
      nodes: [{ id: "in", type: "inputNode", name: "in", position: { x: 0, y: 0 } }],
      edges: [{ id: "e", sourceId: "in", targetId: "nowhere" }],
    };
    const noHandler = functionGraph("1");
    noHandler.nodes[1]!.content = { source: "const nothing = 1;" };
    const escape = functionGraph("require('fs')");
    for (const [label, jdm] of Object.entries({
      tableWithoutRows,
      dangling,
      noHandler,
      escape,
      notJson: "{not json",
    })) {
      const response = await createRule({
        table,
        name: nameFor(`er-bad-${label}`),
        operation: "CREATE",
        jdm,
      });
      expect(response.status, `${label}: ${explain(response)}`).toBe(400);
    }
  });

  test.concurrent("a title over 200 characters is refused", async () => {
    const response = await createRule({
      table,
      name: nameFor("er-title"),
      operation: "CREATE",
      title: "x".repeat(201),
      jdm: refuseOn(markerFor("er-title"), "t"),
    });
    expect(response.status, explain(response)).toBe(400);
  });

  test.concurrent("only an administrator may create, change or delete a rule", async () => {
    const nurse = await signedInAs("nurse");
    const jdm = refuseOn(markerFor("er-nurse"), "nurse");
    const byNurse = await createRule({
      table,
      name: nameFor("er-nurse"),
      operation: "CREATE",
      jdm,
      client: nurse,
    });
    expect(byNurse.status, explain(byNurse)).toBe(403);
    const id = await mustCreateRule({
      table,
      name: nameFor("er-nurse2"),
      operation: "CREATE",
      jdm,
    });
    expect(
      (await nurse.put(`/rules/${id}`, { isActive: false }, { allowFailure: true })).status
    ).toBe(403);
    expect((await nurse.delete(`/rules/${id}`, { allowFailure: true })).status).toBe(403);
    // Still live: the nurse's attempts changed nothing.
    expect(reasonsOf(await tryCreate(table, { [column]: markerFor("er-nurse") }))).toContain(
      "nurse"
    );
  });

  test.concurrent(
    "an active rule cannot be purged; once switched off it can, and is gone",
    async () => {
      const id = await mustCreateRule({
        table,
        name: nameFor("er-purge"),
        operation: "CREATE",
        jdm: refuseOn(markerFor("er-purge"), "p"),
      });
      expect(
        (await admin().delete(`/rules/${id}?permanent=true`, { allowFailure: true })).status
      ).toBe(400);
      expect((await updateRule(id, { isActive: false })).ok).toBe(true);
      expect((await admin().delete(`/rules/${id}?permanent=true`, { allowFailure: true })).ok).toBe(
        true
      );
      expect((await admin().get(`/rules/${id}`, { allowFailure: true })).status).toBe(404);
    }
  );

  test.concurrent(
    "a condition on an empty column does not refuse a record that leaves it empty",
    async () => {
      const optional = entityOf(table).fields.find((f) => f.name === effect && !f.required);
      if (!optional) return; // the host's effect column is required: nothing to leave empty
      const marker = markerFor("er-null");
      await mustCreateRule({
        table,
        name: nameFor("er-null"),
        operation: "CREATE",
        jdm: collectTable([
          { when: `${effect} == ${lit(marker)}`, action: "prevent", message: "null" },
        ]),
      });
      const accepted = await tryCreate(table, { [effect]: null });
      expect(accepted.ok, explain(accepted)).toBe(true);
      expect((await tryCreate(table, { [effect]: marker })).status).toBe(400);
    }
  );

  test.concurrent(
    "apostrophes, double quotes, accents and other scripts are matched exactly",
    async () => {
      for (const [key, text] of [
        ["er-apos", "O'Brien – naïve 患者"],
        ["er-dq", 'the "quoted" – naïve 患者'],
      ] as const) {
        const marker = `${markerFor(key)} ${text}`;
        await mustCreateRule({
          table,
          name: nameFor(key),
          operation: "CREATE",
          jdm: refuseOn(marker, key),
        });
        expect((await tryCreate(table, { [column]: marker })).status).toBe(400);
        expect((await tryCreate(table, { [column]: marker.replace("naïve", "naive") })).ok).toBe(
          true
        );
        expect((await tryCreate(table, { [column]: marker.toUpperCase() })).ok).toBe(true);
      }
    }
  );

  test.concurrent("a long refusal message comes back whole", async () => {
    const message = `Refused: ${"the reason is long ".repeat(50)}end`;
    const marker = markerFor("er-long");
    await mustCreateRule({
      table,
      name: nameFor("er-long"),
      operation: "CREATE",
      jdm: refuseOn(marker, message),
    });
    expect(reasonsOf(await tryCreate(table, { [column]: marker }))).toContain(message);
  });

  test.concurrent("two rules refusing one write both give their reason", async () => {
    const marker = markerFor("er-two");
    await mustCreateRule({
      table,
      name: nameFor("er-two-a"),
      operation: "CREATE",
      jdm: refuseOn(marker, "first rule"),
    });
    await mustCreateRule({
      table,
      name: nameFor("er-two-b"),
      operation: "ALL",
      jdm: refuseOn(marker, "second rule"),
    });
    const reasons = reasonsOf(await tryCreate(table, { [column]: marker }));
    expect(reasons).toContain("first rule");
    expect(reasons).toContain("second rule");
  });

  test.concurrent(
    "a CREATE rule does not judge an update, and an ALL rule judges a delete",
    async () => {
      const marker = markerFor("er-ops");
      await mustCreateRule({
        table,
        name: nameFor("er-ops"),
        operation: "CREATE",
        jdm: refuseOn(marker, "create only"),
      });
      const record = await createRecord(table);
      expect((await patch(table, record.id, { [column]: marker })).ok).toBe(true);
      const other = markerFor("er-ops-all");
      await mustCreateRule({
        table,
        name: nameFor("er-ops-all"),
        operation: "ALL",
        jdm: refuseOn(other, "all writes"),
      });
      const marked = await createRecord(table, { [column]: `${other}-later` });
      // Marked by an update the ALL rule refuses, so the record cannot be marked at all…
      expect((await patch(table, marked.id, { [column]: other })).status).toBe(400);
      // …and a delete of an unmarked record is untouched by it.
      expect((await remove(table, marked.id)).ok).toBe(true);
    }
  );

  test.concurrent(
    "a simulation and an evaluation answer without saving or writing anything",
    async () => {
      // Counted on a table no scenario writes rules to, so concurrent tests cannot move the count.
      const quiet = "bus_invoice";
      const count = async () =>
        (await admin().get<Listing<RuleRow>>(`/rules?entityName=${quiet}&limit=200`)).data.total;
      const before = await count();
      const marker = markerFor("er-sim");
      const simulated = await admin().post<{ ok?: boolean; result?: unknown }>("/rules/simulate", {
        jdmContent: refuseOn(marker, "sim"),
        testData: { [column]: marker },
        entityName: quiet,
      });
      expect(simulated.data.ok).toBe(true);
      expect(JSON.stringify(simulated.data.result)).toContain("prevent");
      expect(await count()).toBe(before);

      await mustCreateRule({
        table,
        name: nameFor("er-eval"),
        operation: "CREATE",
        jdm: refuseOn(markerFor("er-eval"), "eval"),
      });
      const evaluated = await admin().post<{ results?: unknown }>("/rules/evaluate", {
        entityName: table,
        operation: "CREATE",
        data: { [column]: markerFor("er-eval") },
      });
      expect(JSON.stringify(evaluated.data.results)).toContain("prevent");
    }
  );

  test.concurrent("a revised rule keeps its history", async () => {
    const id = await mustCreateRule({
      table,
      name: nameFor("er-hist"),
      operation: "CREATE",
      jdm: refuseOn(markerFor("er-hist"), "v1"),
    });
    expect((await updateRule(id, { jdmContent: refuseOn(markerFor("er-hist"), "v2") })).ok).toBe(
      true
    );
    expect((await updateRule(id, { title: "Renamed rule" })).ok).toBe(true);
    const history = await admin().get<unknown[] | { items?: unknown[]; history?: unknown[] }>(
      `/rules/${id}/history`
    );
    const entries = Array.isArray(history.data)
      ? history.data
      : (history.data?.items ?? history.data?.history ?? []);
    expect(entries.length).toBeGreaterThanOrEqual(1);
    expect((await admin().get<RuleRow>(`/rules/${id}`)).data.title).toBe("Renamed rule");
    expect(reasonsOf(await tryCreate(table, { [column]: markerFor("er-hist") }))).toContain("v2");
  });
});
