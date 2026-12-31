/**
 * Regression: a rule that compares two dates refused nothing in the NestJS application.
 *
 * `when: due_on < loaned_on` is the rule every model with two dates writes. zen has no
 * order for text, so it was never a match; the browser's evaluator orders them, but took an
 * empty date for the earliest one. Both give one answer now. Found by running an application a language model wrote from llms.txt.
 */

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { ZenEngine as ZenEngineClass } from "@gorules/zen-engine";
import { describe, expect, it } from "vitest";
import ts from "typescript";
// @ts-expect-error a plain JS module of the browser stack
import { evaluate } from "../../../templates/wasm/server/lib/expr.js";
// @ts-expect-error a plain JS module of the browser stack
import { evaluateRules } from "../../../templates/wasm/server/lib/rules.js";

const { ZenEngine } = createRequire(join(import.meta.dirname, "../../../../core/package.json"))(
  "@gorules/zen-engine"
) as { ZenEngine: typeof ZenEngineClass };

const template = readFileSync(
  join(
    import.meta.dirname,
    "../../../templates/tanstack-start-nestjs/backend/src/modules/rules/rules-engine.service.ts.hbs"
  ),
  "utf8"
);
const source = template.match(/\/\/ <compare-dates>([\s\S]*?)\/\/ <\/compare-dates>/)?.[1] ?? "";
const compareDates = new Function(
  `${ts.transpile(source.replace("export function", "function"), { target: ts.ScriptTarget.ES2022 })}; return compareDates;`
)() as (expression: string) => string;

const input = template.match(/export function asZenInput[\s\S]*?\n}/)?.[0] ?? "";
const asZenInput = new Function(
  `${ts.transpile(input.replace("export function", "function"), { target: ts.ScriptTarget.ES2022 })}; return asZenInput;`
)() as (record: Record<string, unknown>) => Record<string, unknown>;

const inZen = async (when: string, record: Record<string, unknown>): Promise<boolean> => {
  const answer = await new ZenEngine().createDecision(tableOf(when)).evaluate(asZenInput(record));
  return (answer.result as unknown[]).length > 0;
};

function tableOf(when: string, asked = compareDates(when)) {
  return {
    nodes: [
      { id: "in", type: "inputNode", name: "in" },
      {
        id: "t",
        type: "decisionTableNode",
        name: "t",
        content: {
          hitPolicy: "collect",
          inputs: [{ id: "i", name: "when" }],
          outputs: [{ id: "o", name: "action", field: "action" }],
          rules: [{ _id: "1", i: asked, o: "'prevent'" }],
        },
      },
      { id: "out", type: "outputNode", name: "out" },
    ],
    edges: [
      { id: "1", sourceId: "in", targetId: "t" },
      { id: "2", sourceId: "t", targetId: "out" },
    ],
  };
}

const day = (text: string | null) => ({ due_on: text, loaned_on: "2026-12-20" });

describe("a rule that compares two dates", () => {
  it.each([
    ["due_on < loaned_on", day("2026-12-10"), true],
    ["due_on < loaned_on", day("2026-12-30"), false],
    ["due_on < loaned_on", day("2026-12-20T00:00:00.000Z"), false],
    ["due_on <= loaned_on", day("2026-12-20T00:00:00.000Z"), true],
    ["due_on < loaned_on", day(null), false],
    ['due_on < "2026-12-15"', day("2026-12-10"), true],
    ['status == "open" and due_on < loaned_on', { ...day("2026-12-10"), status: "open" }, true],
    ['status == "open" and due_on < loaned_on', { ...day("2026-12-10"), status: "shut" }, false],
    ["on_hand <= reorder_level", { on_hand: 9, reorder_level: 10 }, true],
    ["on_hand <= reorder_level", { on_hand: 11, reorder_level: 10 }, false],
    ["net + tax > gross", { net: 5, tax: 6, gross: 10 }, true],
    ["gross > net + tax", { net: 5, tax: 6, gross: 10 }, false],
  ] as const)("%s", async (when, record, expected) => {
    expect(await inZen(when, record)).toBe(expected);
    expect(Boolean(evaluate(when, record))).toBe(expected);
  });

  it("is no match in zen until it is rewritten (the premise)", async () => {
    expect(compareDates("due_on < loaned_on")).not.toBe("due_on < loaned_on");
    expect(compareDates("message == 'a < b'")).toBe("message == 'a < b'");
  });

  it.each([
    ["due_on < today", { due_on: "2020-01-01" }, true],
    ["due_on < today", { due_on: "2999-01-01" }, false],
    ["starts_at < now", { starts_at: "2020-01-01T10:00:00.000Z" }, true],
    ["starts_at >= now", { starts_at: "2020-01-01T10:00:00.000Z" }, false],
    ["due_on < today", { due_on: null }, false],
    // As a browser's date-and-time box sends it: no seconds, no zone.
    ["starts_at < now", { starts_at: "2999-12-31T09:00" }, false],
    ["starts_at > now", { starts_at: "2999-12-31T09:00" }, true],
    ["starts_at < now", { starts_at: "2020-12-31T09:00" }, true],
  ] as const)("knows today and now: %s", async (when, record, expected) => {
    expect(await inZen(when, record)).toBe(expected);
    const rules = [{ name: "r", jdm_content: tableOf(when, when) }];
    expect((await evaluateRules(rules, record)).violations.length > 0).toBe(expected);
  });
});
