/**
 * Regression: a model whose states are written in capitals never recorded a move.
 *
 * The hospital model declares `AdmissionStatus: REQUESTED, AUTHORIZED, …` and the columns
 * `authorized_at`, `discharged_at`, … — Postgres folds every column name to lower case. Every
 * place that turns a state into its `<state>_at` column wrote `${state}_at`, so it looked for
 * `AUTHORIZED_at`, found nothing and moved on silently:
 *
 * - a button press (`transition.service`, the browser stack's `bus.routes.js`) never stamped
 *   when the record got there;
 * - a workflow's status update (`workflow.service`, `sagas.js`) did not either;
 * - the seed (`withMoveFacts`) did not recognise the columns as move facts and filled every one,
 *   so a seeded AUTHORIZED admission carried a Discharged At and a Cancelled At. Found by QA on
 *   the generated hospital phone app, which shows those fields on the record's card.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NestJsBackendGenerator } from "../../generators/tanstack-start-nestjs/nestjs-backend.generator";

const templates = join(import.meta.dirname, "../../../templates");

describe("move facts for states written in capitals", () => {
  it("the seed marks <state>_at in lower case as a move fact", () => {
    const marked = (NestJsBackendGenerator.prototype as any).withMoveFacts.call(
      {
        options: {
          compiledWorkflows: [
            {
              name: "AdmissionLifecycle",
              entity: "Admission",
              states: [{ name: "REQUESTED" }, { name: "AUTHORIZED" }, { name: "DISCHARGED" }],
              transitions: [],
              initial: "REQUESTED",
              terminal: ["DISCHARGED"],
            },
          ],
        },
      },
      {
        now: "test",
        fkOverrides: [],
        entities: [
          {
            name: "Admission",
            className: "Admission",
            tableName: "bus_admission",
            attributes: [
              { name: "status", columnName: "status", type: "string" },
              { name: "authorized_at", columnName: "authorized_at", type: "datetime" },
              { name: "discharged_at", columnName: "discharged_at", type: "datetime" },
              { name: "admitted_on", columnName: "admitted_on", type: "datetime" },
            ],
          },
        ],
      }
    );
    const attributes = marked.entities[0].attributes;
    const fact = (name: string) => attributes.find((a: any) => a.name === name).isMoveFact;
    expect(fact("authorized_at")).toBe(true);
    expect(fact("discharged_at")).toBe(true);
    expect(fact("admitted_on")).toBeUndefined();
  });

  const stampSites: [string, RegExp][] = [
    [
      "tanstack-start-nestjs/backend/src/modules/bus/transition.service.ts.hbs",
      /const stamp = `\$\{(.+?)\}_at`/,
    ],
    [
      "tanstack-start-nestjs/backend/src/modules/workflow/workflow.service.ts.hbs",
      /const stamp = `\$\{(.+?)\}_at`/,
    ],
    ["wasm/server/modules/bus.routes.js", /const stamp = `\$\{(.+?)\}_at`/],
    ["wasm/server/lib/sagas.js", /const stamp = `\$\{(.+?)\}_at`/],
  ];

  for (const [file, pattern] of stampSites) {
    it(`${file} stamps the lower-case column`, () => {
      const source = readFileSync(join(templates, file), "utf8");
      const match = pattern.exec(source);
      expect(match, "the stamp expression moved; update this test").not.toBeNull();
      expect(match![1]).toMatch(/\.toLowerCase\(\)$/);
    });
  }
});
