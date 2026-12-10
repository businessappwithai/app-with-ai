/**
 * Business rules that rewrite a record after it is written (transform + transformData).
 *
 * Scenarios come from `catalogue/rules.ts`; `setup/rule-runner.ts` saves each rule
 * through `/rules` and writes the hospital records that prove it acts.
 */

import { afterAll, beforeAll, describe, test } from "bun:test";
import { rulesOfKind } from "../catalogue/rules";
import { cleanup, ready } from "../setup/api";
import { runRuleScenario } from "../setup/rule-runner";

const scenarios = rulesOfKind("transform-create", "transform-update");

describe("business rules: transforms", () => {
  beforeAll(ready);
  afterAll(cleanup);

  for (const scenario of scenarios) {
    test.concurrent(`${scenario.id} ${scenario.title} [${scenario.table}, ${scenario.kind}]`, () =>
      runRuleScenario(scenario)
    );
  }
});
