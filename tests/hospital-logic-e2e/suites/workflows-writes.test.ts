/**
 * Workflows started by a write — create, update, delete, any — using every step type: UpdateEntity,
 * CreateEntity, Formula (all six operations), Decision (inline and by rule), REST.
 *
 * Scenarios come from `catalogue/workflows.ts`; `setup/workflow-runner.ts` saves each
 * automation through `/workflow-definitions` and drives the hospital records that start it.
 */

import { afterAll, beforeAll, describe, test } from "bun:test";
import { workflowsOfKind } from "../catalogue/workflows";
import { cleanup, ready } from "../setup/api";
import { runWorkflowScenario } from "../setup/workflow-runner";

const scenarios = workflowsOfKind(
  "create-set",
  "update-guarded",
  "all-writes",
  "delete-run",
  "formula-chain",
  "formula-copy",
  "decision-inline",
  "decision-rule",
  "create-entity",
  "step-order",
  "rest-nonfatal"
);

describe("workflows: started by a write", () => {
  beforeAll(ready);
  afterAll(cleanup);

  for (const scenario of scenarios) {
    test.concurrent(`${scenario.id} ${scenario.title} [${scenario.table}, ${scenario.kind}]`, () =>
      runWorkflowScenario(scenario)
    );
  }
});
