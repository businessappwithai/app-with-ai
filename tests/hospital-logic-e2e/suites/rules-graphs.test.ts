/**
 * Business rules drawn as decision graphs: through a function, an expression and a switch node.
 *
 * Scenarios come from `catalogue/rules.ts`; `setup/rule-runner.ts` saves each rule
 * through `/rules` and writes the hospital records that prove it acts.
 */

import { afterAll, beforeAll, describe, test } from "bun:test";
import { rulesOfKind } from "../catalogue/rules";
import { cleanup, ready } from "../setup/api";
import { runRuleScenario } from "../setup/rule-runner";

const scenarios = rulesOfKind("function-graph", "expression-graph", "switch-graph");

describe("business rules: decision graphs", () => {
  beforeAll(ready);
  afterAll(cleanup);

  for (const scenario of scenarios) {
    test.concurrent(`${scenario.id} ${scenario.title} [${scenario.table}, ${scenario.kind}]`, () =>
      runRuleScenario(scenario)
    );
  }
});
