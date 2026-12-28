/**
 * Send to another person, and the Pending tab.
 *
 * `?awaiting=me` used to be written as filters on `assigned_to`, which the
 * dictionary does not list, so BusService.assertQueryable refused every one with
 * a 400 and "Waiting for me" never listed anything. It is a condition the server
 * composes now. Generated suite 34 drives it; this holds the pieces a generated
 * application needs, because nothing scans those directories.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const PACKAGE = join(import.meta.dirname, "../../..");
const generator = (file: string) =>
  readFileSync(join(PACKAGE, "src/generators/tanstack-start-nestjs", file), "utf8");
const template = (file: string) =>
  readFileSync(join(PACKAGE, "templates/tanstack-start-nestjs", file), "utf8");
const transitions = template("backend/src/modules/bus/transition.service.ts.hbs");
const sends = template("backend/src/modules/bus/record-send.service.ts.hbs");

describe("sending a record", () => {
  it("is written into every application: table, service and button", () => {
    expect(generator("nestjs-backend.generator.ts")).toContain('"record_sends"');
    expect(generator("nestjs-backend.generator.ts")).toContain("record-send.service");
    expect(generator("tanstack-start-frontend.generator.ts")).toContain("record-send.tsx");
  });

  it("asks for read access on every route, and judges the recipient again", () => {
    const guard = template("backend/src/modules/auth/guards/entity-access.guard.ts.hbs");
    expect(guard).toMatch(/send/);
    const send = sends.slice(sends.indexOf("async send("));
    expect(send).toContain("await this.people(tableName");
  });

  it("never lists or sends a record in its last status", () => {
    const pending = transitions.slice(transitions.indexOf("async awaitingCondition("));
    expect(pending).toContain("lifecycle.terminal");
    expect(sends).toContain("isLocked(lifecycle");
  });

  it("composes the Pending list as a condition, never as filters the dictionary refuses", () => {
    const controller = template("backend/src/modules/bus/bus.controller.ts.hbs");
    expect(controller).toContain("this.transitions.awaitingCondition(");
    expect(controller).not.toContain("awaitingFilters");
  });
});
