/**
 * Send and Pending in the browser (`--standalone`) stack, over its own routes and a
 * real PGlite: the same answers the NestJS stack's suite `34-record-sends` holds
 * that one to.
 */

import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const FIXTURE = join(import.meta.dirname, "fixtures/exercise-record-sends.ts");

const report = JSON.parse(
  execFileSync("bun", [FIXTURE], {
    encoding: "utf-8",
    timeout: 120_000,
    env: { ...process.env, BUN_OPTIONS: "" },
  })
    .trim()
    .split("\n")
    .pop() ?? ""
);

describe("sending a record in the browser stack", () => {
  it("offers everybody else who may open it, and the roles that do", () => {
    expect(report.people).toEqual(["Ada", "Hana", "Noor"]);
    expect(report.roles).toEqual([
      { key: "admin", name: "Admin", people: 1 },
      { key: "head_nurse", name: "Head Nurse", people: 1 },
      { key: "nurse", name: "Nurse", people: 1 },
    ]);
    expect(report.searched).toEqual(["Noor"]);
  });

  it("refuses a send to nobody, to both, to oneself, to who cannot open it, or of a closed record", () => {
    expect(report.refused).toEqual({
      nobody: 400,
      both: 400,
      self: 400,
      cannotOpen: 400,
      roleCannotOpen: 400,
      longNote: 400,
      closed: 409,
      senderCannotOpen: 403,
    });
  });

  it("puts it on the recipient's Pending list, with who sent it and the note", () => {
    expect(report.before).toEqual({ head: ["waiting"], nia: [] });
    expect([report.sent, report.toRole]).toEqual([201, 201]);
    expect(report.after).toEqual({ nia: ["waiting"], noor: ["draft", "waiting"] });
    expect(report.why).toEqual([{ from: "Nia", role: null, note: "Please check" }]);
  });

  it("ends a send to a role for everybody with the first who is done", () => {
    expect(report.roleDone).toEqual({ done: 1 });
    expect(report.afterRoleDone).toEqual({ nia: [], noor: ["draft"] });
  });

  it("lists only what was sent for a table with no flow", () => {
    expect(report.noteSent).toBe(201);
    expect(report.notes).toEqual({ paul: ["plain"], noor: [] });
  });

  it("ends when the recipient moves the record, and a closed record is never pending", () => {
    expect(report.moved).toEqual({ status: 200, pending: [] });
    expect(report.sendsOpen).toBe(0);
  });
});
