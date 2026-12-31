/**
 * What is in the phone app: `mobile: true` on an entity, a report or a dashboard.
 *
 * Off is the default everywhere, so the failures that matter are silent ones: a
 * value nobody reads, a line on an entity that has no window, a dashboard whose
 * tiles are all left out, an administrator's choice lost at the next start, and
 * a request the phone was never meant to make being answered.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import Handlebars from "handlebars";
import { describe, expect, it } from "vitest";
import { checkSource } from "../../../../../common/language/checker";
import {
  isMobileSession,
  MOBILE_SESSION_AGENT,
  mobileMayReach,
} from "../../../templates/tanstack-start-nestjs/backend/src/common/mobile-channel";
import { parseModel } from "../../pipeline/parse-model";
import { buildReportingPack } from "../../reporting/pack";

const TEMPLATES = join(__dirname, "../../../templates");
const read = (path: string) => readFileSync(join(TEMPLATES, path), "utf8");

const model = (directives: string[]) => `%%meta name: Stock
erDiagram
    Shipment {
        string id PK
        string name
        decimal weight
    }
    CargoItem {
        string id PK
        string shipment_id FK
        string name
    }
    Shipment ||--o{ CargoItem : holds
%%entity CargoItem parent: Shipment
%%rbac role:clerk on Shipment.read
${directives.join("\n")}
`;

const report = (name: string, extra = "") =>
  `%%report ${name} title: ${name} title entity: Shipment chart: bar x: name y: total ${extra} sql: SELECT name, SUM(weight) AS total FROM bus_shipment GROUP BY 1`;

const found = (source: string) =>
  checkSource(source)
    .issues.filter((issue) => /^EML16[678]$/.test(issue.code))
    .map((issue) => `${issue.code} ${issue.severity}`);

describe("the model says what starts in the phone app", () => {
  it("is off until an entity says true", () => {
    const entities = (lines: string[]) =>
      parseModel(model(lines)).entities.map((e) => [e.name, e.mobile ?? false]);
    expect(entities([])).toEqual([
      ["Shipment", false],
      ["CargoItem", false],
    ]);
    expect(entities(["%%entity Shipment mobile: true"])[0]).toEqual(["Shipment", true]);
    expect(entities(["%%entity Shipment mobile: false"])[0]).toEqual(["Shipment", false]);
  });

  it("puts an authored report with its chart, and a dashboard, in the pack as on; what is derived stays off", () => {
    const parsed = parseModel(
      model([
        report("on", "mobile: true"),
        report("off"),
        "%%dashboard board title: Board role: clerk reports: on, off mobile: true",
      ])
    );
    const pack = buildReportingPack(parsed, { projectName: "stock", databaseName: "stock" });
    const on = (list: Array<{ name: string; mobile?: boolean }>) =>
      list.filter((item) => item.mobile === true).map((item) => item.name);
    expect(on(pack.reports)).toEqual(["on title"]);
    expect(on(pack.charts)).toEqual(["on title"]);
    expect(on(pack.dashboards)).toEqual(["Board"]);
    expect(pack.reports.length).toBeGreaterThan(2);
  });

  it("reports a value that is neither, a line item, and a dashboard with hidden tiles", () => {
    expect(found(model(["%%entity Shipment mobile: true"]))).toEqual([]);
    expect(found(model(["  %%entity Shipment mobile: phone"]))).toEqual(["EML166 error"]);
    expect(found(model([report("r", "mobile: maybe")]))).toEqual(["EML166 error"]);
    expect(found(model(["%%entity CargoItem mobile: true"]))).toEqual(["EML167 warning"]);
    expect(
      found(model([report("r"), "%%dashboard d title: D role: clerk reports: r mobile: true"]))
    ).toEqual(["EML168 warning"]);
  });
});

describe("the seed keeps an administrator's choice", () => {
  const seed = read("common/seeds/sys-dictionary.ts.hbs");

  it("reads the choices before it empties the windows, and writes what the model said beside them", () => {
    expect(seed.indexOf("const phoneChoices")).toBeGreaterThan(0);
    expect(seed.indexOf("const phoneChoices")).toBeLessThan(seed.indexOf("TRUNCATE sys_field"));
    const lines = /is_mobile: phoneChoices[\s\S]*?is_mobile_declared: .*\n/.exec(seed)?.[0] ?? "";
    const render = (mobile?: boolean) =>
      Handlebars.compile(lines)({ tableName: "bus_shipment", mobile }).replace(/\s+/g, " ").trim();
    expect(render(true)).toBe(
      "is_mobile: phoneChoices.get('bus_shipment') ?? true, is_mobile_declared: true,"
    );
    expect(render()).toBe(
      "is_mobile: phoneChoices.get('bus_shipment') ?? false, is_mobile_declared: false,"
    );
  });
});

describe("a phone's session", () => {
  it("is known by what was stored when it was opened", () => {
    expect(isMobileSession({ session: { userAgent: MOBILE_SESSION_AGENT } })).toBe(true);
    expect(isMobileSession({ session: { userAgent: "Mozilla/5.0" } })).toBe(false);
    expect(isMobileSession(null)).toBe(false);
  });

  it("reaches the phone app's routes and no others", () => {
    const allowed: Array<[string, string]> = [
      ["GET", "/api/me"],
      ["GET", "/api/me/permissions"],
      ["GET", "/api/sys/tables?prefix=bus_&limit=500"],
      ["GET", "/api/bus/bus_shipment?limit=20"],
      ["GET", "/api/bus/bus_shipment/meta"],
      ["GET", "/api/bus/bus_shipment/fields/form"],
      ["GET", "/api/bus/bus_shipment/6f1c-1"],
      ["GET", "/api/bus/bus_shipment/6f1c-1/actions"],
      ["POST", "/api/bus/bus_shipment"],
      ["PATCH", "/api/bus/bus_shipment/6f1c-1"],
      ["POST", "/api/bus/bus_shipment/6f1c-1/transition"],
    ];
    for (const [method, url] of allowed) expect(mobileMayReach(method, url), url).toBe(true);
    const refused: Array<[string, string]> = [
      ["DELETE", "/api/bus/bus_shipment/6f1c-1"],
      ["PUT", "/api/bus/bus_shipment/6f1c-1"],
      ["GET", "/api/bus/bus_shipment/6f1c-1/history"],
      ["GET", "/api/bus/manual"],
      ["GET", "/api/bus/manual.pdf"],
      ["PATCH", "/api/sys/windows/1"],
      ["GET", "/api/sys/users"],
      ["GET", "/api/rules"],
      ["POST", "/api/mcp"],
      ["GET", "/api/sys/reports"],
      ["GET", "/api/bus/../sys/users"],
    ];
    for (const [method, url] of refused) expect(mobileMayReach(method, url), url).toBe(false);
  });

  it("is asked before the administrator's bypass, and refused by a code the catalogue names", () => {
    const service = read(
      "tanstack-start-nestjs/backend/src/modules/auth/capability.service.ts.hbs"
    );
    const decide = service.slice(service.indexOf("async decide("));
    expect(decide.indexOf("capabilities.mobile")).toBeGreaterThan(0);
    expect(decide.indexOf("capabilities.mobile")).toBeLessThan(
      decide.indexOf("capabilities.isMaster")
    );
    expect(read("tanstack-start-nestjs/backend/src/common/errors/catalogue.ts")).toContain(
      "NOT_ON_MOBILE:"
    );
  });
});
