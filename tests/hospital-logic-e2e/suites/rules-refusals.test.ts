/**
 * Business rules that refuse a write — on create, update, delete or any of them — including the
 * collect and first-hit table policies.
 *
 * Scenarios come from `catalogue/rules.ts`; `setup/rule-runner.ts` saves each rule
 * through `/rules` and writes the hospital records that prove it acts.
 */

import { afterAll, beforeAll, describe, test } from "bun:test";
import { rulesOfKind } from "../catalogue/rules";
import { cleanup, ready } from "../setup/api";
import { runRuleScenario } from "../setup/rule-runner";

const scenarios = rulesOfKind(
  "prevent-create",
  "prevent-update",
  "prevent-delete",
  "prevent-all",
  "collect-two",
  "first-hit-bare"
);

describe("business rules: refusals", () => {
  beforeAll(ready);
  afterAll(cleanup);

  for (const scenario of scenarios) {
    test.concurrent(`${scenario.id} ${scenario.title} [${scenario.table}, ${scenario.kind}]`, () =>
      runRuleScenario(scenario)
    );
  }
});
