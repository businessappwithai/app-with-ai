import { describe, expect, test } from "bun:test";
import { writeRefusal, writesAllowed } from "../record-writes";

const external = { name: "Purchasing", agent_writes: "none" as const, is_generated_application: false };

describe("which data sources may be written", () => {
  test("a generated application's database never is, whatever agent_writes says", () => {
    for (const mode of ["none", "insert_update", "all"] as const) {
      for (const op of ["insert", "update", "delete"] as const) {
        const refusal = writeRefusal(
          { name: "CRM", agent_writes: mode, is_generated_application: true },
          op
        );
        expect(refusal).toContain("generated application");
        expect(refusal).toContain("/api/mcp");
      }
    }
  });

  test("an external source is off until an administrator turns it on", () => {
    expect(writeRefusal(external, "insert")).toContain("off");
    expect(writeRefusal({ ...external, agent_writes: undefined }, "insert")).toContain("off");
  });

  test("insert_update allows inserts and updates, and not deletes", () => {
    const source = { ...external, agent_writes: "insert_update" as const };
    expect(writesAllowed(source, "insert")).toBe(true);
    expect(writesAllowed(source, "update")).toBe(true);
    expect(writeRefusal(source, "delete")).toContain("not deletes");
  });

  test("all allows deletes too", () => {
    expect(writesAllowed({ ...external, agent_writes: "all" }, "delete")).toBe(true);
  });
});
