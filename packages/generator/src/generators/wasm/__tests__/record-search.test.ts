/**
 * A record with no name of its own is shown as its parents' names ("Ada Lovelace — Maths"), and
 * a search looked only at its own text columns: it had none, so every search listed every record,
 * and in a list too long to show whole such a record could not be chosen.
 */

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const FIXTURE = join(import.meta.dirname, "fixtures/exercise-record-search.ts");
const BACKEND = join(
  import.meta.dirname,
  "../../../../templates/tanstack-start-nestjs/backend/src"
);

describe("searching for a record by the name it is shown by", () => {
  it("finds it in the browser stack by its parents, and by nothing else of theirs", () => {
    const out = execFileSync("bun", [FIXTURE], {
      encoding: "utf-8",
      timeout: 120_000,
      env: { ...process.env, BUN_OPTIONS: "" },
    });
    expect(JSON.parse(out.trim().split("\n").pop() ?? "")).toEqual({
      wholeName: 1,
      parent: 1,
      parentWhole: 1,
      either: 1,
      both: 2,
      notShown: 0,
      nobody: 0,
    });
  });

  // What the condition finds is held by every generated 03-crud suite, on a real database.
  it("is asked for by the API's list, which the MCP server and the forms use too", () => {
    const bus = readFileSync(join(BACKEND, "modules/bus/bus.service.ts.hbs"), "utf8");
    expect(bus).toContain("searchNames = await this.nameSearch(this.getTableName(entity), 2)");
    const database = readFileSync(join(BACKEND, "database/database.service.ts.hbs"), "utf8");
    expect(database).toContain("...(names ? [names] : [])");
  });
});
