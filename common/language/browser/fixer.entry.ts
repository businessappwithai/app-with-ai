/**
 * The EML fixer, as one file a web page can load.
 *
 * The companion to `checker.entry.ts`, and the same argument: `language/fixer.ts`
 * is a command that reads a `.mmd.error` report, rewrites the `.mmd` beside it
 * and re-runs the checker in a subprocess. The repair itself is `applyFixes` —
 * a string and a list of diagnostics in, a repaired string out.
 *
 * What this adds beyond re-exporting it is `checkAndFix`: the loop between the
 * two, which every caller wants and which is easy to get subtly wrong. Repair,
 * then **check again** — a fix can uncover a problem the original error was
 * masking, so subtracting the repaired codes from the first report would be
 * describing a document that no longer exists. `packages/generator/src/pipeline/
 * review-model.ts` makes the same loop for the generator; this is that loop for
 * a browser, over the same two functions.
 *
 * It repairs the codes in `AUTO_FIXABLE` and no more. Everything else needs a person or a model
 * to decide what was meant, which is why `checkAndFix` reports what it could not
 * touch rather than guessing.
 */

import languageDefinition from "../appwithai-language.json";
import {
  AUTO_FIXABLE_CODES,
  type Issue as CheckerIssue,
  type CheckResult,
  checkSource,
} from "../checker";
import { compareWithBase, MAX_FIX_CYCLES, repairUntilSettled, restoreBase } from "../enhance";
import { applyFixes, type FixResult } from "../fixer";
import { type LanguageDefinition, setLanguageDefinition } from "../index";
import type { PreservationReport, RestoreRequest } from "../preservation";

setLanguageDefinition(languageDefinition as unknown as LanguageDefinition);

export type { CheckerIssue as Issue, FixResult };

/** The EML version these repairs are written against. */
export const LANGUAGE_VERSION: string = languageDefinition.language.version;

/** The codes this file knows how to repair. Anything else is returned untouched. */
export const AUTO_FIXABLE: string[] = [...AUTO_FIXABLE_CODES].sort();

/** One diagnostic, with the flag `fix` reads and the line it is about. */
export interface CheckedIssue extends CheckerIssue {
  autoFixable: boolean;
  /**
   * The source line `line` points at, verbatim — taken from `FixReport.source`,
   * the **repaired** document, never from what was passed in.
   *
   * That distinction is the whole reason this is attached here rather than left
   * to the caller. A repair inserts and deletes lines, so after `checkAndFix`
   * every remaining diagnostic's line number indexes the repaired text; a caller
   * that resolves those numbers against its own copy of the input silently reads
   * the wrong lines, and the further down the file they are the more wrong they
   * get.
   */
  lineText?: string;
}

/** What a check-repair-recheck round reports. */
export interface FixReport {
  /** The document as it should now be used — repaired, if anything was. */
  source: string;
  /** Whether `source` differs from what was passed in. */
  repaired: boolean;
  /** No errors remain after the repair. */
  ok: boolean;
  counts: { errors: number; warnings: number; infos: number };
  /** What was applied, in the order it was applied. */
  fixes: FixResult[];
  /** What is still wrong, worst first — nothing here can be auto-repaired. */
  remaining: CheckedIssue[];
  /** Checks made before nothing more could be repaired, up to `MAX_FIX_CYCLES`. */
  cycles: number;
  languageVersion: string;
  /** What `source` kept of `baseline`, compared after every repair. Only when one was given. */
  preservation?: PreservationReport;
  /** What `restore` put back from the baseline. Only when it was asked to. */
  restored?: string[];
}

/** What else `checkAndFix` is told. */
export interface FixOptions {
  /** The model as the user uploaded it, when this one is an enhancement of it. */
  baseline?: string;
  /**
   * Put back what the baseline has and this model lost or changed: `true` for all of
   * it, or the items to put back, named as the comparison names them. Off unless
   * asked for, because a removal the user wanted looks exactly like a loss.
   */
  restore?: RestoreRequest;
}

const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 } as const;

function mark(result: CheckResult, source: string): CheckedIssue[] {
  const lines = source.split("\n");
  return [...result.issues]
    .sort(
      (a, b) =>
        SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || (a.line ?? 0) - (b.line ?? 0)
    )
    .map((issue) => {
      const text = issue.line && issue.line >= 1 ? lines[issue.line - 1] : undefined;
      return {
        ...issue,
        autoFixable: AUTO_FIXABLE_CODES.has(issue.code),
        ...(text === undefined ? {} : { lineText: text.replace(/\s+$/, "") }),
      };
    });
}

/**
 * Apply the repairs a set of diagnostics asks for.
 *
 * Takes the issues rather than re-deriving them so a caller who has already
 * checked does not pay for a second parse, and so a caller can repair a chosen
 * subset. Issues that are not auto-fixable are ignored, not attempted.
 */
export function fix(
  source: string,
  issues: CheckerIssue[]
): { source: string; fixes: FixResult[] } {
  const fixable = issues
    .filter((issue) => AUTO_FIXABLE_CODES.has(issue.code))
    .map((issue) => ({ ...issue, autoFixable: true }));
  if (fixable.length === 0) return { source, fixes: [] };
  const { newSource, results } = applyFixes(source, fixable);
  return { source: newSource, fixes: results };
}

/**
 * Check, repair what is repairable, and check again, for as long as that helps.
 *
 * The one call worth making if you do not want to think about the order. What
 * comes back is a document and the truth about that same document — not the
 * findings from before the repair. One repair can uncover the next, so it goes
 * round until nothing more can be repaired, at most `MAX_FIX_CYCLES` times. What
 * is in `remaining` then needs an edit by hand, and another call after it.
 */
export function checkAndFix(source: string, options: FixOptions = {}): FixReport {
  const { baseline, restore } = options;
  let settled = repairUntilSettled(source);
  const fixes = [...settled.fixes];
  let cycles = settled.cycles;
  let restored: string[] | undefined;
  if (baseline !== undefined && restore) {
    const result = restoreBase(baseline, settled.source, restore);
    restored = result.restored;
    settled = repairUntilSettled(result.source);
    fixes.push(...settled.fixes);
    cycles += settled.cycles;
  }
  const final = checkSource(settled.source);

  return {
    source: settled.source,
    repaired: settled.source !== source,
    ok: final.errors === 0,
    counts: { errors: final.errors, warnings: final.warnings, infos: final.infos },
    fixes,
    remaining: mark(final, settled.source),
    cycles,
    languageVersion: LANGUAGE_VERSION,
    ...(baseline === undefined ? {} : { preservation: compareWithBase(baseline, settled.source) }),
    ...(restored ? { restored } : {}),
  };
}

export { applyFixes, MAX_FIX_CYCLES };

// As in checker.entry.ts — reachable without a bound import.
(globalThis as Record<string, unknown>).EMLFixer = {
  fix,
  checkAndFix,
  applyFixes,
  MAX_FIX_CYCLES,
  AUTO_FIXABLE,
  LANGUAGE_VERSION,
};
