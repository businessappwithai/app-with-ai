/**
 * Regression: no seeded record could be saved in the browser.
 *
 * The business-data seed wrote a URL column like any text column, so the CRM's
 * Account.website held "Website 3". The record form draws a URL column as an
 * `<input type="url">`, and the browser refuses to submit a form holding one
 * that is not an address: pressing Save on a seeded account changed nothing and
 * sent nothing, until someone happened to retype the website. Found editing an
 * account inside the chat assistant's conversation.
 *
 * What is held: a URL column is seeded with an absolute address.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import Handlebars from "handlebars";
import { describe, expect, it } from "vitest";
import { TemplateLoader } from "../loader";

const templates = join(import.meta.dirname, "../../../templates");
new TemplateLoader(templates);

const context = {
  now: "test",
  fkOverrides: [],
  entities: [
    {
      name: "Account",
      className: "Account",
      displayName: "Account",
      tableName: "bus_account",
      primaryKey: "id",
      attributes: [
        { name: "name", columnName: "name", type: "string" },
        { name: "website", columnName: "website", type: "url" },
      ],
    },
  ],
};

describe("seeded URL columns", () => {
  const source = readFileSync(join(templates, "common/seeds/business-data.ts.hbs"), "utf8");
  const output = Handlebars.compile(source, { noEscape: true })(context) as string;

  it("holds an address a type=url input accepts", () => {
    const values = [...output.matchAll(/website: '([^']*)'/g)].map((m) => m[1] ?? "");
    expect(values.length).toBeGreaterThan(0);
    for (const value of values) expect(() => new URL(value)).not.toThrow();
  });

  it("leaves a text column as it was", () => {
    expect(output).not.toMatch(/name: 'https:/);
  });
});
