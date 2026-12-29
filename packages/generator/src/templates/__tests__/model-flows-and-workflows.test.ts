/**
 * What the generated suites 35 (every arrow of every status flow) and 36 (every workflow, rule
 * action and hook) found when they first ran on the published models, held here where it is quick:
 *
 * - a rule whose message has an apostrophe refused nothing: zen has no escape inside a string, so
 *   `'the paper\'s maximum'` did not parse and the engine dropped the row without a word;
 * - a flow that draws its own `reopen` was given a second one, and neither could be pressed;
 * - `beforeQuery` and `afterQuery` hooks were generated, registered and never called;
 * - a record a workflow opened kept the phase "draft" whatever state it was opened in;
 * - the second of two computed columns read the first as it was before the write;
 * - a rule's `transform` of a status wrote it as a plain column, past the flow;
 * - and models whose workflow could never succeed checked clean (EML273, EML514, EML517);
 * - and the suites' own fresh records, which a model's workflow could move on before a test began.
 */

import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ZenEngine as ZenEngineClass } from "@gorules/zen-engine";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkSource } from "../../../../../common/language/checker";
import { generateApplication } from "../../pipeline/generate-application";
import { parseModel } from "../../pipeline/parse-model";
import { zenLiteral } from "../../rules/index";
// @ts-expect-error a plain JS module of the browser stack
import { movesFrom as browserMovesFrom } from "../../../templates/wasm/server/lib/lifecycle.js";

const { ZenEngine } = createRequire(join(import.meta.dirname, "../../../../core/package.json"))(
  "@gorules/zen-engine"
) as { ZenEngine: typeof ZenEngineClass };

const model = (step: string, extra = "") => `%%meta name: Marks
erDiagram
    Paper {
        string id PK
        string title
        string status
        decimal score OPTIONAL
        decimal max_score
        datetime marked_at OPTIONAL
    }
    Note {
        string id PK
        string paper_id FK
        string subject
        string status
    }
    Paper ||--o{ Note : has

%%meta name: Marking
%%meta kind: rules
%%rule marking on Paper event: beforeUpdate priority: 10
flowchart TD
    A([Mark]) --> B([Done])
    %%action tooHigh validation-error when: score > max_score message: A score cannot exceed the paper's maximum.
    %%action stamp transform when: true field: title value: the examiner's copy
${extra}
%%meta name: Paper Flow
%%meta kind: workflow
%%workflow PaperFlow entity: Paper kind: state
stateDiagram-v2
    [*] --> open
    open --> marked : mark
    marked --> open : reopen
    marked --> [*]

%%meta name: Mark Note
%%meta kind: workflow
%%workflow MarkNote entity: Paper kind: saga trigger: automatic operation: UPDATE status: marked
flowchart TD
    A([Marked]) --> B[Write a note] --> C([Done])
    ${step}

%%meta name: Paper Hooks
%%meta kind: workflow
%%workflow PaperHooks entity: Paper kind: hook
flowchart TD
    A([Read]) --> B([Done])
    %%hook beforeQuery scopeToOwnPapers on Paper
    %%hook afterQuery hideDrafts on Paper
`;

const GOOD = `%%step B CreateEntity entity: Note as: noteId fields: {"paper_id":"id","subject":"Marked"}`;
const codes = (source: string) => checkSource(source).issues.map((issue) => issue.code);

let out = "";
const read = (path: string) => readFileSync(join(out, path), "utf8");

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), "model-flows-"));
  await generateApplication({
    sources: model(GOOD),
    projectName: "marks",
    outputDir: out,
    skipCliScaffold: true,
    skipFrontend: true,
    writeManifestFile: false,
  });
}, 240_000);

afterAll(() => {
  if (out) rmSync(out, { recursive: true, force: true });
});

describe("a rule with an apostrophe in its words", () => {
  const rule = () => {
    const found = parseModel(model(GOOD)).rules.find((candidate) => candidate.name === "marking");
    if (!found) throw new Error("the model's rule was not compiled");
    return JSON.parse(found.jdmContent);
  };

  it("still refuses, in the model's words", async () => {
    const answer = await new ZenEngine()
      .createDecision(rule())
      .evaluate({ score: 12, max_score: 10 });
    const rows = answer.result as Array<{ action: string; message: string }>;
    expect(rows.find((row) => row.action === "prevent")?.message).toBe(
      "A score cannot exceed the paper's maximum."
    );
  });

  it("still writes a value, apostrophe and all", async () => {
    const answer = await new ZenEngine()
      .createDecision(rule())
      .evaluate({ score: 1, max_score: 10 });
    const row = (answer.result as Array<{ transformData?: string }>).find((r) => r.transformData);
    expect(JSON.parse(row?.transformData ?? "{}")).toEqual({ title: "the examiner's copy" });
  });

  it.each(["plain", "it's", 'say "no"', `it's "no"`])(
    "quotes %s so that zen reads it",
    async (text) => {
      const answer = await new ZenEngine()
        .createDecision({
          nodes: [
            { id: "i", type: "inputNode", name: "i" },
            {
              id: "x",
              type: "expressionNode",
              name: "x",
              content: { expressions: [{ id: "1", key: "v", value: zenLiteral(text) }] },
            },
            { id: "o", type: "outputNode", name: "o" },
          ],
          edges: [
            { id: "1", sourceId: "i", targetId: "x" },
            { id: "2", sourceId: "x", targetId: "o" },
          ],
        } as never)
        .evaluate({});
      // With both marks in the text the apostrophe becomes a typographic one.
      expect((answer.result as { v: string }).v.replace("’", "'")).toBe(text);
    }
  );
});

describe("a flow that draws its own reopen", () => {
  it("has one, in both stacks", async () => {
    const copy = join(import.meta.dirname, `.generated-flow-${process.pid}.ts`);
    copyFileSync(join(out, "backend/src/common/lifecycle.ts"), copy);
    try {
      const generated = await import(/* @vite-ignore */ copy);
      const lifecycle = generated.lifecycleOf("bus_paper");
      const moves = generated.movesFrom(lifecycle, "marked");
      expect(moves).toEqual([expect.objectContaining({ to: "open", kind: "move" })]);
      expect(generated.findMove(lifecycle, "marked", { event: "reopen" })?.to).toBe("open");
      expect(browserMovesFrom(lifecycle, "marked")).toEqual(moves);
    } finally {
      rmSync(copy, { force: true });
    }
  });
});

describe("the generated backend", () => {
  it("calls the query hooks, and says when any hook ran", () => {
    const hooks = read("backend/src/modules/hooks/hooks.ts");
    expect(hooks).toContain("['beforeList', 'beforeQuery']");
    expect(hooks).toContain("['afterQuery', 'afterList']");
    expect(hooks).toContain("event('hooks.executed'");
    expect(read("backend/src/modules/bus/bus.service.ts")).toContain(
      "executeBeforeListHooks(entity,"
    );
  });

  it("opens a workflow's record in its phase, and counts a workflow's write as a version", () => {
    const service = read("backend/src/modules/workflow/workflow.service.ts");
    expect(service).toContain(
      "values.doc_status = flow.hasMachine ? phaseOf(flow, values[flow.column])"
    );
    expect(service).toContain("version: sql`COALESCE(version, 0) + 1`");
  });

  it("says why a rule's workflow failed, and retries that workflow alone", () => {
    const service = read("backend/src/modules/workflow/workflow.service.ts");
    const byName = service.slice(service.indexOf("async triggerByWorkflowName("));
    expect(byName.slice(0, byName.indexOf("private async executeBpmn("))).toContain(
      "error_details:"
    );
    const retry = service.slice(service.indexOf("async retry("));
    expect(retry).toContain("this.triggerByWorkflowName(");
    expect(retry).not.toContain("runLocalWorkflows(");
  });

  it("computes from what is stored, and moves a status along the flow", () => {
    const service = read("backend/src/modules/rules/rules.service.ts");
    expect(service).toContain("{ ...data, ...((stored as Record<string, unknown>) ?? {}) }");
    expect(service).toContain("this.workflowService.writeState(");
  });
});

describe("the generated suites", () => {
  it("are handed every workflow, rule action and hook of the model", () => {
    for (const suite of ["35-status-flows-complete", "36-model-workflows"]) {
      expect(existsSync(join(out, `tests/suites/${suite}.test.ts`)), suite).toBe(true);
    }
    const harness = read("tests/harness/model.ts");
    expect(harness).toContain('"MarkNote"');
    expect(harness).toContain('"scopeToOwnPapers"');
    expect(harness).toContain("A score cannot exceed the paper's maximum.");
  });
});

describe("a model whose workflow could never succeed", () => {
  it("checks clean when it can", () => {
    const found = codes(model(GOOD));
    for (const code of ["EML273", "EML514", "EML517"]) expect(found).not.toContain(code);
  });

  it("EML514: a step that leaves out any required column, not only a reference", () => {
    expect(codes(model('%%step B CreateEntity entity: Note fields: {"paper_id":"id"}'))).toContain(
      "EML514"
    );
  });

  it("EML273: a Decision on a rule that is only drawn", () => {
    const drawn = `
%%meta name: Grade
%%meta kind: rules
%%rule grading on Paper event: beforeUpdate priority: 20
flowchart TD
    A([Grade]) --> B{score > 5?}
    B -->|Yes| C([Pass])
    B -->|No| D([Fail])
`;
    expect(codes(model("%%step B Decision rule: grading publish: grade", drawn))).toContain(
      "EML273"
    );
    expect(codes(model("%%step B Decision rule: marking publish: action"))).not.toContain("EML273");
  });

  it("EML518: a value the column's list does not have", () => {
    const listed = `
%%enum NoteKind: remark, question
%%field Note.subject enum: NoteKind
`;
    const step = (subject: string) =>
      `%%step B CreateEntity entity: Note fields: {"paper_id":"id","subject":"${subject}"}`;
    expect(codes(model(step("shout"), listed))).toContain("EML518");
    expect(codes(model(step("remark"), listed))).not.toContain("EML518");
    // A column of the paper is a reference, not a value.
    expect(codes(model(step("title"), listed))).not.toContain("EML518");
  });

  it("EML519: a reference filled with the id of something else", () => {
    const other = (value: string) =>
      model(`%%step B CreateEntity entity: Note fields: {"paper_id":"${value}","subject":"x"}`)
        .replace(
          "        decimal score OPTIONAL",
          "        string topic_id FK\n        decimal score OPTIONAL"
        )
        .replace(
          "    Note {",
          "    Topic {\n        string id PK\n        string name\n    }\n    Note {"
        );
    expect(codes(other("topic_id"))).toContain("EML519");
    expect(codes(other("id"))).not.toContain("EML519");
  });

  it("EML520: a rule that reads a column of another entity", () => {
    const rule = (when: string) => `
%%meta name: Reads
%%meta kind: rules
%%rule reads on Note event: beforeUpdate priority: 20
flowchart TD
    A([Note]) --> B([Done])
    %%action no validation-error when: ${when} message: Not this one.
`;
    expect(codes(model(GOOD, rule("max_score < 1")))).toContain("EML520");
    expect(codes(model(GOOD, rule('subject == "max_score" and created_at != null')))).not.toContain(
      "EML520"
    );
  });

  it("EML517: a rule of a create that waits for a later state", () => {
    const early = (when: string) => `
%%meta name: Early
%%meta kind: rules
%%rule early on Paper event: beforeCreate priority: 20
flowchart TD
    A([New]) --> B([Done])
    %%action needsScore validation-error when: ${when} message: A marked paper needs a score.
`;
    expect(codes(model(GOOD, early('status == "marked" and score == null')))).toContain("EML517");
    expect(codes(model(GOOD, early("marked_at != null and score == null")))).toContain("EML517");
    expect(codes(model(GOOD, early("score == null")))).not.toContain("EML517");
  });
});

describe("a fresh record for the suites", () => {
  // The model escalates an urgent paper by itself, so a paper drawn urgent never stands in the
  // first status and the arrows out of it could not be tried. The CRM's critical cases did this.
  const escalating = model(
    GOOD,
    `
%%meta name: Triage
%%meta kind: rules
%%rule triage on Paper event: beforeCreate priority: 5
flowchart TD
    A([New]) --> B([Done])
    %%action urgent trigger-workflow when: title == "urgent" workflow: MarkAtOnce message: Marked at once

%%meta name: Mark At Once
%%meta kind: workflow
%%workflow MarkAtOnce entity: Paper kind: saga trigger: rule
flowchart TD
    A([Urgent]) --> B[Mark it] --> C([Done])
    %%step B UpdateEntity field: status value: marked
`
  );

  it("is not one the model moves on at once, unless the test asked for that", async () => {
    const app = mkdtempSync(join(tmpdir(), "fresh-record-"));
    try {
      await generateApplication({
        sources: escalating,
        projectName: "marks",
        outputDir: app,
        skipCliScaffold: true,
        skipFrontend: true,
        writeManifestFile: false,
      });
      // The suites run on Bun with their own dependencies, so the generated helper does here too.
      symlinkSync(
        join(import.meta.dirname, "../../../node_modules"),
        join(app, "tests/node_modules")
      );
      writeFileSync(
        join(app, "tests/fresh.ts"),
        `import { harness } from "./harness/harness.ts";
         import { entityByTable, newRow } from "./harness/flows.ts";
         const sent = [];
         harness.buildValidRecord = async (_, chosen) => ({ title: "urgent", max_score: 10, ...chosen });
         harness.track = () => {};
         harness.client.post = async (_, body) => (sent.push(body), { ok: true, status: 201, data: { id: "1" } });
         harness.client.get = async () => ({ ok: true, status: 200, data: { id: "1", status: "open" } });
         const paper = entityByTable("bus_paper");
         await newRow(paper);
         await newRow(paper, { title: "urgent" });
         console.log("SENT" + JSON.stringify(sent));
         process.exit(0);`
      );
      const run = spawnSync("bun", ["fresh.ts"], { cwd: join(app, "tests"), encoding: "utf8" });
      const line = run.stdout.split("\n").find((text) => text.startsWith("SENT"));
      expect(line, run.stderr).toBeDefined();
      const sent = JSON.parse(line?.slice(4) ?? "[]") as Array<Record<string, unknown>>;
      expect(sent[0]?.title).not.toBe("urgent");
      expect(sent[0]?.max_score).toBe(10);
      expect(sent[1]?.title).toBe("urgent");
    } finally {
      rmSync(app, { recursive: true, force: true });
    }
  }, 240_000);
});

describe("a value a workflow copies into a unique column", () => {
  it("is marked, so that no two records of the suites share it", async () => {
    const app = mkdtempSync(join(tmpdir(), "copied-unique-"));
    try {
      await generateApplication({
        sources: model(
          `%%step B CreateEntity entity: Note as: noteId fields: {"paper_id":"id","subject":"title"}`
        ).replace("string subject\n", "string subject UK\n"),
        projectName: "marks",
        outputDir: app,
        skipCliScaffold: true,
        skipFrontend: true,
        writeManifestFile: false,
      });
      const entities = readFileSync(join(app, "tests/harness/entities.ts"), "utf8");
      const marked = [...entities.matchAll(/name: "(\w+)",[^{}]*?distinct: true/g)];
      expect(marked.map((match) => match[1])).toEqual(["title"]);
    } finally {
      rmSync(app, { recursive: true, force: true });
    }
    expect(read("tests/harness/entities.ts")).not.toContain("distinct: true");
  }, 240_000);
});
