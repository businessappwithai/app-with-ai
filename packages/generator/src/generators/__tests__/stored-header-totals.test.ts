/**
 * EML198: a header total is a rollup unless a business rule or workflow reads it.
 */

import { describe, expect, it } from "vitest";
import { check } from "../../../../../common/language/browser/checker.entry";

const model = (extra: string) => `%%meta name: Billing Desk
%%meta version: 1.0.0

erDiagram
    Invoice {
        uuid    id PK
        string  invoice_number UK
        decimal total_amount OPTIONAL
    }
    InvoiceLine {
        uuid    id PK
        uuid    invoice_id FK
        decimal line_total
    }
    Invoice ||--o{ InvoiceLine : "contains"

%%entity InvoiceLine parent: Invoice
${extra}
`;

const flagged = (extra: string) => check(model(extra)).issues.filter((i) => i.code === "EML198");

describe("a stored header total (EML198)", () => {
  it("warns when nothing on the server reads it, and points at the column", () => {
    const [issue] = flagged("");
    expect(issue?.severity).toBe("warning");
    expect(issue?.message).toContain("Invoice.total_amount");
    expect(issue?.lineText?.trim()).toBe("decimal total_amount OPTIONAL");
  });

  it("is answered by a rollup", () => {
    expect(flagged("%%field Invoice.total_amount rollup: sum(InvoiceLine.line_total)")).toEqual([]);
  });

  it("is still raised when only a report reads it", () => {
    const report =
      "%%report totals title: Invoice totals entity: Invoice sql: SELECT total_amount FROM bus_invoice";
    expect(flagged(report)).toHaveLength(1);
  });

  it.each([
    [
      "an action",
      `%%rule invoiceControl on Invoice event: beforeUpdate
%%action nonNegative validation-error when: total_amount < 0 message: An invoice cannot be negative`,
    ],
    [
      "a saga guard",
      `%%workflow largeInvoice entity: Invoice kind: saga trigger: automatic operation: CREATE
%%guard total_amount gt 5000`,
    ],
  ])("is not raised when %s reads it: the rule overrides the rollup", (_name, rule) => {
    expect(flagged(rule)).toEqual([]);
  });

  it("leaves an entity with no line items alone", () => {
    const source = model("").replace("%%entity InvoiceLine parent: Invoice\n", "");
    expect(check(source).issues.filter((i) => i.code === "EML198")).toEqual([]);
  });
});

describe("a report over a rolled-up total (EML197)", () => {
  const rolled = "%%field Invoice.total_amount rollup: sum(InvoiceLine.total_amount)";
  const source = (sql: string) =>
    model(`${rolled}\n%%report totals title: Invoice totals entity: Invoice sql: ${sql}`).replace(
      "decimal line_total",
      "decimal total_amount"
    );
  const reads = (sql: string) => check(source(sql)).issues.filter((i) => i.code === "EML197");

  it("may add up the line column of the same name", () => {
    expect(
      reads(
        "SELECT i.invoice_number, (SELECT SUM(l.total_amount) FROM bus_invoice_line l WHERE l.invoice_id = i.id) AS rolled FROM bus_invoice i"
      )
    ).toEqual([]);
  });

  it("may not read the header's computed column", () => {
    expect(reads("SELECT i.total_amount FROM bus_invoice i")).toHaveLength(1);
  });
});
