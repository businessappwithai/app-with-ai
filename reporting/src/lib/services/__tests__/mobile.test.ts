import { describe, expect, test } from "bun:test";
import {
  DummyDriver,
  Kysely,
  PostgresAdapter,
  PostgresIntrospector,
  PostgresQueryCompiler,
} from "kysely";
import { administrator } from "@/lib/agent/__tests__/roles";
import type { Database } from "@/lib/db/kysely-db";
import { searchableKinds } from "../catalog";
import { catalogFiltersFrom, catalogWhere, readMobile, visibleToCaller } from "../mobile";

const db = new Kysely<Database>({
  dialect: {
    createAdapter: () => new PostgresAdapter(),
    createDriver: () => new DummyDriver(),
    createIntrospector: (k) => new PostgresIntrospector(k),
    createQueryCompiler: () => new PostgresQueryCompiler(),
  },
});

const person = { actor: administrator };
const phone = { actor: { ...administrator, channel: "mobile" as const } };

const compiled = (call: typeof person | typeof phone, request: Parameters<typeof catalogWhere>[1]) => {
  const { sql, parameters } = db
    .selectFrom("report_definitions")
    .select("id")
    .where(catalogWhere(call, request))
    .compile();
  return { where: sql.slice(sql.indexOf("where ") + 6), parameters: [...parameters] };
};

describe("the phone app's switch", () => {
  test("the phone lists only what is switched on, whatever it asks for", () => {
    for (const request of [{}, { mobile: false }, { mobile: true }]) {
      expect(compiled(phone, request)).toEqual({ where: "is_mobile = $1", parameters: [true] });
    }
  });

  test("a person lists everything, or either side of the switch, searched as text", () => {
    expect(compiled(person, {}).where).toBe("TRUE");
    expect(compiled(person, { mobile: false })).toEqual({ where: "is_mobile = $1", parameters: [false] });
    const { where, parameters } = compiled(person, { mobile: true, q: " 50%_ " });
    expect(where).toBe("is_mobile = $1 AND (name ILIKE $2 OR description ILIKE $3)");
    expect(parameters).toEqual([true, "%50\\%\\_%", "%50\\%\\_%"]);
  });

  test("one that is off is not there for the phone, and is for everybody else", () => {
    const off = { id: "r", is_mobile: false };
    expect(visibleToCaller(person, off, "Report not found")).toBe(off);
    expect(() => visibleToCaller(phone, off, "Report not found")).toThrow("Report not found");
    expect(() => visibleToCaller(person, undefined, "Report not found")).toThrow("Report not found");
    expect(visibleToCaller(phone, { ...off, is_mobile: true }, "")).toEqual({ id: "r", is_mobile: true });
  });

  test("saved queries are never searched from the phone", () => {
    expect(searchableKinds(administrator)).toContain("query");
    expect(searchableKinds(phone.actor)).toEqual(["report", "chart", "dashboard"]);
  });

  test("reads the switch from a body and the filters from an address", () => {
    expect(readMobile({ isPublic: true })).toBeUndefined();
    expect(readMobile(null)).toBeUndefined();
    expect(readMobile({ isMobile: false })).toBe(false);
    expect(() => readMobile({ isMobile: "yes" })).toThrow("isMobile must be true or false");
    expect(catalogFiltersFrom(new URLSearchParams("q=bed&mobile=true"))).toEqual({ q: "bed", mobile: true });
    expect(catalogFiltersFrom(new URLSearchParams("mobile=maybe"))).toEqual({});
  });
});
