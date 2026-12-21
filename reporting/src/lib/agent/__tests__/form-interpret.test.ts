import { describe, expect, test } from "bun:test";
import { answerSchema, interpretUtterance, type Complete, type InterpretDeps } from "../form-interpret";
import type { NameMatch } from "../name-resolution";
import { capabilityFor } from "../registry";
import { administrator } from "./roles";

function capability(name: string) {
  const found = capabilityFor(name, administrator);
  if (!found) throw new Error(`${name} is not in the registry`);
  return found;
}

/**
 * The model and the name search are the two collaborators `interpretUtterance` is given. A test
 * supplies what each would answer and records what it was asked, so the assertions are about what
 * the interpreter does with an answer and what it sends, not about a model.
 */
function harness(answer: unknown, known: Record<string, NameMatch[]> = {}) {
  const asked: { complete: Parameters<Complete>[0][]; resolve: Array<[string, string]> } = {
    complete: [],
    resolve: [],
  };
  const deps: InterpretDeps = {
    complete: async (request) => {
      asked.complete.push(request);
      return typeof answer === "string" ? answer : JSON.stringify(answer);
    },
    resolve: async (kind, name) => {
      asked.resolve.push([kind, name]);
      return known[`${kind}:${name.toLowerCase()}`] ?? [];
    },
    now: () => new Date("2026-12-21T09:00:00Z"),
  };
  return { deps, asked };
}

describe("the model's answer becomes a patch", () => {
  test("what was understood is set, and read back", async () => {
    const { deps } = harness({ patch: { name: "Weekly sales", schedule_cron: "0 7 * * 1" }, references: [] });
    const result = await interpretUtterance(capability("job.schedule"), administrator, {}, "call it weekly sales every monday at seven", deps);
    expect(result.patch).toEqual({ name: "Weekly sales", schedule_cron: "0 7 * * 1" });
    expect(result.spoken).toContain("every Monday at 07:00 UTC");
    expect(result.spoken).toContain("name Weekly sales");
  });

  test("a schedule the platform cannot run is not set, and the person is told which field", async () => {
    const { deps } = harness({ patch: { schedule_cron: "every monday" }, references: [] });
    const result = await interpretUtterance(capability("job.schedule"), administrator, {}, "every monday", deps);
    expect(result.patch).toEqual({});
    expect(result.question).toContain("schedule cron");
  });

  test("a field the capability does not have is refused even if the model returns it", async () => {
    const { deps } = harness({ patch: { name: "X", owner_id: "someone-else" }, references: [] });
    const result = await interpretUtterance(capability("chart.create"), administrator, {}, "name it X, owned by someone else", deps);
    expect(result.patch).toEqual({ name: "X" });
    expect(result.rejected.map((r) => r.field)).toEqual(["owner_id"]);
  });

  test("output that is not the answer's shape asks again rather than guessing", async () => {
    for (const bad of ["not json at all", "[]", "null", JSON.stringify({ patch: "name=X" })]) {
      const { deps } = harness(bad);
      const result = await interpretUtterance(capability("chart.create"), administrator, {}, "something", deps);
      expect(result.patch).toEqual({});
      expect(result.question).toBe("I could not understand that. Could you say it again?");
    }
  });

  test("silence does not reach the model", async () => {
    const { deps, asked } = harness({ patch: { name: "never" }, references: [] });
    const result = await interpretUtterance(capability("chart.create"), administrator, {}, "   ", deps);
    expect(asked.complete).toHaveLength(0);
    expect(result.patch).toEqual({});
    expect(result.question).toContain("did not hear");
  });
});

describe("names, never ids, from the model", () => {
  const targets = { "query:weekly sales": [{ id: "q-1", name: "Weekly sales" }] };

  test("a name that matches one saved query becomes its id", async () => {
    const { deps, asked } = harness({ patch: { name: "Export" }, references: [{ field: "target_id", name: "weekly sales" }] }, targets);
    const result = await interpretUtterance(
      capability("job.schedule"),
      administrator,
      { job_type: "export" },
      "export the weekly sales query",
      deps
    );
    expect(asked.resolve).toEqual([["query", "weekly sales"]]);
    expect(result.patch.target_id).toBe("q-1");
  });

  test("the kind searched follows the job type", async () => {
    const { deps, asked } = harness({ patch: { job_type: "report" }, references: [{ field: "target_id", name: "Pipeline" }] }, {
      "report:pipeline": [{ id: "r-9", name: "Pipeline" }],
    });
    const result = await interpretUtterance(capability("job.schedule"), administrator, {}, "a report job for Pipeline", deps);
    expect(asked.resolve).toEqual([["report", "Pipeline"]]);
    expect(result.patch).toMatchObject({ job_type: "report", target_id: "r-9" });
  });

  test("with no job type yet the person is asked, and nothing is searched", async () => {
    const { deps, asked } = harness({ patch: {}, references: [{ field: "target_id", name: "Pipeline" }] });
    const result = await interpretUtterance(capability("job.schedule"), administrator, {}, "Pipeline", deps);
    expect(asked.resolve).toEqual([]);
    expect(result.question).toBe("Is this a report or a saved query?");
  });

  test("several matches are a question listing them by name, and none is chosen", async () => {
    const { deps } = harness({ patch: {}, references: [{ field: "saved_query_id", name: "sales" }] }, {
      "query:sales": [
        { id: "q-1", name: "Sales by region" },
        { id: "q-2", name: "Sales by month" },
        { id: "q-3", name: "Sales by rep" },
      ],
    });
    const result = await interpretUtterance(capability("chart.create"), administrator, {}, "a chart on sales", deps);
    expect(result.patch.saved_query_id).toBeUndefined();
    expect(result.question).toBe("Which saved query do you mean: Sales by region, Sales by month or Sales by rep?");
    expect(JSON.stringify(result)).not.toContain("q-1");
  });

  test("no match is a question, not an invented id", async () => {
    const { deps } = harness({ patch: {}, references: [{ field: "saved_query_id", name: "ghost" }] });
    const result = await interpretUtterance(capability("chart.create"), administrator, {}, "a chart on ghost", deps);
    expect(result.patch.saved_query_id).toBeUndefined();
    expect(result.question).toBe("I could not find a saved query called ghost. What is it called?");
  });

  test("an id the model puts in the patch for a reference field is dropped, not trusted", async () => {
    const { deps } = harness({
      patch: { name: "Pipeline", saved_query_id: "00000000-0000-4000-8000-000000000000" },
      references: [],
    });
    const result = await interpretUtterance(capability("chart.create"), administrator, {}, "use that query", deps);
    expect(result.patch).toEqual({ name: "Pipeline" });
  });

  test("the model is never offered a reference field to fill", () => {
    const schema = answerSchema(capability("chart.create"));
    const patchProperties = (schema.properties as Record<string, { properties: object }>).patch?.properties;
    expect(Object.keys(patchProperties ?? {})).not.toContain("saved_query_id");
    expect(Object.keys(patchProperties ?? {})).toContain("name");
  });
});

describe("what the model is sent", () => {
  test("the form's schema and values and the person's words, and the date to resolve 'next Friday' from", async () => {
    const { deps, asked } = harness({ patch: {}, references: [] });
    await interpretUtterance(capability("chart.create"), administrator, { name: "Pipeline" }, "make it a pie", deps);
    const request = asked.complete[0];
    expect(request?.system).toContain("Today is 2026-12-21");
    expect(JSON.parse(request?.user ?? "{}")).toEqual({
      current_values: { name: "Pipeline" },
      the_person_said: "make it a pie",
    });
    expect((request?.schema as { additionalProperties: boolean }).additionalProperties).toBe(false);
  });

  test("an over-long utterance is cut before it is sent", async () => {
    const { deps, asked } = harness({ patch: {}, references: [] });
    await interpretUtterance(capability("chart.create"), administrator, {}, "x".repeat(5000), deps);
    const said = JSON.parse(asked.complete[0]?.user ?? "{}").the_person_said as string;
    expect(said.length).toBe(1000);
  });
});

describe("the fields a form offers", () => {
  test("the model is offered only those, and what it returns beyond them is refused", async () => {
    const offered = ["name", "description"];
    const schema = answerSchema(capability("chart.update"), offered);
    const patchProperties = (schema.properties as Record<string, { properties: object }>).patch?.properties;
    expect(Object.keys(patchProperties ?? {}).sort()).toEqual([...offered].sort());

    const { deps } = harness({ patch: { name: "Renamed", chart_type: "pie" }, references: [] });
    const result = await interpretUtterance(
      capability("chart.update"),
      administrator,
      { id: "c-1" },
      "rename it and make it a pie",
      deps,
      offered
    );
    expect(result.patch).toEqual({ name: "Renamed" });
    expect(result.rejected.map((r) => r.field)).toEqual(["chart_type"]);
  });
});
