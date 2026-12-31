/**
 * Bun E2E Test Generator
 *
 * Emits a self-contained `tests/` project alongside the generated backend and
 * frontend. Everything it writes runs on `bun:test`: the suites drive the
 * application through its HTTP API, and `ui/` drives it in a browser with
 * `Bun.WebView`.
 *
 * Layout produced under <outputDir>/tests:
 *
 *   run.ts                       orchestrator — starts the app, runs suites in order
 *   harness/                     shared machinery (config, http, auth, factory, rules…)
 *   suites/00-health…08-users    one file per functional area
 *   suites/03-crud.<entity>      one per entity
 *   suites/05-rules.<entity>     one per entity
 *   suites/35-status-flow.<entity>  one per entity with a status flow
 *   suites/36-workflows.<entity>    one per entity with workflows or hooks
 *   suites/99-coverage           everything the model declares was tested, or why not
 *   ui/                          the same application in a browser
 */

import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import type {
  BusEntity,
  BusEntityAttribute,
  Entity,
  EntityEnum,
  Relationship,
} from "@appwithai/core/types";
import {
  attributeReferenceId,
  declaredEntityNames,
  entityToBusEntity,
  ReferenceType,
} from "@appwithai/core/types";
import type { CompiledHook } from "../../hooks";
import type { CompiledRbac } from "../../rbac";
import { deriveAccess } from "../../rbac/roles";
import type { CompiledReport } from "../../reports";
import type { ReportingPack } from "../../reporting/pack";
import { normalizeEvent, stateFieldOf } from "../../../../../common/language/state-field";
import type { CompiledRule } from "../../rules";
import type { CompiledWorkflow } from "../../workflows";
import type { CompiledSaga } from "../../workflows/steps";
import type { CompiledTrigger } from "../../triggers";
import { BaseGenerator } from "../base.generator";
import { foreignKeyTargets } from "../foreign-key-targets";
import { buildFkConstraints } from "../tanstack-start-nestjs/fk-constraints";
import { type CoverageField, coveragePlan } from "./coverage-plan";
import { type GraphOutcome, readGraph } from "./graph-outcomes";

function resolveTemplateDir(subpath: string): string {
  const cwd = process.cwd();
  const candidates = [
    path.join(cwd, "packages/generator/templates", subpath),
    path.join(cwd, "templates", subpath),
    path.join(cwd, "../../../packages/generator/templates", subpath),
    path.join(cwd, "../../packages/generator/templates", subpath),
    path.join(__dirname, "../../../templates", subpath),
    path.join(__dirname, "../../templates", subpath),
  ];

  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[0]!;
}

export interface BunE2ETestGeneratorOptions {
  projectName: string;
  projectVersion: string;
  projectDescription: string;
  /** Backend port — the suites' default target. */
  port: number;
  /** Frontend port — sent as the Origin header. */
  frontendPort: number;
  /** Records the bulk-seed suite creates per entity. */
  recordsPerEntity?: number;
  /**
   * The `%%enum` declarations a `%%field` binds to a column. The dictionary
   * suite compares the options the API offers for a column against these, so
   * a dropdown that has drifted from the model is a failing test rather than a
   * screen nobody looked at.
   */
  modelEnums?: EntityEnum[];
  /**
   * The state machines `%%workflow … kind: state` declares. The transition
   * suite drives each one edge by edge, and asserts the edges the model never
   * drew are refused.
   */
  compiledWorkflows?: CompiledWorkflow[];
  /**
   * The `%%workflow … kind: saga` sections, with their steps and guards. Suite 36
   * starts each one the way the model says it starts and checks what it did.
   */
  compiledSagas?: CompiledSaga[];
  /** The `%%hook` handlers: suite 36 makes the write each is bound to and looks for its run. */
  compiledHooks?: CompiledHook[];
  /** The `%%trigger` schedules and webhooks: suite 25 fires each one. */
  compiledTriggers?: CompiledTrigger[];
  /**
   * What `%%rbac` compiled to, and — through `deriveAccess` — the accounts the
   * application seeds for the roles it names.
   *
   * The access suite needs both halves. The rules say which roles an operation
   * admits; the accounts are how a test signs in as one of them. Deriving the
   * addresses in the suite instead would be a second implementation of a
   * naming convention, and the two would drift the first time it changed.
   */
  compiledRbac?: CompiledRbac;
  /**
   * The `%%report` directives the model declares, as `compileReports` returned
   * them.
   *
   * The reports suite needs the model's own list because `sys_report` is what
   * it is checking: a report the seed dropped, or one whose SQL names a column
   * a migration renamed, is served by nothing and reported by nothing. The
   * checker cannot catch either — it validates the directive's shape, never
   * that the query runs against the schema the generator emitted.
   */
  compiledReports?: CompiledReport[];
  /**
   * The compiled `%%rule` graphs. The factory invents numbers, and a model's own
   * `validation-error when: discount_percent > 40` refuses an update to a record
   * the factory gave 56 — so the suites read the ceilings off the rules and keep
   * the values they invent under them.
   */
  compiledRules?: CompiledRule[];
  /**
   * The reporting pack the platform is seeded from, derived from the same model.
   * Its presence is what turns the reporting suites on; the suites read the pack
   * itself from `reporting/reporting-pack.json` at run time, so what they expect
   * is the artefact the seeder loaded rather than a second derivation.
   */
  reportingPack?: ReportingPack;
  /**
   * Generated with `--with-headless`: the platform's MCP server is on, and suite 30 holds it to the
   * pack. Without a reporting pack there is no platform to ask, so the suite is not written.
   */
  headless?: boolean;
  /** Generated with the phone app: suite 32 signs in as its server does. */
  mobile?: boolean;
  /** Generated with the chat assistant: suite 01b signs in to it. */
  chat?: boolean;
  /** The administrator address the bootstrap creates. */
  adminEmail?: string;
}

/** Static harness files copied verbatim (after Handlebars rendering). */
const HARNESS_FILES = [
  "config.ts",
  // The compiled %%rbac rules and the accounts the seeds gave those roles —
  // what the access suite drives, and what it compares the answers against.
  "access.ts",
  "http.ts",
  "auth.ts",
  "server.ts",
  "entities.ts",
  // What the model declared, as data: enum values and state-machine edges.
  // The dictionary and transition suites compare the running application
  // against this rather than against themselves.
  "model.ts",
  // The Enterprise Reporting platform: its sign-in, its envelopes, and the pack
  // the seeder loaded into it, read off disk.
  "reporting.ts",
  "products.ts",
  "factory.ts",
  "rules.ts",
  "workflows.ts",
  // The checklist of what the model declares, and what the suites report against it.
  "plan.ts",
  "coverage.ts",
  // The bodies of the per-entity suites: 03 (every column), 05 (the model's own rules), 35, 36.
  "columns.ts",
  "model-rules.ts",
  "status-flow.ts",
  "model-workflow.ts",
  // Walking a record through its status flow, and finding values the model's conditions accept.
  "flows.ts",
  "manifest.ts",
  // What the run did and how long it took: the collector each suite process
  // appends to, and the merge the runner writes a report from.
  "metrics.ts",
  "report.ts",
  "harness.ts",
  "index.ts",
];

/**
 * Harness files no model reaches, copied as they are. `testing.ts` names the runner
 * (`bun:test`) and `runtime.ts` the commands; the browser edition, which has no Bun,
 * brings its own copies of those two (`templates/wasm-overlay/tests/harness/`).
 */
const STATIC_HARNESS_FILES = ["testing.ts", "runtime.ts", "sleep.ts"];

/** What `writePerEntitySuites` writes, and the two suites it replaced. */
const PER_ENTITY_SUITE =
  /^(03-crud|05-rules|35-status-flow|36-workflows)\..+\.test\.ts$|^(35-status-flows-complete|36-model-workflows)\.test\.ts$/;

/** Suites that are generated once, not per entity. Order matters. */
const SHARED_SUITES = [
  "00-health.test.ts",
  "01-auth.test.ts",
  // Every product of this project answers and takes a sign-in: the application through its
  // front end, the reports, the chat assistant and the phone app.
  "01b-applications.test.ts",
  "02-dictionary.test.ts",
  // The window/tab/field layout every screen is drawn from, and the references
  // every lookup and dropdown is fed by. Split from 02 because a broken layout
  // and a broken reference fail for different reasons and want different names.
  "02b-dictionary-layout.test.ts",
  "02c-dictionary-references.test.ts",
  // The error envelope: the code, category and ref every failure carries, and the
  // route the browser reports its own errors to.
  "02d-error-envelope.test.ts",
  // Changing a log level on a running process: administrators only, reads included.
  "02e-log-levels.test.ts",
  // Rollup and calculated fields: served as definitions, never stored, never queried.
  "02f-computed-fields.test.ts",
  "04-bulk-seed.test.ts",
  "06-rules-workflow.test.ts",
  // The state machine, driven edge by edge — after the rule-triggered
  // workflows, because both write to the same status fields.
  "06b-workflow-transitions.test.ts",
  "06c-status-bound-workflow.test.ts",
  "07-workflow-random.test.ts",
  "08-users-roles.test.ts",
  "09-workflow-multistep.test.ts",
  // What the model *declared* about access, enums, naming and the API's
  // contract — each written against `harness/access.ts` and `harness/model.ts`
  // rather than against the dictionary the same generator wrote, so a rule the
  // seed dropped fails a test instead of agreeing with itself.
  "12-access-control.test.ts",
  "13-enum-integrity.test.ts",
  "14-validation.test.ts",
  "15-record-lifecycle.test.ts",
  "16-api-contract.test.ts",
  "17-display-identifier.test.ts",
  // The dictionary's own say over what a list shows and in what order. It
  // edits sys_window and puts it back, so it runs before the benchmarks read
  // the same lists.
  "19-window-list-defaults.test.ts",
  // The bell beside Log out: that a write produces both halves of its
  // transaction, that the list is the caller's own, newest first, and that a
  // read notification stays read. Runs after the lifecycle suites because it
  // asserts against the same promotion pipeline they exercise.
  "20-transaction-notifications.test.ts",
  // Every %%report the model declares: seeded into sys_report, offered by the
  // list, and actually runnable. Nothing else in this suite runs a line of the
  // model's own SQL, and the checker that validated the directive never saw
  // the schema the query has to match.
  "21-reports.test.ts",
  // Optimistic locking: a stale save is a 409 the form can offer "reload or
  // overwrite" on, and two saves racing from one version produce one winner.
  "22-optimistic-locking.test.ts",
  // What the rules & workflows screen saves: status machines as edges, processes as automations.
  "23-workflow-editors-api.test.ts",
  // Who may press which action button, from where each record is — per role.
  "26-status-flows-by-role.test.ts",
  // The Enterprise Reporting platform held to the pack the model produced, and
  // the application and the platform on one set of data.
  "28-reporting-platform.test.ts",
  "29-app-and-reports-together.test.ts",
  // The label file: written from the dictionary, and in step with it after a change.
  "33-i18n.test.ts",
  // Send to another person with a note, and the Pending list it lands in.
  "34-record-sends.test.ts",
  // The live manual and its PDF: each role is told about what it may read, and nothing else.
  "37-manual.test.ts",
  // %%field … display: | readonly: | mandatory:, both sides of each condition.
  "24-field-logic.test.ts",
  // Every %%trigger: a signed webhook runs its handler, a schedule fires once.
  "25-triggers.test.ts",
  // Last, so they measure the fullest the tables will be this run.
  "10-benchmark.test.ts",
  "18-write-benchmark.test.ts",
  "11-performance-budget.test.ts",
  // Everything the model declares was proved by a suite above, or the run says why not.
  "99-coverage.test.ts",
];

/** Written only with `--with-headless` and a reporting pack: the platform's MCP server. */
const HEADLESS_SUITES = ["30-reporting-mcp.test.ts"];

/** Written with `--with-headless` (which `--with-chat` implies): the application's own MCP server. */
const APP_MCP_SUITES = ["31-app-mcp.test.ts"];

/** Written with the phone app: its server's delegated sign-in, held to each person's own. */
const MOBILE_SUITES = ["32-mobile-delegate.test.ts"];

/** Root-level files. */
const ROOT_FILES = [
  "package.json",
  "tsconfig.json",
  "README.md",
  "run.ts",
  "cleanup.ts",
  // The `e2e` compose service builds this: `docker compose run --rm e2e`.
  "Dockerfile",
  // The browser layer's image: Bun and Chromium. `docker compose run --rm e2e-ui`.
  "Dockerfile.ui",
  ".dockerignore",
];

/** The browser layer: `bun test` files that drive Chromium through Bun.WebView. */
const UI_FILES = [
  "page.ts",
  "testing.ts",
  "application.test.ts",
  "entities.test.ts",
  "reporting.test.ts",
];

/**
 * The limits that have to grow with the model.
 *
 * Every saved or deleted rule rewrites the application's copy of the model on the thread that
 * serves requests, and both the file and the number of rules grow with the model. Suite 07 saves a
 * rule per record type and deletes them again, so it, the suites that run while those rewrites
 * drain, and each request among them take longer the larger the model is. Measured: suite 07 needed
 * 790s on 194 record types and 720s on 169; suite 08 needed 93s; one request passed 30s.
 */
export function modelSizedLimits(recordTypes: number) {
  return {
    chaosTimeoutMs: Math.max(150_000, recordTypes * 10_000),
    usersTimeoutMs: Math.max(75_000, recordTypes * 1_000),
    requestTimeoutMs: Math.max(30_000, recordTypes * 500),
  };
}

/**
 * The rows of a table made of `%%action` lines, whose one input is the whole record. A table
 * drawn in a `%%jdm-graph` tests columns, whatever its own are called: `readGraph` reads that.
 */
function decisionRows(rule: CompiledRule): Array<Record<string, string>> {
  try {
    const graph = JSON.parse(rule.jdmContent) as {
      nodes?: Array<{
        type?: string;
        content?: { inputs?: Array<{ field?: string }>; rules?: Array<Record<string, string>> };
      }>;
    };
    return (graph.nodes ?? [])
      .filter(
        (node) => node.type === "decisionTableNode" && node.content?.inputs?.[0]?.field === ""
      )
      .flatMap((node) => node.content?.rules ?? []);
  } catch {
    return [];
  }
}

/** An action of a model's rule, as the suites set it off. */
type ModelAction = {
  /** Its place among the rule's actions, from 1. */
  number: number;
  rule: string;
  tableName: string;
  operation: string;
  type: string;
  when: string;
  message: string;
  field: string;
  value: string;
  workflow: string;
};

/** What the runtime does something with: the rows of a table made of `%%action` lines. */
function actionRows(rule: CompiledRule): Array<Record<string, string>> {
  return decisionRows(rule).filter((row) =>
    ["'prevent'", "'transform'", "'trigger-workflow'"].includes(row.o1 ?? "")
  );
}

/** Columns the application fills. Mirrors SERVER_MANAGED_FIELDS in `harness/entities.ts`. */
const SERVER_MANAGED = new Set([
  "id",
  "created_at",
  "updated_at",
  "deleted_at",
  "created_by",
  "updated_by",
  "version",
  "doc_status",
]);

/** The text inside a cell's quotes, as `zenLiteral` wrote it. */
function literal(cell: string | undefined): string {
  const text = (cell ?? "").trim();
  return /^(['"]).*\1$/s.test(text) ? text.slice(1, -1) : text;
}

/** Files made executable after writing. */
const EXECUTABLE_FILES = ["run.ts", "cleanup.ts"];

/** Is there anything in the graph to run? A drawn flowchart compiles to nodes that hold only their labels. */
function graphDecides(jdmContent: string): boolean {
  const { nodes } = JSON.parse(jdmContent) as {
    nodes: Array<{ type: string; content?: Record<string, unknown> | string }>;
  };
  return nodes.some(({ content }) => {
    if (!content || typeof content === "string") return Boolean(content);
    const { source, rules, expressions, statements } = content;
    return (
      Boolean(source) ||
      [rules, expressions].some((list) => Array.isArray(list) && list.length > 0) ||
      (Array.isArray(statements) &&
        statements.some((each: { condition?: string }) => each.condition))
    );
  });
}

export class BunE2ETestGenerator extends BaseGenerator {
  private readonly options: BunE2ETestGeneratorOptions;

  constructor(options: BunE2ETestGeneratorOptions) {
    super(resolveTemplateDir("tanstack-start-nestjs/tests"));
    this.options = options;
  }

  async generate(
    entities: Entity[],
    relationships: Relationship[],
    outputDir: string
  ): Promise<void> {
    const testsDir = path.join(outputDir, "tests");
    await fs.mkdir(path.join(testsDir, "harness"), { recursive: true });
    await fs.mkdir(path.join(testsDir, "suites"), { recursive: true });

    const declared = declaredEntityNames(entities);
    const busEntities = entities.map((entity) =>
      withDeclaredBounds(entityToBusEntity(entity, declared), entity)
    );
    const context = this.buildContext(busEntities, relationships);

    await this.writeRootFiles(testsDir, context);
    await this.writeHarness(testsDir, context);
    await this.writeUi(testsDir, context);
    await this.writeSharedSuites(testsDir, context);
    await this.writePerEntitySuites(testsDir, busEntities, context);

    const suites = (await fs.readdir(path.join(testsDir, "suites"))).length;
    console.log(
      `   ✓ tests/ — ${suites} suites, ` +
        `${HARNESS_FILES.length + STATIC_HARNESS_FILES.length} harness modules`
    );
  }

  /**
   * Hang `maxValue` on every numeric attribute a refusing rule caps.
   *
   * Reads the condition of every refusal and keeps the
   * simple `<field> > N` / `<field> >= N` conditions — the shape `%%action
   * validation-error when:` is written in for a bound. Anything else is left
   * alone: a condition the suite cannot read is one it has no ceiling for.
   */
  private withValueCeilings(entities: BusEntity[]): BusEntity[] {
    const ceilings = new Map<string, number>();
    for (const refusal of this.refusals()) {
      const match = /^[\s(]*([A-Za-z_]\w*)\s*(>=|>)\s*(-?\d+(?:\.\d+)?)[\s)]*$/.exec(refusal.when);
      if (!match) continue;
      const [, column, operator, bound] = match as unknown as [string, string, string, string];
      const ceiling = operator === ">=" ? Number(bound) - 0.01 : Number(bound);
      const key = `${refusal.tableName}.${column}`;
      ceilings.set(key, Math.min(ceilings.get(key) ?? ceiling, ceiling));
    }
    return entities.map((entity) => ({
      ...entity,
      attributes: (entity.attributes ?? []).map((attribute) => {
        const column = (attribute as Partial<BusEntityAttribute>).columnName ?? attribute.name;
        const ruled = ceilings.get(`${entity.tableName}.${column}`);
        // `%%field … max:` is refused by the API as surely as a rule is (bus.service
        // enforces it), so the lower of the two is the ceiling.
        const declared = (attribute as { maxValue?: number }).maxValue;
        const ceiling =
          ruled === undefined
            ? declared
            : declared === undefined
              ? ruled
              : Math.min(ruled, declared);
        return ceiling === undefined ? attribute : { ...attribute, maxValue: ceiling };
      }),
    })) as BusEntity[];
  }

  /**
   * Hang `uniqueTogether` on every entity that declares a unique index over more
   * than one column — `%%index BookingShipment(booking_id, shipment_id) unique`.
   *
   * A single-column unique index is already on the column (`unique`), and the
   * factory salts it. A pair is a property of the entity, and a suite that reuses
   * one parent for every record it creates writes the same pair twice and is
   * refused with a 409 that is the constraint working, not the application failing.
   */
  /**
   * Move computed columns (`%%field E.c rollup: | calculated:`) out of the field
   * list into `computedFields`. They have no storage, so the factory must never
   * put one in a payload and a suite must never sort or filter by one; suite
   * 02f reads `computedFields` to hold the API to exactly that. Taken from the
   * model, not from the dictionary the same generator wrote.
   */
  private withComputedFields(entities: BusEntity[]): BusEntity[] {
    return entities.map((entity) => {
      const attributes = (entity.attributes ?? []) as Array<
        Partial<BusEntityAttribute> & {
          name: string;
          computedKind?: string;
          computedExpression?: string;
        }
      >;
      const computed = attributes.filter((a) => a.computedKind);
      if (!computed.length) return entity;
      return {
        ...entity,
        attributes: attributes.filter((a) => !a.computedKind),
        computedFields: computed.map((a) => ({
          name: a.columnName ?? a.name,
          kind: a.computedKind,
          expression: a.computedExpression ?? "",
        })),
      };
    }) as BusEntity[];
  }

  private withUniqueTogether(entities: BusEntity[]): BusEntity[] {
    return entities.map((entity) => ({
      ...entity,
      uniqueTogether: (entity.indexes ?? [])
        .filter((index) => index.unique && index.columns.length > 1)
        .map((index) => index.columns),
    })) as BusEntity[];
  }

  /**
   * Every condition under which a compiled rule refuses a write, as text.
   *
   * The factory redraws a record that would trip one (see `harness/factory.ts`),
   * so a CRUD run is not at the mercy of which status or amount it happened to
   * invent. Rows that are not a refusal, and what a graph decides in code,
   * contribute nothing.
   */
  private refusals(): Array<{ tableName: string; operation: string; when: string }> {
    return (this.options.compiledRules ?? []).flatMap((rule) =>
      this.outcomes(rule)
        .filter(({ action, when }) => action === "prevent" && when !== "true")
        .map(({ when }) => ({ tableName: rule.tableName, operation: rule.operation, when }))
    );
  }

  /** What a compiled rule does and when, whether it is a list of actions or a drawn graph. */
  private outcomes(rule: CompiledRule): GraphOutcome[] {
    const rows = actionRows(rule);
    if (rows.length === 0) return readGraph(rule.jdmContent).outcomes;
    return rows.map((row) => ({
      action: literal(row.o1),
      when: (row.i1 ?? "").trim() || "true",
      workflow: literal(row.o4),
      columns: [literal(row.o5)].filter(Boolean),
    }));
  }

  /** Every action of the model's rules, for the rules and workflow suites to set off. */
  private modelActions(): ModelAction[] {
    return (this.options.compiledRules ?? []).flatMap((rule) =>
      actionRows(rule).map((row, index) => ({
        number: index + 1,
        rule: rule.name,
        tableName: rule.tableName,
        operation: rule.operation,
        type: literal(row.o1),
        when: (row.i1 ?? "").trim() || "true",
        message: literal(row.o2),
        field: literal(row.o5),
        value: literal(row.o6),
        workflow: literal(row.o4),
      }))
    );
  }

  /**
   * The rules that are a graph rather than a list of actions: a `%%jdm-graph`, or a
   * flowchart with no `%%action`, which compiles to a graph that decides nothing.
   */
  private modelGraphs(): Array<{
    rule: string;
    tableName: string;
    operation: string;
    decides: boolean;
    refusesWhen: string[] | null;
  }> {
    return (this.options.compiledRules ?? [])
      .filter((rule) => actionRows(rule).length === 0)
      .map((rule) => {
        const { outcomes, complete } = readGraph(rule.jdmContent);
        return {
          rule: rule.name,
          tableName: rule.tableName,
          operation: rule.operation,
          decides: graphDecides(rule.jdmContent),
          refusesWhen: complete
            ? outcomes.filter(({ action }) => action === "prevent").map(({ when }) => when)
            : null,
        };
      });
  }

  /**
   * Every column a compiled `transform` rule overwrites after a write.
   *
   * A suite that stores a distinctive value in such a column and reads it back
   * is asserting against the rule, not the API: `stampCashReference` rewrites
   * `reference` on every cash payment, so the text-search case never found its
   * needle. The harness keeps free-text probes off these columns.
   */
  private transforms(): Array<{ tableName: string; column: string }> {
    return (this.options.compiledRules ?? []).flatMap((rule) =>
      this.outcomes(rule)
        .filter(({ action }) => action === "transform")
        .flatMap(({ columns }) => columns.map((column) => ({ tableName: rule.tableName, column })))
    );
  }

  // ── context ───────────────────────────────────────────────────────────────

  private buildContext(
    entities: BusEntity[],
    relationships: Relationship[]
  ): Record<string, unknown> {
    entities = this.withCopiedIntoUnique(
      this.withComputedFields(this.withUniqueTogether(this.withValueCeilings(entities)))
    );
    const context = {
      project: {
        name: this.options.projectName,
        version: this.options.projectVersion,
        description: this.options.projectDescription,
        id: this.options.projectName.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
      },
      config: {
        port: this.options.port,
        frontendPort: this.options.frontendPort,
        recordsPerEntity: this.options.recordsPerEntity ?? 1000,
        // A file-level budget: the per-entity suites make several round trips
        // per entity, so a 90-entity model needs more than a 19-entity one.
        suiteTimeoutMs: Math.max(180_000, entities.length * 6_000),
        ...modelSizedLimits(entities.length),
      },
      entities,
      relationships,
      fkTargets: foreignKeyTargets(entities, relationships),
      modelEnums: this.options.modelEnums ?? [],
      modelReports: (this.options.compiledReports ?? []).map((report) => ({
        name: report.name,
        title: report.title,
        entity: report.entity ?? "",
        chart: report.chart ?? "",
        x: report.x ?? "",
        y: report.y ?? "",
      })),
      refusals: this.refusals(),
      transforms: this.transforms(),
      modelActions: this.modelActions(),
      modelGraphs: this.modelGraphs(),
      modelTriggers: this.modelTriggers(entities),
      foreignKeys: buildFkConstraints(entities, relationships).map(
        ({ childTable, column, parentTable, onDelete }) => ({
          childTable,
          column,
          parentTable,
          onDelete,
        })
      ),
      stateMachines: this.stateMachines(entities),
      modelWorkflows: this.modelWorkflows(entities),
      modelHooks: this.modelHooks(entities),
      moveGrants: this.moveGrants(entities),
      hasReporting: this.options.reportingPack !== undefined,
      hasChat: this.options.chat === true,
      hasMobile: this.options.mobile === true,
      hasMcp: this.options.headless === true && this.options.reportingPack !== undefined,
      ...this.accessContext(entities),
      now: new Date().toISOString(),
    };
    return { ...context, coveragePlan: this.coveragePlan(context) };
  }

  /** The checklist suite 99 holds the run to, from the same facts the suites read. */
  private coveragePlan(context: {
    entities: BusEntity[];
    modelReports: Array<{ name: string; entity: string }>;
    stateMachines: Array<Record<string, unknown>>;
    [key: string]: unknown;
  }) {
    const stateFields = new Set(
      context.stateMachines.map((machine) => `${machine.tableName}.${machine.statusField}`)
    );
    return coveragePlan({
      entities: context.entities.map((entity) => {
        const { tab, computedFields, uniqueTogether } = entity as BusEntity & {
          tab?: { readOnly?: boolean; insert?: boolean };
          computedFields?: Array<{ name: string }>;
          uniqueTogether?: string[][];
        };
        return {
          name: entity.name,
          tableName: entity.tableName,
          locked: Boolean(tab?.readOnly) || tab?.insert === false,
          fields: (
            (entity.attributes ?? []) as unknown as Array<CoverageField & { columnName?: string }>
          )
            .map((attribute) => ({ ...attribute, name: attribute.columnName ?? attribute.name }))
            .filter(
              ({ name }) =>
                !SERVER_MANAGED.has(name) && !stateFields.has(`${entity.tableName}.${name}`)
            ),
          computed: (computedFields ?? []).map((field) => field.name),
          uniqueTogether: uniqueTogether ?? [],
        };
      }),
      foreignKeys: context.foreignKeys as Parameters<typeof coveragePlan>[0]["foreignKeys"],
      actions: context.modelActions as ModelAction[],
      graphs: context.modelGraphs as Parameters<typeof coveragePlan>[0]["graphs"],
      workflows: context.modelWorkflows as Parameters<typeof coveragePlan>[0]["workflows"],
      hooks: context.modelHooks as Parameters<typeof coveragePlan>[0]["hooks"],
      machines: context.stateMachines as unknown as Parameters<typeof coveragePlan>[0]["machines"],
      access: context.rbacRules as Parameters<typeof coveragePlan>[0]["access"],
      moves: context.moveGrants as Parameters<typeof coveragePlan>[0]["moves"],
      triggers: context.modelTriggers as Parameters<typeof coveragePlan>[0]["triggers"],
      reports: context.modelReports,
    });
  }

  /**
   * `%%rbac` as the suites see it: the operation rules, and one seeded account
   * per role.
   *
   * Both come from the same `deriveAccess` the seeds use, so a suite that signs
   * in as `manager@…` is using the address the application actually created.
   * A model with no `%%rbac` directives yields empty arrays and the access
   * suite skips itself rather than inventing restrictions to check.
   */
  private accessContext(entities: BusEntity[]): Record<string, unknown> {
    const compiled = this.options.compiledRbac;
    if (!compiled || compiled.operations.length === 0) {
      return { rbacRules: [], roleAccounts: [] };
    }

    const projectId = this.options.projectName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const derived = deriveAccess(compiled, {
      projectId,
      entities: entities.map((entity) => entity.originalName || entity.name),
      adminEmail: this.options.adminEmail,
    });

    const byName = new Map(
      entities.map((entity) => [String(entity.originalName || entity.name).toLowerCase(), entity])
    );

    const rbacRules = compiled.operations
      .map((rule) => {
        const entity = byName.get(rule.entity.toLowerCase());
        return {
          entity: rule.entity,
          tableName: rule.tableName,
          // The route a suite calls: `/bus/<table>`, which the API resolves by its
          // exact table name before trying any other spelling.
          route: entity ? entity.tableName : rule.tableName,
          operation: rule.operation,
          roles: rule.roles,
        };
      })
      // An entity the model restricts but does not declare has no route to
      // drive; the guard still enforces it, but the suite cannot reach it.
      .filter((rule) => byName.has(rule.entity.toLowerCase()));

    const roleAccounts = derived.users.map((user) => ({
      email: user.email,
      name: user.name,
      roleName: user.roleName,
      declaredAs:
        derived.roles.find((role) => role.name === user.roleName)?.declaredAs ?? user.roleName,
      isAdmin: user.isAdmin === true,
    }));

    return { rbacRules, roleAccounts };
  }

  /**
   * The model's state machines, resolved onto the physical tables the suites
   * drive: entity name, table, the status column the guard reads, and the
   * edges — the same derivation the backend's transition seed performs, so the
   * suite and the seed cannot disagree about what the model said.
   */
  private stateMachines(entities: BusEntity[]): Array<Record<string, unknown>> {
    const byEntity = new Map<string, CompiledWorkflow>();
    for (const workflow of this.options.compiledWorkflows ?? []) {
      if (!byEntity.has(workflow.entity)) byEntity.set(workflow.entity, workflow);
    }

    const machines: Array<Record<string, unknown>> = [];
    for (const entity of entities) {
      // `originalName` is the entity as the ERD spelled it, which is the key
      // `CompiledWorkflow.entity` carries; `name` is the same string for every
      // model that does not rename, and the fallback covers the ones that do.
      const workflow = byEntity.get(entity.name) ?? byEntity.get(entity.originalName);
      if (!workflow || workflow.transitions.length === 0) continue;

      // entityToBusEntity gives every attribute a physical `columnName`; the
      // inherited attribute type does not declare it, so it is read through the
      // bus-entity attribute shape rather than assumed.
      const columns = ((entity.attributes ?? []) as Array<Partial<BusEntityAttribute>>).map(
        (attribute) => attribute.columnName ?? attribute.name
      );
      const statusField =
        stateFieldOf(columns.filter((name): name is string => !!name)) ?? "workflow_status";

      // `[*]` is the diagram's start and end marker, not a state a record is
      // ever in — the seed drops those edges, so the suite must too or it
      // would assert against transitions the guard has never heard of.
      const edges = workflow.transitions
        .filter((t) => t.from !== "[*]" && t.to !== "[*]")
        .map((t) => ({ from: t.from, to: t.to, trigger: normalizeEvent(t.trigger ?? "") }));
      if (edges.length === 0) continue;

      machines.push({
        entity: entity.name,
        tableName: entity.tableName,
        statusField,
        initial: workflow.initial ?? "",
        // A state the diagram sends to `[*]` is not terminal if it also draws a way
        // out (`closed --> [*]` beside `closed --> available : reopen`): the suite
        // asserts a terminal state offers no move, so it is only handed the states
        // that really have none.
        terminal: (workflow.terminal ?? []).filter(
          (state) => !edges.some((edge) => edge.from === state)
        ),
        // Every state sent to `[*]`, one with a drawn way out included: a record there is Final.
        ends: workflow.terminal ?? [],
        edges,
      });
    }
    return machines;
  }

  /**
   * Mark every column a workflow copies into a unique column of the record it opens.
   *
   * Converting a lead opens a contact with the lead's email, and a contact's email is
   * unique. The lead's is not, so the factory drew the same one in every run on one
   * database and the second run's conversions were refused. The copy is a fact about
   * the workflow, not a constraint on the column, so it is not reported as `unique`.
   */
  private withCopiedIntoUnique(entities: BusEntity[]): BusEntity[] {
    const tableOf = this.tableResolver(entities);
    const uniqueColumns = new Set<string>();
    for (const entity of entities) {
      for (const attribute of entity.attributes ?? []) {
        if (attribute.unique) uniqueColumns.add(`${entity.tableName}.${attribute.columnName}`);
      }
    }
    const copied = new Set<string>();
    for (const saga of this.options.compiledSagas ?? []) {
      for (const step of saga.steps) {
        if (step.type !== "CreateEntity" || !step.props.entity) continue;
        for (const [column, source] of Object.entries(createdFields(step.props.fields))) {
          if (!uniqueColumns.has(`${tableOf(step.props.entity)}.${column}`)) continue;
          copied.add(`${tableOf(saga.entity)}.${String(source)}`);
        }
      }
    }
    if (copied.size === 0) return entities;
    return entities.map((entity) => ({
      ...entity,
      attributes: (entity.attributes ?? []).map((attribute) =>
        copied.has(`${entity.tableName}.${attribute.columnName}`)
          ? { ...attribute, distinct: true }
          : attribute
      ),
    })) as BusEntity[];
  }

  /** However a directive spells an entity, the table it is stored in. */
  private tableResolver(entities: BusEntity[]): (entity: string) => string | undefined {
    const tables = new Map<string, string>();
    for (const entity of entities) {
      const table = entity.tableName;
      for (const name of [entity.name, entity.originalName, table, table.replace(/^bus_/, "")]) {
        if (name) tables.set(String(name).toLowerCase(), table);
      }
    }
    return (entity) => tables.get(entity.trim().toLowerCase());
  }

  /**
   * Every saga of the model on the table it runs on, its steps' entities resolved the
   * way the seeded definition resolves them. One a rule starts carries the conditions
   * that start it, read off the compiled rules.
   */
  private modelWorkflows(entities: BusEntity[]): Array<Record<string, unknown>> {
    const tableOf = this.tableResolver(entities);
    const starters = new Map<string, Array<Record<string, string>>>();
    for (const rule of this.options.compiledRules ?? []) {
      for (const { action, workflow, when } of this.outcomes(rule)) {
        if (action !== "trigger-workflow") continue;
        const list = starters.get(workflow) ?? [];
        list.push({
          rule: rule.name,
          tableName: rule.tableName,
          operation: rule.operation,
          when,
        });
        starters.set(workflow, list);
      }
    }
    return (this.options.compiledSagas ?? []).flatMap((saga) => {
      const tableName = tableOf(saga.entity);
      if (!tableName) return [];
      return [
        {
          name: saga.name,
          tableName,
          trigger: saga.trigger,
          operation: saga.operation,
          guards: saga.guards ?? [],
          startedBy: starters.get(saga.name) ?? [],
          steps: saga.steps.map((step) => ({
            id: step.nodeId,
            type: step.type,
            label: step.label,
            props: step.props.entity
              ? { ...step.props, entity: tableOf(step.props.entity) ?? step.props.entity }
              : step.props,
          })),
        },
      ];
    });
  }

  private modelHooks(entities: BusEntity[]): Array<Record<string, unknown>> {
    const tableOf = this.tableResolver(entities);
    return (this.options.compiledHooks ?? []).flatMap((hook) => {
      const tableName = tableOf(hook.entity);
      if (!tableName) return [];
      return [{ tableName, type: hook.type, handler: hook.handler, status: hook.status ?? "" }];
    });
  }

  /** Every `%%trigger`, under the entity as the ERD spells it. */
  private modelTriggers(entities: BusEntity[]): Array<Record<string, string>> {
    const tableOf = this.tableResolver(entities);
    const sagas = this.options.compiledSagas ?? [];
    return (this.options.compiledTriggers ?? []).map((trigger) => {
      const tableName = tableOf(trigger.entity) ?? "";
      return {
        key: trigger.key,
        kind: trigger.kind,
        spec: trigger.spec,
        handler: trigger.handler,
        entity: entities.find((entity) => entity.tableName === tableName)?.name ?? trigger.entity,
        // The handler's stub starts the workflow of its own name, when the model has one.
        workflow: sagas.some((saga) => saga.name === trigger.handler) ? trigger.handler : "",
      };
    });
  }

  /** The moves `%%rbac role:… on <Entity>.<event>` gives to roles, one row per drawn edge. */
  private moveGrants(entities: BusEntity[]): Array<Record<string, unknown>> {
    const tables = new Set(entities.map((entity) => entity.tableName));
    return (this.options.compiledRbac?.transitions ?? [])
      .filter((grant) => tables.has(grant.tableName))
      .flatMap((grant) =>
        grant.edges.map((edge) => ({
          tableName: grant.tableName,
          event: grant.transition,
          from: edge.from,
          to: edge.to,
          roles: grant.roles,
        }))
      );
  }

  // ── writers ───────────────────────────────────────────────────────────────

  private async writeRootFiles(testsDir: string, context: Record<string, unknown>): Promise<void> {
    for (const file of ROOT_FILES) {
      const content = await this.renderTemplate(`${file}.hbs`, context);
      await fs.writeFile(path.join(testsDir, file), content);
    }

    for (const file of EXECUTABLE_FILES) {
      // chmod is best-effort — Windows and some CI filesystems reject it.
      await fs.chmod(path.join(testsDir, file), 0o755).catch(() => {});
    }
  }

  private async writeUi(testsDir: string, context: Record<string, unknown>): Promise<void> {
    await fs.mkdir(path.join(testsDir, "ui"), { recursive: true });
    for (const file of UI_FILES) {
      const content = await this.renderTemplate(`ui/${file}.hbs`, context);
      await fs.writeFile(path.join(testsDir, "ui", file), content);
    }
  }

  private async writeHarness(testsDir: string, context: Record<string, unknown>): Promise<void> {
    for (const file of HARNESS_FILES) {
      const content = await this.renderTemplate(`harness/${file}.hbs`, context);
      await fs.writeFile(path.join(testsDir, "harness", file), content);
    }

    // The language's own reading of a schedule and of a field's logic, as the application carries it.
    for (const file of ["cron.ts", "field-logic.ts"]) {
      const source = path.join(this.templateDir, "../../common", file);
      await fs.copyFile(source, path.join(testsDir, "harness", file));
    }

    for (const file of STATIC_HARNESS_FILES) {
      await fs.writeFile(
        path.join(testsDir, "harness", file),
        await this.component(`harness/${file}`)
      );
    }
  }

  private async writeSharedSuites(
    testsDir: string,
    context: Record<string, unknown>
  ): Promise<void> {
    for (const file of SHARED_SUITES) {
      const content = await this.renderTemplate(`suites/${file}.hbs`, context);
      await fs.writeFile(path.join(testsDir, "suites", file), content);
    }
    for (const file of APP_MCP_SUITES) {
      const target = path.join(testsDir, "suites", file);
      if (this.options.headless === true) {
        await fs.writeFile(target, await this.renderTemplate(`suites/${file}.hbs`, context));
      } else {
        await fs.rm(target, { force: true });
      }
    }
    for (const file of MOBILE_SUITES) {
      const target = path.join(testsDir, "suites", file);
      if (this.options.mobile === true) {
        await fs.writeFile(target, await this.renderTemplate(`suites/${file}.hbs`, context));
      } else {
        await fs.rm(target, { force: true });
      }
    }
    for (const file of HEADLESS_SUITES) {
      const target = path.join(testsDir, "suites", file);
      if (context.hasMcp === true) {
        await fs.writeFile(target, await this.renderTemplate(`suites/${file}.hbs`, context));
      } else {
        // A regeneration without the flag must not leave the suite of the one before it.
        await fs.rm(target, { force: true });
      }
    }
  }

  /**
   * One CRUD file and one rules file per entity, so a failure names the entity
   * that broke instead of collapsing every entity into one suite.
   *
   * Filenames carry the group's numeric prefix (03 for CRUD, 05 for rules) so
   * the runner's filename sort keeps them in the intended position relative to
   * the shared suites.
   */
  private async writePerEntitySuites(
    testsDir: string,
    entities: BusEntity[],
    context: Record<string, unknown>
  ): Promise<void> {
    // An entity, a flow or a workflow that has left the model takes its suites with it, and so
    // do the two suites that held every flow and every workflow before these were per entity.
    const suitesDir = path.join(testsDir, "suites");
    for (const name of await fs.readdir(suitesDir)) {
      if (PER_ENTITY_SUITE.test(name)) await fs.rm(path.join(suitesDir, name));
    }

    const tables = (list: unknown) =>
      new Set((list as Array<{ tableName: string }>).map((item) => item.tableName));
    const flows = tables(context.stateMachines);
    const workflows = new Set([...tables(context.modelWorkflows), ...tables(context.modelHooks)]);

    for (const entity of entities) {
      const slug = entity.tableName.replace(/^bus_/, "").replace(/[^a-z0-9]+/gi, "-");
      const entityContext = { ...context, entity };

      // A tab the model made read-only or insert-less: the API refuses the
      // writes the CRUD and rules suites make, so its suite asserts the refusal.
      const tab = (entity as { tab?: { readOnly?: boolean; insert?: boolean } }).tab;
      if (tab?.readOnly || tab?.insert === false) {
        const locked = await this.renderTemplate("suites/locked-entity.test.ts.hbs", entityContext);
        await fs.writeFile(path.join(testsDir, "suites", `03-crud.${slug}.test.ts`), locked);
        continue;
      }

      const crud = await this.renderTemplate("suites/crud-entity.test.ts.hbs", entityContext);
      await fs.writeFile(path.join(testsDir, "suites", `03-crud.${slug}.test.ts`), crud);

      const rules = await this.renderTemplate("suites/rules-entity.test.ts.hbs", entityContext);
      await fs.writeFile(path.join(testsDir, "suites", `05-rules.${slug}.test.ts`), rules);

      for (const [name, template, wanted] of [
        ["35-status-flow", "status-flow-entity", flows],
        ["36-workflows", "workflows-entity", workflows],
      ] as const) {
        if (!wanted.has(entity.tableName)) continue;
        const text = await this.renderTemplate(`suites/${template}.test.ts.hbs`, entityContext);
        await fs.writeFile(path.join(suitesDir, `${name}.${slug}.test.ts`), text);
      }
    }
  }
}

export default BunE2ETestGenerator;

/** A Create step's `fields:` as column → source; one that cannot be read copies nothing. */
function createdFields(fields: string | undefined): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(fields ?? "{}");
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/**
 * Carry a column's declared `%%field … min:` / `max:` / `updatable: false` onto its
 * test metadata.
 *
 * `entityToBusEntity` keeps no dictionary properties, and the API refuses a number
 * outside them (400 "must be at most 1"), so a factory that invents 60580 for
 * `AssayRun.z_prime max: 1` failed every CRUD, bulk-seed and benchmark write of that
 * entity. It refuses an update that changes a non-updatable column the same way, so
 * a suite that edits `PATIENT.medical_record_number` failed every update of a
 * patient. Rule ceilings are merged on top in `withValueCeilings`.
 */
const FORMATS: Record<number, string> = {
  [ReferenceType.EMAIL]: "email",
  [ReferenceType.PHONE]: "phone",
  [ReferenceType.URL]: "url",
  [ReferenceType.COLOR]: "color",
};

function withDeclaredBounds(busEntity: BusEntity, entity: Entity): BusEntity {
  const bounds = new Map<string, Record<string, unknown>>();
  for (const attribute of entity.attributes ?? []) {
    const props = attribute.fieldProperties ?? {};
    const logic = {
      ...(attribute.displayLogic ? { display: attribute.displayLogic } : {}),
      ...(attribute.readOnlyLogic ? { readonly: attribute.readOnlyLogic } : {}),
      ...(attribute.mandatoryLogic ? { mandatory: attribute.mandatoryLogic } : {}),
    };
    const min = typeof props.min === "number" ? props.min : undefined;
    const max = typeof props.max === "number" ? props.max : undefined;
    const fixed = props.updatable === false;
    const ruled = Object.keys(logic).length > 0;
    const noInput = props.active === false || props.heading === true;
    const format = FORMATS[attributeReferenceId(attribute, entity.primaryKey)];
    const found = {
      ...(min === undefined ? {} : { minValue: min }),
      ...(max === undefined ? {} : { maxValue: max }),
      ...(min === undefined && max === undefined ? {} : { bounds: { min, max } }),
      ...(fixed ? { updatable: false as const } : {}),
      ...(ruled ? { logic } : {}),
      ...(noInput ? { noInput: true as const } : {}),
      ...(props.default === undefined ? {} : { hasDefault: true as const }),
      ...(format ? { format } : {}),
    };
    if (Object.keys(found).length > 0) bounds.set(attribute.name, found);
  }
  if (bounds.size === 0) return busEntity;
  return {
    ...busEntity,
    attributes: (busEntity.attributes ?? []).map((attribute) => {
      const found = bounds.get(attribute.name);
      return found ? { ...attribute, ...found } : attribute;
    }),
  } as BusEntity;
}
