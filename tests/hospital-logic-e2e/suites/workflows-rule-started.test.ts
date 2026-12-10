/**
 * Workflows a business rule starts (triggerType rule) — and that nothing else starts.
 *
 * Scenarios come from `catalogue/workflows.ts`; `setup/workflow-runner.ts` saves each
 * automation through `/workflow-definitions` and drives the hospital records that start it.
 */

import { afterAll, beforeAll, describe, test } from "bun:test";
import { workflowsOfKind } from "../catalogue/workflows";
import { cleanup, ready } from "../setup/api";
import { runWorkflowScenario } from "../setup/workflow-runner";

const scenarios = workflowsOfKind("rule-started");

describe("workflows: started by a rule", () => {
  beforeAll(ready);
  afterAll(cleanup);

  for (const scenario of scenarios) {
    test.concurrent(`${scenario.id} ${scenario.title} [${scenario.table}, ${scenario.kind}]`, () =>
      runWorkflowScenario(scenario)
    );
  }
});
