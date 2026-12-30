/**
 * A generated application calls everything what `i18n/<language>/dictionary.json`
 * calls it, never what the dictionary row's own `name` says.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { moveLabel } from "../../../../../common/language/state-field";
import { pluralLabel as screenPlural } from "../../../templates/tanstack-start-nestjs/frontend/src/lib/plural-label";
import { pluralLabel, stateLabel } from "../../i18n/catalogue";

const ROOT = join(import.meta.dirname, "../../..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf-8");
const front = (path: string) => read(`templates/tanstack-start-nestjs/frontend/src/${path}`);

describe("labels come from the i18n files", () => {
  it("the generator and the application read the dictionary with one module", () => {
    expect(read("templates/common/i18n-catalogue.ts")).toBe(read("src/i18n/catalogue.ts"));
  });

  it("the file's plural is the screen's", () => {
    for (const label of ["Party", "Address", "Analysis", "Goods", "ASSET ENTRY", "CAPA", "Tax"]) {
      expect(pluralLabel(label)).toBe(screenPlural(label));
    }
  });

  it("the file's word for a status is the button's", () => {
    for (const state of ["closed_won", "QUALIFICATION", "In Review", "on-hold", "x"]) {
      expect(stateLabel(state)).toBe(moveLabel(undefined, state));
    }
  });

  // Each reads dictionary rows and hands them to a screen.
  it.each([
    ["hooks/use-entities.ts", "localizeField"],
    ["hooks/use-bus-entity-level.ts", "localizeField"],
    ["hooks/use-dictionary-windows.ts", "labels.name"],
    ["components/layout/sidebar.tsx.hbs", "localizeDashboard"],
    ["routes/dashboard.tsx", "localizeDashboard"],
    ["components/admin/record-actions.tsx", "stateKey"],
    ["components/admin/lifecycle-badge.tsx", "stateKey"],
    ["components/reports/ReportPrintModal.tsx", "labels.name"],
    ["routes/admin/access-controls.tsx", "labels.name"],
    ["routes/admin/categories.tsx", "labels.name"],
  ])("%s names what it reads by key", (path, call) => {
    expect(front(path)).toContain(call);
  });

  it("no address is made from a label", () => {
    expect(front("hooks/use-bus-entity-level.ts")).toContain(
      'baseRoutePath: `/${entityName.replace(/_/g, "-")}`'
    );
    expect(front("routes/admin/reports.tsx")).not.toMatch(/slugifyWindowName\(/);
  });

  it("the images carry the files and compose mounts the project's own", () => {
    const at = "templates/tanstack-start-nestjs/";
    expect(read(`${at}Dockerfile.hbs`)).toContain("/app/i18n ./i18n");
    expect(read(`${at}backend/Dockerfile.hbs`)).toContain("/app/i18n ./i18n");
    const compose = read(`${at}docker-compose.yml.hbs`);
    expect(compose.match(/- \.\/i18n:\/app\/i18n$/gm)).toHaveLength(2);
    // The test suites compare them with what is served, and never write them.
    expect(compose.match(/- \.\/i18n:\/app\/i18n:ro$/gm)).toHaveLength(1);
    expect(read(`${at}compile.ts`)).toContain('"i18n"');
  });
});

describe("an English ending is only ever put on English", () => {
  it("leaves a translated label as it is", () => {
    document.documentElement.lang = "zh";
    expect(screenPlural("窗口")).toBe("窗口");
    document.documentElement.lang = "en";
    expect(screenPlural("Window")).toBe("Windows");
  });
});
