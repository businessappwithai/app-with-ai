/**
 * What makes the generated tests complete, held here where it is quick:
 *
 * - the checklist has a line for everything the model declares;
 * - every entity has its own CRUD, rules, flow and workflow files, and a regeneration takes
 *   away the files of an entity the model no longer has;
 * - no case ends early without a word: `if (!field) return;` used to be reported as a pass.
 */
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateApplication } from "../../../pipeline/generate-application";
import { type CoverageModel, coveragePlan } from "../coverage-plan";

const TEMPLATES = join(import.meta.dirname, "../../../../templates/tanstack-start-nestjs/tests");

const field = (name: string, more = {}) => ({
  name,
  required: false,
  unique: false,
  isForeignKey: false,
  type: "string",
  ...more,
});

const nothing: CoverageModel = {
  entities: [],
  foreignKeys: [],
  actions: [],
  graphs: [],
  workflows: [],
  hooks: [],
  machines: [],
  access: [],
  moves: [],
  triggers: [],
  reports: [],
};

describe("the checklist", () => {
  const entity = {
    name: "Paper",
    tableName: "bus_paper",
    locked: false,
    fields: [
      field("title", { required: true, unique: true }),
      field("kind", { enumValues: ["a", "b"], updatable: false }),
      field("score", { type: "decimal", bounds: { min: 0, max: 10 } }),
      field("note", { logic: { readonly: "@kind@=a" } }),
    ],
    computed: ["total"],
    uniqueTogether: [["title", "kind"]],
  };
  const ids = (model: Partial<CoverageModel>) =>
    coveragePlan({ ...nothing, entities: [entity], ...model }).map((item) => item.id);

  it("asks for all four operations, every column and every constraint", () => {
    const plan = ids({});
    for (const what of [
      "operation/create",
      "operation/read",
      "operation/update",
      "operation/delete",
      "column/title",
      "column/kind",
      "column/score",
      "column/total computed",
      "constraint/title required",
      "constraint/title unique",
      "constraint/kind list",
      "constraint/kind fixed",
      "constraint/score min",
      "constraint/score max",
      "constraint/title+kind unique",
      "logic/note readonly",
    ]) {
      expect(plan).toContain(`Paper/${what}`);
    }
    expect(new Set(plan).size).toBe(plan.length);
  });

  it("asks for every rule, workflow, hook, arrow, lock and granted move", () => {
    const tableName = "bus_paper";
    const plan = ids({
      graphs: [{ rule: "grade", tableName, decides: true }],
      workflows: [{ name: "MarkNote", tableName }],
      hooks: [{ tableName, type: "beforeCreate", handler: "stamp", status: "" }],
      machines: [
        { tableName, ends: ["marked"], edges: [{ from: "open", to: "marked", trigger: "mark" }] },
      ],
      access: [{ tableName, operation: "create" }],
      moves: [{ tableName, from: "open", to: "marked" }],
    });
    expect(plan).toEqual(
      expect.arrayContaining([
        "Paper/rule/grade",
        "Paper/workflow/MarkNote",
        "Paper/flow/open -> marked",
        "Paper/flow/marked locks the record",
        "Paper/role/create",
        "Paper/role/open -> marked",
      ])
    );
    expect(plan.some((id) => id.startsWith("Paper/hook/"))).toBe(true);
  });

  it("explains what the model rules out instead of asking for it", () => {
    const plan = coveragePlan({
      ...nothing,
      entities: [{ ...entity, locked: true }],
      graphs: [{ rule: "drawn", tableName: "bus_paper", decides: false }],
    });
    expect(plan.find((item) => item.kind === "rule")?.notTested).toBeDefined();
    expect(plan.some((item) => item.kind === "column")).toBe(false);
  });
});

const model = (second: string) => `%%meta name: Marks
erDiagram
    Paper {
        string id PK
        string title
        string status
    }
    ${second} {
        string id PK
        string name
    }

%%meta name: Paper Flow
%%meta kind: workflow
%%workflow PaperFlow entity: Paper kind: state
stateDiagram-v2
    [*] --> open
    open --> marked : mark
    marked --> [*]

%%meta name: Paper Hooks
%%meta kind: workflow
%%workflow PaperHooks entity: ${second} kind: hook
flowchart TD
    A([Write]) --> B([Done])
    %%hook beforeCreate stamp on ${second}
`;

describe("the files of each entity", () => {
  let app = "";
  const generate = (second: string) =>
    generateApplication({
      sources: model(second),
      projectName: "marks",
      outputDir: app,
      skipCliScaffold: true,
      skipFrontend: true,
      writeManifestFile: false,
    });
  const suites = () => readdir(join(app, "tests/suites"));

  beforeAll(async () => {
    app = await mkdtemp(join(tmpdir(), "per-entity-"));
    await generate("Marker");
  }, 240_000);
  afterAll(() => rm(app, { recursive: true, force: true }));

  it("are written for what the entity has", async () => {
    const files = await suites();
    for (const name of ["paper", "marker"]) {
      expect(files).toContain(`03-crud.${name}.test.ts`);
      expect(files).toContain(`05-rules.${name}.test.ts`);
    }
    expect(files).toContain("35-status-flow.paper.test.ts");
    expect(files).not.toContain("35-status-flow.marker.test.ts");
    expect(files).toContain("36-workflows.marker.test.ts");
    expect(files).toContain("99-coverage.test.ts");
  });

  it("go when the entity goes, and nothing else does", async () => {
    await writeFile(join(app, "tests/suites/36-model-workflows.test.ts"), "// an older generation");
    await writeFile(join(app, "tests/suites/40-our-own.test.ts"), "// written by the project");
    await generate("Reader");
    const files = await suites();
    expect(files.filter((name) => name.includes("marker"))).toEqual([]);
    expect(files).toContain("03-crud.reader.test.ts");
    expect(files).not.toContain("36-model-workflows.test.ts");
    expect(files).toContain("40-our-own.test.ts");
  }, 240_000);
});

describe("a case that cannot run", () => {
  it("says so: it is never a bare return", async () => {
    const silent: string[] = [];
    for (const file of await readdir(TEMPLATES, { recursive: true })) {
      if (!/\.test\.ts\.hbs$/.test(file)) continue;
      const lines = (await readFile(join(TEMPLATES, file), "utf8")).split("\n");
      for (const [index, line] of lines.entries()) {
        // `answers(product)` has printed why, or failed.
        if (!/^\s*(\} else )?if \(.*\) return;/.test(line) || line.includes("await answers("))
          continue;
        if (isInsideCase(lines, index)) silent.push(`${file}:${index + 1} ${line.trim()}`);
      }
      for (const [index, line] of lines.entries()) {
        const before = lines[index - 1] ?? "";
        if (/^\s*return;/.test(line) && /\{$/.test(before.trim()) && isInsideCase(lines, index)) {
          silent.push(`${file}:${index + 1} ${before.trim()} return;`);
        }
      }
    }
    expect(silent).toEqual([]);
  });

  /** Is the nearest function around this line the body of an `it`, read by indentation? */
  function isInsideCase(lines: string[], from: number): boolean {
    let depth = (lines[from] ?? "").search(/\S/);
    for (let index = from - 1; index >= 0; index--) {
      const line = lines[index] ?? "";
      const indent = line.search(/\S/);
      if (indent < 0 || indent >= depth) continue;
      depth = indent;
      if (/^\s*(it\b|\)\()/.test(line)) return true;
      if (/^\s*(export )?(async )?function |=> \{$/.test(line)) return false;
    }
    return false;
  }
});
