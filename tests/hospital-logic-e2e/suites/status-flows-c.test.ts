/**
 * Status flows, shard c of four: a quarter of the flow tables, three flows each.
 *
 * One test per table, because a table holds one flow at a time; the tables of a
 * shard run concurrently, and the four shards run in separate workers. Flows come
 * from `catalogue/status-flows.ts`; `setup/flow-runner.ts` draws, walks and removes them.
 */

import { beforeAll, describe, test } from "bun:test";
import { flowShard } from "../catalogue/status-flows";
import { ready } from "../setup/api";
import { clearStaleFlows, expectModelFlow, runFlowScenario } from "../setup/flow-runner";

const flows = flowShard(2, 4);
const tables = [...new Set(flows.map((f) => f.table))];

describe("status flows (c)", () => {
  beforeAll(ready);

  for (const table of tables) {
    const mine = flows.filter((f) => f.table === table);
    test.concurrent(`${table}: ${mine.map((f) => `${f.id} ${f.variant}`).join(", ")}`, async () => {
      await clearStaleFlows(table);
      await expectModelFlow(table);
      for (const flow of mine) await runFlowScenario(flow);
    });
  }
});
