/**
 * Dictionary → EML → the same dictionary.
 *
 * The generated backend's model sync (`modules/model-sync/dictionary-block.ts`)
 * writes what an administrator set — field properties, tabs, roles and
 * settings, and which windows are on the phone — back into the model as the directive lines that state it. That is
 * only worth anything if the next generation from that model gives back the
 * same dictionary, so this test plays both halves on the hospital model: the
 * dictionary the generator derives, rendered as a block, the document re-read,
 * and the dictionary derived again.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { readApplicationDirectives } from "../../../../../common/language/dictionary-directives";
import type { Entity, Relationship } from "../../../../core/src/types/entity.types";
import {
  applyDictionaryBlock,
  BLOCK_START,
  type DictionarySnapshot,
} from "../../../templates/tanstack-start-nestjs/backend/src/modules/model-sync/dictionary-block";
import { tableNameFor } from "../../naming/tables";
import { MermaidParser } from "../../parsers/mermaid.parser";
import { DictionaryGenerator } from "../dictionary.generator";

const ROOT = join(import.meta.dirname, "../../../../..");
const MODEL = join(ROOT, "common/language/examples/hospital-management-system.eml.mmd");

/** The dictionary columns field properties write, per layer. */
const COLUMN_TARGETS = ["default_value", "value_min", "value_max", "field_length", "is_updateable"];
const FIELD_TARGETS = [
  "obscure_type",
  "is_encrypted",
  "num_lines",
  "display_length",
  "is_displayed_grid",
  "sort_no",
  "is_heading",
  "is_field_only",
  "is_active",
];
const MANAGED = new Set([
  "id",
  "version",
  "created_by",
  "updated_by",
  "created_at",
  "updated_at",
  "deleted_at",
  "is_active",
]);

function derive(source: string) {
  const parsed = new MermaidParser().parse(source);
  const context = new DictionaryGenerator({ randomizeFieldOrder: false }).generateDictionaryContext(
    parsed.entities as Entity[],
    parsed.relationships as Relationship[]
  );
  const tables = new Map<string, string>(context.sysTables.map((t) => [t._tempId, t.table_name]));
  const ownTab = new Map<string, string>(
    context.sysTabs.filter((t) => t.tab_level === 0).map((t) => [t._tableRef, t._tempId])
  );
  const application = readApplicationDirectives(source);

  const snapshot: DictionarySnapshot = {
    mobile: (parsed.entities as Entity[]).filter((e) => e.mobile).map((e) => tableNameFor(e)),
    columns: context.sysColumns.map((column) => ({
      table: tables.get(column._tableRef) as string,
      column: column.column_name,
      columnRow: column,
      fieldRow: context.sysFields.find(
        (f) => f._columnRef === column._tempId && f._tabRef === ownTab.get(column._tableRef)
      ),
    })),
    tabs: (parsed.entities as Entity[])
      .filter((entity) => entity.tab)
      .map((entity) => ({
        table: tableNameFor(entity),
        order_by_clause: entity.tab?.order ?? null,
        where_clause: entity.tab?.where ?? null,
        is_read_only: entity.tab?.readOnly === true,
        is_insert_record: entity.tab?.insert !== false,
      })),
    roles: [...application.roles.entries()].map(([key, settings]) => ({
      role_key: key,
      description: settings.help ?? `Declared by %%rbac as ${key}`,
      is_master_role: settings.master === true,
    })),
    config: { ...application.config },
  };
  return { snapshot, application };
}

/** What the dictionary says, in a form two derivations can be compared by. */
function facts(snapshot: DictionarySnapshot) {
  const columns: Record<string, Record<string, unknown>> = {};
  for (const column of snapshot.columns) {
    if (MANAGED.has(column.column)) continue;
    const values: Record<string, unknown> = {};
    for (const key of COLUMN_TARGETS) values[key] = column.columnRow[key] ?? null;
    for (const key of FIELD_TARGETS) values[key] = column.fieldRow?.[key] ?? null;
    columns[`${column.table}.${column.column}`] = values;
  }
  const tabs = Object.fromEntries(
    snapshot.tabs.map((tab) => [tab.table, { ...tab, table: undefined }])
  );
  const roles = Object.fromEntries(
    snapshot.roles.map((role) => [role.role_key, [role.description, role.is_master_role]])
  );
  return {
    columns,
    tabs,
    roles,
    config: snapshot.config,
    mobile: [...(snapshot.mobile ?? [])].sort(),
  };
}

describe("the model sync writes the dictionary back as EML", () => {
  const source = readFileSync(MODEL, "utf8");
  const before = derive(source);
  let rewritten = "";
  let after: ReturnType<typeof derive>;
  beforeAll(() => {
    rewritten = applyDictionaryBlock(source, before.snapshot);
    after = derive(rewritten);
  });

  it("the field-properties module is one reading: the backend's copy is byte-identical", () => {
    const copy =
      "packages/generator/templates/tanstack-start-nestjs/backend/src/common/field-properties.ts";
    expect(readFileSync(join(ROOT, copy), "utf8")).toBe(
      readFileSync(join(ROOT, "common/language/field-properties.ts"), "utf8")
    );
  });

  it("states what the model declared, in one block", () => {
    expect(rewritten).toContain(BLOCK_START);
    expect(rewritten).toContain("%%field PATIENT.abha_number obscure: A04");
    expect(rewritten).toContain("%%field INVOICE_LINE.quantity min: 0");
    expect(rewritten).toContain("%%tab AUDIT_EVENT readOnly: true");
    expect(rewritten).toContain("%%tab ADMISSION where: status=notEquals:CANCELLED");
    expect(rewritten).toContain("%%config AUDIT_READS: true");
    expect(rewritten).toMatch(/%%role billing_clerk help: Raises invoices/);
  });

  it("re-reads to the same dictionary", () => {
    expect(facts(after.snapshot)).toEqual(facts(before.snapshot));
  });

  it("leaves everything else in place, and is idempotent", () => {
    expect(applyDictionaryBlock(rewritten, after.snapshot)).toBe(rewritten);
    const untouched = (text: string) =>
      text
        .split("\n")
        .filter((line) => !/^\s*%%(tab|role|config)\b/.test(line))
        .filter((line) => !/^\s*%%entity\s+\w+\s+mobile:/.test(line))
        .filter(
          (line) =>
            !/^\s*%%field\s+\S+\s+(default|min|max|length|updatable|obscure|encrypted|lines|width|grid|sort|heading|labelless|active):/.test(
              line
            )
        )
        .filter((line) => !line.startsWith("%% ---- "))
        .filter((line) => line.trim() !== "");
    expect(untouched(rewritten)).toEqual(untouched(source));
  });

  it("carries an administrator's change into the next generation", () => {
    const changed: DictionarySnapshot = structuredClone(before.snapshot);
    const fee = changed.columns.find(
      (c) => c.table === "bus_invoice_line" && c.column === "unit_price"
    );
    expect(fee).toBeDefined();
    if (fee) fee.columnRow = { ...fee.columnRow, value_max: "100000", default_value: "250" };
    changed.config.CHAT_ONLY_MODE = "true";
    expect(changed.mobile).toContain("bus_patient");
    expect(changed.mobile).not.toContain("bus_invoice");
    changed.mobile = [...(changed.mobile ?? []).filter((t) => t !== "bus_patient"), "bus_invoice"];
    const next = derive(applyDictionaryBlock(source, changed));
    const unitPrice = next.snapshot.columns.find(
      (c) => c.table === "bus_invoice_line" && c.column === "unit_price"
    );
    expect(unitPrice?.columnRow).toMatchObject({
      value_max: "100000",
      default_value: "250",
      value_min: "0",
    });
    expect(next.snapshot.config.CHAT_ONLY_MODE).toBe("true");
    expect(next.snapshot.mobile).toContain("bus_invoice");
    expect(next.snapshot.mobile).not.toContain("bus_patient");
  });
});
