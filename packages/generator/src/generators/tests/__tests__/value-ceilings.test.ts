import { describe, expect, it } from "vitest";
import { buildActionDecisionTable, parseRuleActions } from "../../../rules";
import { BunE2ETestGenerator } from "../bun-e2e.generator";

/**
 * The suites invent numbers. crm's `validation-error when: discount_percent > 40`
 * refuses every update to a record the factory gave 56, so a Quote CRUD run failed
 * for a random share of records. The ceiling is read off the compiled rule instead.
 */
function ceilingsFor(when: string) {
  const [action] = parseRuleActions(
    `%%action cap validation-error when: ${when} message: too much`
  );
  const jdmContent = JSON.stringify(buildActionDecisionTable("quote_cap", [action!]));
  const generator = new BunE2ETestGenerator({
    projectName: "t",
    projectVersion: "1",
    projectDescription: "",
    port: 1,
    frontendPort: 2,
    compiledRules: [
      {
        name: "quote_cap",
        tableName: "bus_quote",
        entity: "Quote",
        event: "beforeUpdate",
        operation: "UPDATE",
        priority: 1,
        jdmContent,
      },
    ],
  });
  const entities = [
    {
      name: "Quote",
      tableName: "bus_quote",
      attributes: [{ name: "discount_percent", columnName: "discount_percent" }],
    },
  ];
  const result = (
    generator as unknown as {
      withValueCeilings(e: unknown[]): Array<{ attributes: Array<{ maxValue?: number }> }>;
    }
  ).withValueCeilings(entities);
  return result[0]!.attributes[0]!.maxValue;
}

function refusalsFor(...whens: string[]) {
  const actions = whens.flatMap((when, index) =>
    parseRuleActions(`%%action r${index} validation-error when: ${when} message: no`)
  );
  const generator = new BunE2ETestGenerator({
    projectName: "t",
    projectVersion: "1",
    projectDescription: "",
    port: 1,
    frontendPort: 2,
    compiledRules: [
      {
        name: "r",
        tableName: "bus_payment",
        entity: "Payment",
        event: "beforeCreate",
        operation: "CREATE",
        priority: 1,
        jdmContent: JSON.stringify(buildActionDecisionTable("r", actions)),
      },
    ],
  });
  return (
    generator as unknown as {
      refusals(): Array<{ tableName: string; operation: string; when: string }>;
    }
  ).refusals();
}

describe("refusing conditions handed to the factory", () => {
  it("lists every validation-error condition with its table", () => {
    expect(refusalsFor("amount > balance_before", "amount <= 0")).toEqual([
      { tableName: "bus_payment", operation: "CREATE", when: "amount > balance_before" },
      { tableName: "bus_payment", operation: "CREATE", when: "amount <= 0" },
    ]);
  });

  it("keeps arithmetic and `today` conditions as written, for the factory to evaluate", () => {
    expect(refusalsFor("line_amount != quantity * unit_price", "due_on >= today")).toEqual([
      {
        tableName: "bus_payment",
        operation: "CREATE",
        when: "line_amount != quantity * unit_price",
      },
      { tableName: "bus_payment", operation: "CREATE", when: "due_on >= today" },
    ]);
  });

  it("leaves out an unconditional row, which refuses everything and says nothing about values", () => {
    expect(refusalsFor("true")).toEqual([]);
  });
});

describe("value ceilings from refusing rules", () => {
  it("keeps a value at or below a `>` bound", () => {
    expect(ceilingsFor("discount_percent > 40")).toBe(40);
  });

  it("keeps a value strictly below a `>=` bound", () => {
    expect(ceilingsFor("discount_percent >= 40")).toBeCloseTo(39.99, 5);
  });

  it("claims no ceiling for a condition it cannot read", () => {
    expect(ceilingsFor('status == "withdrawn" and discount_percent > 40')).toBeUndefined();
  });
});

describe("declared %%field bounds", () => {
  it("reach the suites' metadata, and a rule's ceiling still wins when lower", async () => {
    const { mkdtemp, readFile } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const { MermaidParser } = await import("../../../parsers/mermaid.parser");
    const source = [
      "erDiagram",
      "  AssayRun {",
      "    uuid id PK",
      "    decimal z_prime",
      "    integer replicates",
      "  }",
      "%%field AssayRun.z_prime min: -10",
      "%%field AssayRun.z_prime max: 1",
      "%%field AssayRun.replicates min: 0",
    ].join("\n");
    const parsed = new MermaidParser().parse(source);
    const generator = new BunE2ETestGenerator({
      projectName: "t",
      projectVersion: "1",
      projectDescription: "",
      port: 1,
      frontendPort: 2,
    });
    const out = await mkdtemp(path.join(tmpdir(), "bounds-"));
    await generator.generate(parsed.entities, parsed.relationships, out);
    const entities = await readFile(path.join(out, "tests/harness/entities.ts"), "utf8");
    expect(entities).toMatch(/name: "z_prime"[\s\S]*?minValue: -10,\s*maxValue: 1,/);
    // min: 0 is falsy and must still be written.
    expect(entities).toMatch(/name: "replicates"[\s\S]*?minValue: 0,/);
  });
});

describe("declared %%field updatable: false", () => {
  /*
   * `PATIENT.medical_record_number updatable: false` was the first text column, so every
   * suite that stamps a marker into `firstTextField` on update — CRUD's PATCH and PUT, the
   * optimistic-locking cases, rule scope, the write benchmark — was refused with 400 "is not
   * updateable" by an API doing what the model asked.
   */
  it("reaches the suites' metadata, and no update picker chooses the column", async () => {
    const { mkdtemp, readFile } = await import("node:fs/promises");
    const { tmpdir } = await import("node:os");
    const path = await import("node:path");
    const { MermaidParser } = await import("../../../parsers/mermaid.parser");
    const source = [
      "erDiagram",
      "  Patient {",
      "    uuid id PK",
      "    string medical_record_number",
      "    string full_name",
      "    integer registration_sequence",
      "    integer visit_count",
      "  }",
      "%%field Patient.medical_record_number updatable: false",
      "%%field Patient.registration_sequence updatable: false",
    ].join("\n");
    const parsed = new MermaidParser().parse(source);
    const generator = new BunE2ETestGenerator({
      projectName: "t",
      projectVersion: "1",
      projectDescription: "",
      port: 1,
      frontendPort: 2,
    });
    const out = await mkdtemp(path.join(tmpdir(), "updatable-"));
    await generator.generate(parsed.entities, parsed.relationships, out);
    const file = path.join(out, "tests/harness/entities.ts");
    const text = await readFile(file, "utf8");
    expect(text).toMatch(/name: "medical_record_number"[\s\S]*?updatable: false,\s*\}/);
    expect(text).not.toMatch(/name: "full_name"[^}]*updatable/);

    // The generated harness is run, not read: vitest will not load a module outside the
    // project, so a Bun child imports it and reports what each picker chose.
    const { spawnSync } = await import("node:child_process");
    const probe = `
      const h = await import(${JSON.stringify(file)});
      const p = h.getEntity("Patient");
      console.log(JSON.stringify({
        text: h.firstTextField(p)?.name,
        numeric: h.firstUnruledNumericField(p)?.name,
        writable: h.writableFields(p).map((f) => f.name),
      }));`;
    const run = spawnSync("bun", ["-e", probe], { encoding: "utf8" });
    expect(run.status, run.stderr).toBe(0);
    const chosen = JSON.parse(run.stdout.trim().split("\n").pop()!) as {
      text?: string;
      numeric?: string;
      writable: string[];
    };
    expect(chosen.text).toBe("full_name");
    expect(chosen.numeric).toBe("visit_count");
    // Still written on create: the factory has to fill it once.
    expect(chosen.writable).toContain("medical_record_number");
  });
});

describe("dates the factory invents", () => {
  /*
   * A birth date was sent with a time of day. The column kept the day, and read back in
   * India it was more than 24 hours from what was sent, so Patient's update case failed
   * for about a quarter of the dates.
   */
  it("are a day alone for a birth date", async () => {
    const { readFile } = await import("node:fs/promises");
    const path = await import("node:path");
    const factory = await readFile(
      path.join(
        import.meta.dirname,
        "../../../../templates/tanstack-start-nestjs/tests/harness/factory.ts.hbs"
      ),
      "utf8"
    );
    expect(factory).toMatch(/\[\/birth\|dob\/i, \(\) => [^\n]*toISOString\(\)\.slice\(0, 10\)\]/);
  });
});
