/**
 * Regression: a record a person had saved once could never be saved from its form again.
 *
 * A read serves, beside a record's columns, values no column holds: its display label (`_label`)
 * and the names of who created and last changed it (`_created_by_name`, `_updated_by_name`, the
 * latter only once a person has changed it). The record form hands back everything it was given,
 * and `create` / `update` stripped `_label` alone, so the second save of any record answered 500:
 * `column "_updated_by_name" of relation "bus_account" does not exist`. Found editing an account
 * inside the chat assistant's conversation, the second time.
 *
 * What is held: both writes drop every served (`_`-prefixed) key, and the helper does exactly that.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(
  join(
    import.meta.dirname,
    "../../../templates/tanstack-start-nestjs/backend/src/modules/bus/bus.service.ts.hbs"
  ),
  "utf8"
);

function helper(): (data: Record<string, unknown>) => Record<string, unknown> {
  const match = source.match(
    /export function withoutServedValues\(data: Record<string, any>\): Record<string, any> \{\n([\s\S]*?)\n\}/
  );
  if (!match?.[1]) throw new Error("withoutServedValues is not in bus.service.ts.hbs");
  return new Function("data", match[1]) as (
    data: Record<string, unknown>
  ) => Record<string, unknown>;
}

describe("served values are not stored", () => {
  it("drops every served key and keeps every column", () => {
    const record = {
      id: "a",
      name: "Account 3",
      phone: "555-0100",
      updated_by: "u1",
      _label: "Account 3",
      _created_by_name: null,
      _updated_by_name: "Administrator",
    };
    expect(helper()(record)).toEqual({
      id: "a",
      name: "Account 3",
      phone: "555-0100",
      updated_by: "u1",
    });
  });

  it("is what both create and update write from", () => {
    const create = source.slice(
      source.indexOf("  async create("),
      source.indexOf("  async update(")
    );
    const update = source.slice(source.indexOf("  async update("));
    expect(create).toContain("withoutServedValues(data)");
    expect(update.slice(0, 2000)).toContain("withoutServedValues(data)");
    expect(source).not.toMatch(/const \{ _label: _servedLabel, \.\.\.served \} = data;/);
  });
});
