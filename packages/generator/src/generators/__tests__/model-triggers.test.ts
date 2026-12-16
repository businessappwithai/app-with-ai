/**
 * `%%trigger` → the generated application's schedules and webhooks.
 *
 * The checker refuses a schedule `parseCron` cannot read (EML680) and the
 * generated scheduler runs what `cronMatches` says, so the two readings must be
 * one: `templates/common/cron.ts` is a byte copy of `common/language/cron.ts`.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { cronMatches, parseCron } from "../../../../../common/language/cron";
import { compileTriggers } from "../../triggers";

const ROOT = join(import.meta.dirname, "../../../../..");

function schedule(expression: string) {
  const parsed = parseCron(expression);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.schedule;
}

describe("cron", () => {
  it("is one reading: the generated backend's copy is byte-identical", () => {
    expect(readFileSync(join(ROOT, "packages/generator/templates/common/cron.ts"), "utf8")).toBe(
      readFileSync(join(ROOT, "common/language/cron.ts"), "utf8")
    );
  });

  it("matches steps, ranges, lists and names", () => {
    const every15 = schedule("*/15 * * * *");
    expect(cronMatches(every15, new Date(2026, 11, 16, 4, 30))).toBe(true);
    expect(cronMatches(every15, new Date(2026, 11, 16, 4, 31))).toBe(false);

    const mondays = schedule("0 7 * * mon");
    expect(cronMatches(mondays, new Date(2026, 11, 14, 7, 0))).toBe(true); // a Monday
    expect(cronMatches(mondays, new Date(2026, 11, 15, 7, 0))).toBe(false);

    const workHours = schedule("0 9-17/4 * jan-mar,dec 1-5");
    expect(cronMatches(workHours, new Date(2026, 11, 16, 13, 0))).toBe(true);
    expect(cronMatches(workHours, new Date(2026, 11, 16, 11, 0))).toBe(false);
  });

  it("matches either day field when both are restricted, as classic cron does", () => {
    const s = schedule("0 0 1 * 0"); // the 1st, or any Sunday
    expect(cronMatches(s, new Date(2026, 11, 1, 0, 0))).toBe(true); // Tuesday the 1st
    expect(cronMatches(s, new Date(2026, 11, 13, 0, 0))).toBe(true); // a Sunday
    expect(cronMatches(s, new Date(2026, 11, 14, 0, 0))).toBe(false);
    expect(cronMatches(schedule("0 0 * * 7"), new Date(2026, 11, 13, 0, 0))).toBe(true);
  });

  it("refuses what it cannot read, saying why", () => {
    for (const bad of ["* * * *", "61 * * * *", "0 25 * * *", "*/0 * * * *", "5-1 * * * *", "0 0 * foo *"]) {
      const parsed = parseCron(bad);
      expect(parsed.ok, bad).toBe(false);
      if (!parsed.ok) expect(parsed.error.length).toBeGreaterThan(10);
    }
  });
});

describe("compileTriggers", () => {
  it("compiles cron and webhook triggers, and drops message triggers", () => {
    const source = readFileSync(join(ROOT, "common/language/examples/crm.eml.mmd"), "utf8");
    const triggers = compileTriggers(source, ["Lead", "Opportunity", "Quote", "SupportCase", "Contract"]);
    expect(triggers.map((t) => `${t.kind} ${t.spec} ${t.handler}`)).toEqual([
      "webhook marketing ingestInboundLead",
      "cron 0 7 * * 1 recycleStaleLeads",
      "cron 0 7 * * * nudgeStalledOpportunities",
      "cron 0 6 * * * expireStaleQuotes",
      "cron */15 * * * * checkSlaBreaches",
      "webhook helpdesk ingestInboundCase",
      "cron 0 8 * * * openRenewalWindows",
      "webhook billing markContractActive",
    ]);
    // The CRM's billing trigger was a `message:` one until EML682 said what that means: nothing
    // subscribes to a broker. It is a webhook now, so the example checks with no notes; the drop
    // is held here on its own.
    const dropped = compileTriggers(
      [
        "%%trigger message:billing.invoice.paid -> markContractActive on Contract",
        "%%trigger webhook:billing -> markContractActive on Contract",
      ].join("\n"),
      ["Contract"]
    );
    expect(dropped.map((t) => `${t.kind} ${t.spec} ${t.handler}`)).toEqual([
      "webhook billing markContractActive",
    ]);
  });

  it("drops what would break the build, and warns", () => {
    const warnings: string[] = [];
    const triggers = compileTriggers(
      [
        "%%trigger cron:99 * * * * -> bad on Lead",
        "%%trigger webhook:Has Space -> bad2 on Lead",
        "%%trigger webhook:pay -> one on Lead",
        "%%trigger webhook:pay -> two on Lead",
        "%%trigger cron:0 1 * * * -> ghost on Missing",
        "%% prose that mentions %%trigger cron:0 1 * * * -> prose on Lead",
      ].join("\n"),
      ["Lead"],
      (message) => warnings.push(message)
    );
    expect(triggers.map((t) => t.handler)).toEqual(["one"]);
    expect(warnings).toHaveLength(4);
  });
});
