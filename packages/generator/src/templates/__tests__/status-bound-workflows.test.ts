/**
 * A workflow bound to a status reaches an application generated from now on.
 *
 * `status: <state>` compiles to an `ENTER:<STATE>` operation, which the generated
 * workflow runner selects when a button moves a record into the state. The column
 * that holds it has to be wide enough, the API has to refuse a binding to a state
 * the flow does not draw, and the buttons are named after the status they move to.
 */

import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { generateApplication } from "../../pipeline/generate-application";
import { moveLabel } from "../../../../../common/language/state-field";

const CRM = readFileSync(
  join(import.meta.dirname, "../../../../../common/language/examples/crm.eml.mmd"),
  "utf8"
);
const BOUND = `
%%meta name: Won Notice
%%meta kind: workflow
%%workflow WonNotice entity: Opportunity kind: saga trigger: automatic operation: UPDATE status: closed_won
flowchart TD
    A([Won]) --> B(Note it)
    B --> C([Done])

    %%guard amount gt 1000
    %%step B Formula target: wonNote operation: set value: Won
`;
const TEMPLATES = join(import.meta.dirname, "../../../templates/tanstack-start-nestjs");

let out = "";
const read = (path: string) => readFileSync(join(out, path), "utf8");
/** A generated file by the end of its path — numbering and folders move, names do not. */
const find = (suffix: RegExp) => {
  const hit = (readdirSync(out, { recursive: true }) as string[]).find((file) => suffix.test(file));
  if (!hit) throw new Error(`nothing generated matches ${suffix}`);
  return read(hit);
};

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), "status-bound-"));
  await generateApplication({
    sources: `${CRM}\n${BOUND}`,
    projectName: "crm",
    outputDir: out,
    skipCliScaffold: true,
    skipFrontend: true,
    skipTests: true,
    writeManifestFile: false,
  });
}, 240_000);

afterAll(() => {
  if (out) rmSync(out, { recursive: true, force: true });
});

describe("a status-bound saga in a generated backend", () => {
  it("is seeded under the operation the runner selects on a move", () => {
    const seed = find(/seeds\/05_workflow_definitions\.ts$/);
    expect(seed).toContain("operation: 'ENTER:CLOSED_WON'");
    expect(seed).toContain("name: 'WonNotice'");
  });

  it("has a column wide enough to hold the binding", () => {
    expect(find(/migrations\/\d+_widen_workflow_operation\.ts$/)).toContain(
      "ALTER COLUMN operation TYPE varchar(100)"
    );
    // The run history records the same operation, and its insert is part of the button press.
    expect(find(/migrations\/\d+_widen_workflow_run_operation\.ts$/)).toContain(
      "ALTER TABLE sys_workflow_runs ALTER COLUMN operation TYPE varchar(100)"
    );
  });

  it("refuses a binding to a state the flow does not draw", () => {
    const service = read(
      "backend/src/modules/workflow-definitions/workflow-definitions.service.ts"
    );
    expect(service).toContain("ENTER:[A-Z0-9_]+");
    expect(service).toContain("export function assertOperation(");
    expect(service).toContain("workflowDefinitions.sStatusFlowDoesNot");
  });
});

describe("what a state's own work is", () => {
  it("seeds a saga's guards, and the runner reads them before a step runs", () => {
    expect(find(/seeds\/05_workflow_definitions\.ts$/)).toContain("&quot;amount&quot;");
    const service = read("backend/src/modules/workflow/workflow.service.ts");
    expect(service).toContain("if (!this.guardsHold(def, entityData)) continue;");
    expect(service).toContain("if (!this.guardsHold(definition, entityData)) return [];");
  });

  it("files a bound hook under its state, one function for all of them, and runs it on the move", () => {
    const registry = find(/hooks\/handlers\/index\.ts$/);
    expect(registry).toContain("'afterUpdate@closed_won'");
    expect(registry).toContain("'afterUpdate@closed_lost'");
    const handlers = find(/hooks\/handlers\/Opportunity\.ts$/);
    expect(handlers.match(/function recalculateAccountPipeline\b/g)).toHaveLength(1);
    const transition = read("backend/src/modules/bus/transition.service.ts");
    expect(transition).toContain("executeBeforeEnterHooks(");
    expect(transition).toContain("executeAfterEnterHooks(");
  });

  it("starts the work of the state a workflow puts another record in", () => {
    expect(read("backend/src/modules/rules/rules.service.ts")).toContain(
      "`enter:${String(mutation.value)}`"
    );
    expect(read("backend/src/modules/bus/transition.service.ts")).toContain(
      "followStateWrites(applied"
    );
  });
});

describe("a press is two transactions", () => {
  it("saves the form first, as the form's own PATCH does, then moves the record", () => {
    const controller = read("backend/src/modules/bus/bus.controller.ts");
    expect(controller).toContain("private async saveBeforeMove(");
    expect(controller).toContain("validateData(entity, data, 'patch')");
    // The move is told the form was just saved, so the record's update workflows are not run twice.
    expect(controller).toContain("afterSave");
    expect(read("backend/src/modules/bus/transition.service.ts")).toContain(
      "request.afterSave ? undefined : ('update' as const)"
    );
  });

  it("says which half refused, and that the save stands", () => {
    const controller = read("backend/src/modules/bus/bus.controller.ts");
    expect(controller).toContain("this.inPhase('save'");
    expect(controller).toContain("'workflow', { version, saved: true }");
  });

  it("puts the failed run and the reason back after the rollback took them", () => {
    const transition = read("backend/src/modules/bus/transition.service.ts");
    expect(transition).toContain("recordFailedRun(tableName, id, failure)");
    expect(transition).toContain("doc_status_message");
    expect(read("backend/src/modules/workflow/workflow.service.ts")).toContain(
      "class WorkflowRunError"
    );
  });

  it("leaves a record a draft when a workflow fails, and sends a refusing rule to Error", () => {
    const promotion = read("backend/src/modules/bus/entity-promotion.service.ts");
    expect(promotion).toContain("err instanceof WorkflowRunError");
    expect(promotion).toContain("markDraft(");
    expect(promotion).toContain("markError(");
  });

  it("is driven by a generated suite", () => {
    const generator = readFileSync(
      join(import.meta.dirname, "../../generators/tests/bun-e2e.generator.ts"),
      "utf8"
    );
    expect(generator).toContain('"06c-status-bound-workflow.test.ts"');
    expect(
      readFileSync(join(TEMPLATES, "tests/suites/06c-status-bound-workflow.test.ts.hbs"), "utf8")
    ).toContain("ENTER:");
  });
});

describe("the host stores a binding as the operation the runner selects", () => {
  const host = readFileSync(join(TEMPLATES, "frontend/src/lib/logic-host.ts"), "utf8");

  it("writes ENTER:<STATE> for a bound workflow and reads it back as a status", () => {
    expect(host).toContain("statusOperation(automation.onStatus)");
    expect(host).toContain("statusFromOperation(row.operation)");
  });

  it("saves a status flow before the workflows bound to its states", () => {
    expect(host).toContain("flowsFirst");
  });
});

describe("the record form shows what a press came to", () => {
  const actions = readFileSync(
    join(TEMPLATES, "frontend/src/components/admin/record-actions.tsx"),
    "utf8"
  );

  it("sends the unsaved form with the press and keeps a refusal on the record", () => {
    expect(actions).toContain("data: unsaved");
    expect(actions).toContain('data-testid="press-refused"');
    expect(actions).toContain("recordActions.changesSaved");
    expect(actions).toContain("recordActions.statusDidChangeFixPress");
  });

  it("links a refusal to Run History", () => {
    expect(actions).toContain('to="/admin/workflows"');
  });
});

describe("a button is named after the status it moves to", () => {
  it("in the generated lifecycle module", () => {
    const lifecycle = read("backend/src/common/lifecycle.ts");
    expect(lifecycle).toContain("export function lifecycleMoveLabel(_event");
    expect(lifecycle).not.toContain("Move to ");
  });

  it("in the language's own reading", () => {
    expect(moveLabel("close_won", "closed_won")).toBe("Closed won");
    expect(moveLabel("qualify", "QUALIFICATION")).toBe("Qualification");
  });

  it("keeps the event as the move's name", () => {
    expect(read("backend/src/common/lifecycle.ts")).toContain(
      "{ from: 'negotiation', to: 'closed_won', event: 'close_won', label: 'Closed won' }"
    );
  });
});
