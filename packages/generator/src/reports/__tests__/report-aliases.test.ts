/**
 * EML308: a report names its own columns, never an entity's.
 */

import { describe, expect, it } from "vitest";
import { check } from "../../../../../common/language/browser/checker.entry";
import { reportOutputs } from "../../../../../common/language/report-aliases";

const names = (sql: string) => reportOutputs(sql).map((o) => o.name);

describe("the names a report's result columns get", () => {
  it.each([
    [
      "SELECT status, c.reference, amount::text FROM bus_claim c",
      ["status", "reference", "amount"],
    ],
    [
      "SELECT COALESCE(status::text, '(unset)') AS claim_status, COUNT(*) AS claims FROM bus_claim",
      ["claim_status", "claims"],
    ],
    ["SELECT COUNT(*) total, CASE WHEN a THEN 1 END bucket FROM bus_claim", ["total", "bucket"]],
    [
      "SELECT DISTINCT ON (c.id) c.id AS claim_id, (SELECT SUM(x) FROM bus_line) FROM bus_claim c",
      ["claim_id", ""],
    ],
    ["SELECT *, c.* FROM bus_claim c", ["*", "*"]],
    ["SELECT status IS DISTINCT FROM 'open' AS not_open FROM bus_claim", ["not_open"]],
    [
      "WITH q AS (SELECT status FROM bus_claim) SELECT status AS claim_status FROM q UNION ALL SELECT 'x' FROM q",
      ["claim_status"],
    ],
  ])("reads %s", (sql, expected) => {
    expect(names(sql)).toEqual(expected);
  });
});

const model = (sql: string) => `%%meta name: Claims Desk
%%meta version: 1.0.0

erDiagram
    Claim {
        uuid    id PK
        string  reference UK
        string  status
    }

%%report claims title: Claims entity: Claim sql: ${sql}
`;

const warned = (sql: string) => check(model(sql)).issues.filter((i) => i.code === "EML308");

describe("a report that reuses an entity's column name (EML308)", () => {
  it("is warned about, with the names", () => {
    const [issue] = warned("SELECT reference, status AS claim_status FROM bus_claim");
    expect(issue?.severity).toBe("warning");
    expect(issue?.message).toContain('"reference"');
    expect(issue?.message).not.toContain("claim_status");
  });

  it("covers an alias, a managed column and a star", () => {
    expect(warned("SELECT COUNT(*) AS status FROM bus_claim")).toHaveLength(1);
    expect(warned("SELECT created_at FROM bus_claim")).toHaveLength(1);
    expect(warned("SELECT * FROM bus_claim")).toHaveLength(1);
  });

  it("is answered by names of the report's own", () => {
    expect(
      warned("SELECT reference AS claim_reference, status AS claim_status FROM bus_claim")
    ).toEqual([]);
  });
});
