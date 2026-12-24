/**
 * The checker and the fixer working together: the fix-and-check loop, and the
 * comparison of an enhanced model with the file it was made from.
 *
 * `preservation.ts` is handed the checker and the fixer rather than importing
 * them, so this is the one place the three meet. Both published modules, both
 * commands and the tests go through it, which is why they cannot give two
 * answers about the same pair of files.
 */

import { AUTO_FIXABLE_CODES, checkSource } from "./checker";
import { applyFixes, type FixResult } from "./fixer";
import {
  comparePreservation,
  type PreservationReport,
  type PreservationTools,
  type RestoreRequest,
  type RestoreResult,
  restoreFromBase,
} from "./preservation";

/**
 * How many fix-and-check cycles a model gets before anybody may give up on it.
 *
 * A clean model stops the loop at once. One the fixer can do nothing more for
 * stops *this* loop too, because the same bytes give the same diagnostics every
 * time; the cycles that remain belong to whoever is editing the model by hand.
 */
export const MAX_FIX_CYCLES = 20;

export interface SettledRepair {
  source: string;
  fixes: FixResult[];
  /** Checks made, the last one being of `source` itself. */
  cycles: number;
}

/** Check, repair, and check again until nothing is left or nothing more can be repaired. */
export function repairUntilSettled(source: string, limit = MAX_FIX_CYCLES): SettledRepair {
  const fixes: FixResult[] = [];
  const seen = new Set([source]);
  let current = source;
  for (let cycles = 1; ; cycles++) {
    const fixable = checkSource(current)
      .issues.filter((issue) => AUTO_FIXABLE_CODES.has(issue.code))
      .map((issue) => ({ ...issue, autoFixable: true }));
    if (fixable.length === 0 || cycles > limit) return { source: current, fixes, cycles };
    const { newSource, results } = applyFixes(current, fixable);
    const applied = results.some((result) => result.applied);
    // What a round could not repair, the next round cannot either.
    if (cycles === 1 || applied) fixes.push(...results);
    if (!applied || seen.has(newSource)) return { source: current, fixes, cycles };
    seen.add(newSource);
    current = newSource;
  }
}

const tools: PreservationTools = { check: checkSource, repair: repairUntilSettled };

/** What `next` lost, changed, newly restricts and repairs, against the file it was made from. */
export const compareWithBase = (base: string, next: string): PreservationReport =>
  comparePreservation(base, next, tools);

/** Put back from `base` what `next` lost or changed: all of it, or the items named. */
export const restoreBase = (base: string, next: string, request: RestoreRequest): RestoreResult =>
  restoreFromBase(base, next, request, tools);
