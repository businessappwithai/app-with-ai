/**
 * A rule over its life — switched off, revised to a new condition — and a rule that refuses an
 * action-button press (422 RULE_REFUSED).
 *
 * Scenarios come from `catalogue/rules.ts`; `setup/rule-runner.ts` saves each rule
 * through `/rules` and writes the hospital records that prove it acts.
 */

import { afterAll, beforeAll, describe, test } from "bun:test";
import { rulesOfKind } from "../catalogue/rules";
import { cleanup, ready } from "../setup/api";
import { runRuleScenario } from "../setup/rule-runner";

const scenarios = rulesOfKind("deactivated", "revised", "press-refusal");

describe("business rules: lifecycle and button presses", () => {
  beforeAll(ready);
  afterAll(cleanup);

  for (const scenario of scenarios) {
    test.concurrent(`${scenario.id} ${scenario.title} [${scenario.table}, ${scenario.kind}]`, () =>
      runRuleScenario(scenario)
    );
  }
});
