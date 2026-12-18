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
  }
});
