/**
 * A rule editor once saved a column's check as quoted text, which never
 * matches. EML288 finds it in a model and the fixer gives the check back.
 */
import { describe, expect, it } from "vitest";
import { repairQuotedChecks } from "../../../../../common/language/quoted-check";

const line = (cell: string, field = "status") =>
  `    %%jdm-graph ${JSON.stringify({
    nodes: [
      {
        type: "decisionTableNode",
        name: "T",
        content: { inputs: [{ id: "a", field }], rules: [{ a: cell, o: "'prevent'" }] },
      },
    ],
  })}`;

describe("a check saved as quoted text", () => {
  it("is found and unquoted, keeping the indent and the outcome cells", () => {
    const repaired = repairQuotedChecks(line("'status == null'"));
    expect(repaired.found).toEqual([{ table: "T", field: "status", check: "status == null" }]);
    expect(repaired.line).toBe(line("status == null"));
  });

  it.each(["status == null", "'open'", "'other == null'", ""])("leaves %s alone", (cell) => {
    expect(repairQuotedChecks(line(cell))).toEqual({ line: line(cell), found: [] });
  });

  it("leaves a line it cannot read", () => {
    expect(repairQuotedChecks("%%jdm-graph {nope}").found).toEqual([]);
  });
});
