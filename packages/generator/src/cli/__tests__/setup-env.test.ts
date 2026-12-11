/**
 * Regression: `appwithai generate --database-url … --run` set the database up from
 * the wrong settings. Found testing the hospital model on 2026-12-11.
 * Log: docs/qa-reports/qa-findings-log-hospital-2026-12-11.md
 *
 * `createdb <project name>` connected over the local socket as the shell's user
 * ("role root does not exist") and named a database the application never uses.
 * And with the generated backend now letting the process environment win over its
 * .env, the setup has to hand migrate and seed the application's own .env, or the
 * caller's DATABASE_URL (the modelling tool's) would be migrated instead.
 */

import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createDbTarget, readEnvFile } from "../setup-env";

describe("createDbTarget", () => {
  it("creates the database the URL names, on its server, as its user", () => {
    const t = createDbTarget("postgresql://hospital:s%40cret@db.local:5433/hospital", "hospital_mgmt");
    expect(t.name).toBe("hospital");
    expect(t.args).toEqual(["--host", "db.local", "--port", "5433", "--username", "hospital"]);
    expect(t.env).toEqual({ PGPASSWORD: "s@cret" });
    expect(t.args.join(" ")).not.toContain("cret");
  });

  it("falls back to the project name with no usable URL", () => {
    expect(createDbTarget(undefined, "crm")).toEqual({ name: "crm", args: [], env: {} });
    expect(createDbTarget("./pgdata", "crm").name).toBe("crm");
  });
});

describe("readEnvFile", () => {
  it("reads KEY=value lines, unquoting values and skipping comments", async () => {
    const dir = await mkdtemp(join(tmpdir(), "setup-env-"));
    const file = join(dir, ".env");
    await writeFile(
      file,
      '# comment\nPORT=4001\nDATABASE_URL="postgresql://a:b@h:5432/d"\nexport LOG_LEVEL=info # note\nEMPTY=\n'
    );
    expect(await readEnvFile(file)).toEqual({
      PORT: "4001",
      DATABASE_URL: "postgresql://a:b@h:5432/d",
      LOG_LEVEL: "info",
      EMPTY: "",
    });
    expect(await readEnvFile(join(dir, "missing"))).toEqual({});
  });
});
