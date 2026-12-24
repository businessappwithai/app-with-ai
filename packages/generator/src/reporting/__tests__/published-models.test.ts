/**
 * Every published model builds a reporting pack.
 *
 * `buildReportingPack` refuses a pack whose items share a name, because the reporting platform upserts by
 * name and would collapse them into one row. The checker holds a dashboard's *name* to be unique (EML297)
 * but not its title, so two hand-written dashboards both called "Rooms and capacity" checked clean and
 * only failed when the whole stack was generated. This builds the pack for each published model so the
 * next collision fails here, in seconds, rather than in the pack job against a database.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseModel } from "../../pipeline/parse-model";
import { tableNameFor } from "../../naming/tables";
import { buildReportingPack } from "../pack";

const ROOT = resolve(__dirname, "../../../../..");

const PUBLISHED = [
  "common/language/examples/crm.eml.mmd",
  "common/language/examples/car-wash-management-system.eml.mmd",
  "common/language/examples/dance-studio.eml.mmd",
  "common/language/examples/drug-discovery.eml.mmd",
  "common/language/examples/airport-management-system.eml.mmd",
  "common/language/examples/shipping-management-system.eml.mmd",
  "common/language/examples/manufacturing-cloud-management.eml.mmd",
  "common/language/examples/investment-planning-wealth-management-system.eml.mmd",
  "common/language/examples/hospital-management-system.eml.mmd",
  "common/language/examples/education-management-system.eml.mmd",
  "common/language/examples/unified-education-management-system.eml.mmd",
  "common/language/examples/enterprise-sales-crm.eml.mmd",
  "common/language/examples/enterprise-service-management-system.eml.mmd",
  "common/language/examples/construction-enterprise-management.eml.mmd",
];

describe("the published models' reporting packs", () => {
  for (const file of PUBLISHED) {
    it(`${file} builds, with every dashboard and report named once`, () => {
      const model = parseModel(readFileSync(resolve(ROOT, file), "utf8"));
      const pack = buildReportingPack(model, {
        projectName: "published",
        name: "Published",
        description: "A published model",
      });
      const titles = pack.dashboards.map((d) => d.name);
      expect(new Set(titles).size).toBe(titles.length);
    });

    /* A report that counts empty values names its columns as `WHERE <column> IS NULL`, and the
       checker does not read SQL. Hospital's "How complete …" reports went on counting
       `doctor_id` after the key became `id`, and answered 500 on the reporting platform. */
    it(`${file} reports count empty values only in columns their table has`, () => {
      const model = parseModel(readFileSync(resolve(ROOT, file), "utf8"));
      const columns = new Map(
        model.entities.map((e) => [tableNameFor(e), new Set(e.attributes.map((a) => a.name))])
      );
      const missing: string[] = [];
      let checked = 0;
      for (const report of model.reports ?? []) {
        for (const part of report.sql.split(/UNION ALL/i)) {
          const table = part.match(/FROM\s+(bus_\w+)\s+WHERE/i)?.[1];
          const own = table && !/\bJOIN\b/i.test(part) ? columns.get(table) : undefined;
          if (!own) continue;
          checked += 1;
          for (const [, column] of part.matchAll(/WHERE\s+(\w+)\s+IS\s+NULL/gi)) {
            if (column && !own.has(column) && column !== "deleted_at") {
              missing.push(`${report.name}: ${table}.${column}`);
            }
          }
        }
      }
      const countsEmpty = /FILTER\s*\(\s*WHERE\s+\w+\s+IS\s+NULL/i;
      const counts = (model.reports ?? []).some((r) => countsEmpty.test(r.sql));
      if (counts) expect(checked).toBeGreaterThan(0);
      expect(missing).toEqual([]);
    });

    /* The dictionary is what the platform's entity ingest is told the model says about each
       table: the words, the display columns and the closed vocabularies a database cannot know. */
    it(`${file} carries a dictionary that states what the model says, table by table`, () => {
      const model = parseModel(readFileSync(resolve(ROOT, file), "utf8"));
      const options = {
        projectName: "published",
        name: "Published",
        description: "A published model",
      };
      const pack = buildReportingPack(model, options);
      const { tables } = pack.dictionary;

      // One table per entity, named as the application names it, and nothing twice.
      expect(tables.map((t) => t.table)).toEqual(model.entities.map((e) => tableNameFor(e)));

      // Plain data, and the same every time: the zip and the browser build serialise it.
      expect(JSON.parse(JSON.stringify(pack.dictionary))).toEqual(pack.dictionary);
      expect(buildReportingPack(model, options).dictionary).toEqual(pack.dictionary);

      for (const entity of model.entities) {
        const spec = tables.find((t) => t.table === tableNameFor(entity));
        expect(spec).toBeDefined();
        if (!spec) continue;
        const attributes = new Map(entity.attributes.map((a) => [a.name, a]));

        // Only columns the entity declares, never its key, an audit column or a computed one.
        for (const column of spec.columns) {
          const attribute = attributes.get(column.name);
          expect(attribute, `${spec.table}.${column.name}`).toBeDefined();
          expect(column.name).not.toBe(entity.primaryKey);
          expect(column.label.length).toBeGreaterThan(0);

          // The model's own words, trimmed — absent rather than invented when there are none.
          const help = attribute?.description?.trim();
          expect(column.description).toBe(help || undefined);

          // A closed vocabulary is the model's: its %%enum, or on the state field the lifecycle.
          const declared =
            attribute?.enumValues ??
            model.enums.find((en) => en.name === attribute?.enumRef)?.values ??
            [];
          if (declared.length > 0) {
            expect(column.enumValues, `${spec.table}.${column.name}`).toBeDefined();
            for (const value of declared) {
              // `final` is the lifecycle's own word: no record of a drawn flow can hold it.
              if (column.isState && value === "final") continue;
              expect(column.enumValues).toContain(value);
            }
            if (!column.isState) expect(column.enumValues).toEqual(declared);
          } else if (!column.isState) {
            expect(column.enumValues).toBeUndefined();
          }
        }

        // Display columns are columns of the table, and `isDisplay` says the same thing.
        const names = new Set(spec.columns.map((c) => c.name));
        for (const name of spec.displayColumns) expect(names.has(name)).toBe(true);
        expect(
          spec.columns
            .filter((c) => c.isDisplay)
            .map((c) => c.name)
            .sort()
        ).toEqual([...spec.displayColumns].sort());
        expect(spec.columns.filter((c) => c.isState).length).toBeLessThanOrEqual(1);

        // The form order is a sequence with no repeats.
        const order = spec.columns.map((c) => c.order);
        expect(new Set(order).size).toBe(order.length);
        expect([...order].sort((a, b) => a - b)).toEqual(order);

        expect(spec.description).toBe(
          entity.description?.trim() ? entity.description.trim().replace(/\s+/g, " ") : undefined
        );
      }
    });
  }

  it("the CRM's opportunity stage lists the stages the model declares", () => {
    const model = parseModel(
      readFileSync(resolve(ROOT, "common/language/examples/crm.eml.mmd"), "utf8")
    );
    const pack = buildReportingPack(model, { projectName: "crm", name: "CRM", description: "d" });
    const opportunity = pack.dictionary.tables.find((t) => t.table === "bus_opportunity");
    const stage = opportunity?.columns.find((c) => c.name === "stage");
    expect(stage?.isState).toBe(true);
    expect(stage?.enumValues).toEqual(
      expect.arrayContaining([
        "prospecting",
        "qualification",
        "needs_analysis",
        "proposal",
        "negotiation",
        "closed_won",
        "closed_lost",
      ])
    );
    expect(opportunity?.displayColumns).toEqual(["name"]);
  });
});
