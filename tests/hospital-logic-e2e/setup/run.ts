/// <reference types="bun" />
/**
 * One run's identity and where its results go.
 *
 * Every rule, workflow and status flow this suite creates is named
 * `hl-<token>-<scenario>`, and every record it keys them to carries a marker of
 * the same shape. The token is new for each run (or `E2E_RUN_TOKEN` to replay
 * one), so a run never collides with the rows an earlier run left behind — the
 * suite is meant to be run again and again against one database.
 *
 * `run.ts` sets the token once and every `--parallel` worker inherits it; a
 * worker started some other way makes its own, which is still unique.
 */

import { join } from "node:path";

export const RUN_TOKEN =
  (process.env.E2E_RUN_TOKEN ||=
    Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36));

/** The prefix every artifact this suite creates carries — and the one cleanup removes. */
export const PREFIX = "hl-";

/** A name unique to this run and this scenario: rules, workflows, flows. */
export const nameFor = (scenarioId: string): string => `${PREFIX}${RUN_TOKEN}-${scenarioId}`;

/** The marker a scenario writes into a record so that only its own rule or workflow sees it. */
export const markerFor = (scenarioId: string): string => `${PREFIX}${RUN_TOKEN}-${scenarioId}-m`;

/** Leave what the run created in place, for a look in Admin → Rules & workflows. */
export const KEEP = process.env.E2E_KEEP === "1";

export const RESULTS_DIR =
  process.env.E2E_RESULTS_DIR ??
  join(import.meta.dir, "..", "..", "..", "test-results", "hospital-logic", RUN_TOKEN);
