/**
 * Full Stack Generator
 *
 * Orchestrates generation of complete full-stack applications:
 * - tanstackjs-nestjs: NestJS + TanStack Start (Modern Web Stack)
 *
 * Generates both backend and frontend with Application Dictionary
 * infrastructure and runtime UI configuration support.
 */

import * as fs from "node:fs/promises";
import { selectHeadless, writeHeadlessReporting } from "./tanstack-start-nestjs/headless-reporting";
import { writeAssistant } from "./tanstack-start-nestjs/vendor-assistant";
import {
  findReportingSource,
  REPORTING_DOCKERIGNORE,
  selectPlatformSource,
  writeReportingPlatform,
} from "./tanstack-start-nestjs/vendor-reporting";
import * as path from "node:path";
import type { Entity, EntityEnum, Relationship } from "@appwithai/core/types";
import type { CompiledHook } from "../hooks";
import type { CompiledTrigger } from "../triggers";
import type { EntityCategory } from "../parsers/category.parser";
import type { CompiledRbac } from "../rbac";
import type { ReportingPack } from "../reporting/pack";
import type { CompiledReport } from "../reports";
import type { CompiledRule } from "../rules";
import type { CompiledSaga, CompiledWorkflow } from "../workflows";
import { DEFAULT_FRONTEND_PORT } from "./ports";
import type { StackOption } from "./stack-option";
import {
  NestJsBackendGenerator,
  type NestJsBackendOptions,
} from "./tanstack-start-nestjs/nestjs-backend.generator";
import {
  TanStackStartFrontendGenerator,
  type TanStackStartFrontendOptions,
} from "./tanstack-start-nestjs/tanstack-start-frontend.generator";
import { BunE2ETestGenerator } from "./tests/bun-e2e.generator";

/**
 * Re-exported, not defined here.
 *
 * `pipeline/parse-model.ts` needs it and nothing else from this file, and this
 * file pulls in every generator plus Handlebars — see `stack-option.ts` for
 * what that cost.
 */
export type { StackOption } from "./stack-option";
export type AIAddonOption = "none" | "basic" | "advanced";

export interface FullStackGeneratorOptions {
  stackOption: StackOption;
  projectName: string;
  projectVersion: string;
  projectDescription: string;
  outputDir: string;
  port: number;
  frontendPort?: number;

  // AI Natural Language Add-on (optional)
  aiNlAddon?: AIAddonOption;
  aiNlProvider?: "anthropic" | "openai";
  aiNlModel?: string;

  // Skip network CLI scaffolding; generate purely from bundled templates.
  skipCliScaffold?: boolean;

  // tanstackjs-nestjs specific
  tanstackStartNestjs?: {
    backend: Partial<NestJsBackendOptions>;
    frontend: Partial<TanStackStartFrontendOptions>;
  };

  skipFrontend?: boolean;
  skipBackend?: boolean;

  /** Skip generation of the bun:test E2E suite in <outputDir>/tests. */
  skipTests?: boolean;
  /**
   * Put the chat assistant in the project (`assistant/`, its compose overlay and gateway, a `.env`
   * that enables them) and build the reporting platform for the `/report` prefix the gateway routes.
   * Off by default: a project generated without it is unchanged.
   */
  chat?: boolean;
  /** The project has a phone app (written by the pipeline, `mobile.ts`); the README says so. */
  mobile?: boolean;
  /** Copy `reporting/` into `reporting/platform/` (default) or let the Dockerfile fetch it. */
  vendorReporting?: boolean;
  /**
   * Application Dictionary entity categories parsed from the model's
   * `%%category` directives. Falls back to a single "General" default.
   */
  categories?: EntityCategory[];
  /** `%%enum` declarations bound to columns, each with its list reference id. */
  modelEnums?: EntityEnum[];

  /**
   * Business rules compiled from the model's `%%rule` sections. Seeded into
   * sys_rule_definitions so a rule authored in EML is enforced by the app.
   */
  compiledRules?: CompiledRule[];
  /**
   * Lifecycle handlers declared by the model's `%%hook` directives. Generated
   * as per-entity handler modules the bus service runs around each operation.
   */
  compiledHooks?: CompiledHook[];
  /** `%%trigger` schedules and webhooks. */
  compiledTriggers?: CompiledTrigger[];
  /** Status machines compiled from the model's state workflows. */
  compiledWorkflows?: CompiledWorkflow[];
  /** Multi-step processes compiled from the model's `kind: saga` workflows. */
  compiledSagas?: CompiledSaga[];
  /**
   * Role restrictions from the model's `%%rbac` directives — CRUD operations
   * and state transitions. Seeded and enforced by the generated guard.
   */
  compiledRbac?: CompiledRbac;
  /**
   * Questions compiled from the model's `%%report` directives. Seeded into
   * sys_report and answered by the generated application against its own
   * database — the reports section a reader opens under Admin.
   */
  compiledReports?: CompiledReport[];
  /** `%%config` — the application's own settings, over the seeded defaults. */
  modelConfig?: Record<string, string>;
  /** Include the MCP 2026-07-28 headless server module (POST /mcp). */
  headless?: boolean;
  /** Records the bulk-seed suite creates per entity (default 1000). */
  recordsPerEntity?: number;
  /**
   * The reporting layer this project ships beside itself — saved queries,
   * report and chart definitions, a dashboard, and one reporting role per
   * `%%rbac` role.
   *
   * Written to `reporting/reporting-pack.json`, and read by the Enterprise
   * Reporting platform that the generated `docker-compose.yml` brings up next
   * to the application. Absent means no reporting services are emitted, which
   * is what a model with no entities would get.
   */
  reportingPack?: ReportingPack;
}

export class FullStackGenerator {
  private options: FullStackGeneratorOptions;

  constructor(options: FullStackGeneratorOptions) {
    this.options = options;
  }

  /**
   * Generate complete full-stack application
   */
  async generate(entities: Entity[], relationships: Relationship[]): Promise<void> {
    const outputDir = this.options.outputDir;

    // Create root directory
    await fs.mkdir(outputDir, { recursive: true });

    // Generate based on stack option
    await this.generateTanStackStartNestjs(entities, relationships, outputDir);

    // Generate shared files
    await this.generateSharedFiles(outputDir);

    console.log(`\n✅ Full-stack application generated at: ${outputDir}`);
    console.log(`   Stack: ${this.getStackDescription()}`);
    console.log(`   Entities: ${entities.length}`);
    console.log(`   Relationships: ${relationships.length}`);
    if (this.options.aiNlAddon && this.options.aiNlAddon !== "none") {
      console.log(
        `   AI NL Add-on: ${this.options.aiNlAddon} (${this.options.aiNlProvider || "anthropic"})`
      );
    }

    // The type check is NOT run here. It shells out to the generated package
    // scripts, and at this point nothing is installed — so it would report
    // errors on every generation regardless of the code, a signal that cannot
    // distinguish a missing dependency from a real finding. The CLI runs it
    // after the install step instead; see `runTypeChecks`.
  }

  /**
   * Generate tanstackjs-nestjs: TanStack Start + NestJS
   */
  private async generateTanStackStartNestjs(
    entities: Entity[],
    relationships: Relationship[],
    outputDir: string
  ): Promise<void> {
    const backendDir = path.join(outputDir, "backend");
    const frontendDir = path.join(outputDir, "frontend");

    // AI NL Add-on config (passed to templates)
    const aiConfig = {
      aiNlAddon: this.options.aiNlAddon || "none",
      aiNlProvider: this.options.aiNlProvider || "anthropic",
      aiNlModel: this.options.aiNlModel || "claude-sonnet-4-20250514",
    };

    // Backend options
    const backendOptions: NestJsBackendOptions = {
      projectName: this.options.projectName,
      projectVersion: this.options.projectVersion,
      projectDescription: this.options.projectDescription,
      databaseType: "postgresql",
      port: this.options.port,
      frontendPort: this.options.frontendPort ?? DEFAULT_FRONTEND_PORT,
      enableSwagger: true,
      enableCors: true,
      skipCliScaffold: this.options.skipCliScaffold,
      categories: this.options.categories,
      modelEnums: this.options.modelEnums,
      compiledRules: this.options.compiledRules,
      compiledHooks: this.options.compiledHooks,
      compiledTriggers: this.options.compiledTriggers,
      compiledWorkflows: this.options.compiledWorkflows,
      compiledSagas: this.options.compiledSagas,
      compiledRbac: this.options.compiledRbac,
      compiledReports: this.options.compiledReports,
      modelConfig: this.options.modelConfig,
      headless: this.options.headless,
      ...aiConfig,
      ...this.options.tanstackStartNestjs?.backend,
    };

    if (!this.options.skipBackend) {
      console.log("📦 Generating NestJS backend...");
      const backendGenerator = new NestJsBackendGenerator(backendOptions);
      await backendGenerator.generate(entities, relationships, backendDir);
    }

    if (!this.options.skipFrontend) {
      const frontendOptions: TanStackStartFrontendOptions = {
        projectName: this.options.projectName,
        projectVersion: this.options.projectVersion,
        projectDescription: this.options.projectDescription,
        apiBaseUrl: `http://localhost:${this.options.port}`,
        frontendPort: this.options.frontendPort ?? DEFAULT_FRONTEND_PORT,
        enableDarkMode: false,
        stackOption: this.options.stackOption as "tanstackjs-nestjs" | "tanstack-start-nestjs",
        skipCliScaffold: this.options.skipCliScaffold,
        // The front end enforces nothing, but its sign-in screen names the
        // accounts the backend seed created — from the same derivation, so the
        // two cannot drift into offering an address that does not exist.
        compiledRbac: this.options.compiledRbac,
        // The reports screen is a front-end route; it needs to know whether the
        // model declared any, so an application generated from a model with no
        // `%%report` says the model declared none rather than showing an empty
        // table that reads like a failed query.
        compiledReports: this.options.compiledReports,
        // The form reads each record's lifecycle from the same module the API does.
        compiledWorkflows: this.options.compiledWorkflows,
        ...aiConfig,
        ...this.options.tanstackStartNestjs?.frontend,
      };

      console.log("📦 Generating TanStack Start frontend...");
      const frontendGenerator = new TanStackStartFrontendGenerator(frontendOptions);
      await frontendGenerator.generate(entities, relationships, frontendDir);
    }

    if (!this.options.skipTests) {
      console.log("🧪 Generating bun:test E2E suite...");
      const testGenerator = new BunE2ETestGenerator({
        projectName: this.options.projectName,
        projectVersion: this.options.projectVersion,
        projectDescription: this.options.projectDescription,
        port: this.options.port,
        frontendPort: this.options.frontendPort ?? DEFAULT_FRONTEND_PORT,
        recordsPerEntity: this.options.recordsPerEntity,
        // What the model declared, handed to the suites as data so they can
        // check the running application against it rather than against the
        // dictionary the same generator wrote.
        modelEnums: this.options.modelEnums,
        compiledWorkflows: this.options.compiledWorkflows,
        // The access suite drives every %%rbac rule as the role it names, so it
        // needs both the rules and the addresses the seeds gave those roles.
        compiledRbac: this.options.compiledRbac,
        // The reports suite runs the model's own SQL against the schema this
        // same run emitted — the one pairing nothing else checks.
        compiledReports: this.options.compiledReports,
        // A refusing rule's ceiling keeps the numbers the suites invent legal.
        compiledRules: this.options.compiledRules,
        // The reporting suites hold the platform to this pack.
        reportingPack: this.options.reportingPack,
        headless: this.options.headless,
        mobile: Boolean(this.options.mobile),
      });
      await testGenerator.generate(entities, relationships, outputDir);
    }
  }

  /**
   * Generate shared configuration files
   */
  private async generateSharedFiles(outputDir: string): Promise<void> {
    // Root package.json for monorepo
    const rootPackageJson = {
      name: this.options.projectName,
      version: this.options.projectVersion,
      description: this.options.projectDescription,
      private: true,
      workspaces: this.options.skipTests
        ? ["backend", "frontend"]
        : ["backend", "frontend", "tests"],
      scripts: {
        dev: 'concurrently "bun run dev:backend" "bun run dev:frontend"',
        "dev:backend": "cd backend && bun run start:dev",
        "dev:frontend": "cd frontend && bun run dev",
        build: "bun run build:backend && bun run build:frontend",
        "build:backend": "cd backend && bun run build",
        "build:frontend": "cd frontend && bun run build",
        "db:migrate": "cd backend && bun run migrate",
        "db:seed": "cd backend && bun run seed",
        "db:setup": "cd backend && bun run db:setup",
        test: "bun run test:backend && bun run test:frontend",
        "test:backend": "cd backend && bun run test",
        "test:frontend": "cd frontend && bun run test",
        // End-to-end suites run on bun:test and start the backend themselves.
        "test:e2e": "cd tests && bun run test",
        "test:e2e:fast": "cd tests && bun run test:fast",
        "test:e2e:attach": "cd tests && bun run test:attach",
        "test:all": "bun run test && bun run test:e2e",
      },
      devDependencies: {
        concurrently: "^8.2.0",
      },
      overrides: {
        "@tanstack/router-generator": "1.97.1",
        "@tanstack/router-plugin": "1.97.1",
        "@tanstack/start-plugin": "1.97.19",
        "@tanstack/server-functions-plugin": "1.97.19",
        "@tanstack/react-cross-context": "1.97.18",
        "@tanstack/directive-functions-plugin": "1.97.19",
        "@tanstack/virtual-file-routes": "1.97.8",
      },
    };

    await fs.writeFile(
      path.join(outputDir, "package.json"),
      JSON.stringify(rootPackageJson, null, 2)
    );

    // README.md
    const readme = this.generateReadme();
    await fs.writeFile(path.join(outputDir, "README.md"), readme);

    // .gitignore
    const gitignore = `# Dependencies
node_modules/

# Build output
dist/
.next/
out/

# Generated by TanStack Router on dev/build — never edit or commit
frontend/src/routeTree.gen.ts

# Environment files
.env
.env.local
.env.*.local

# IDE
.vscode/
.idea/
*.swp
*.swo

# OS files
.DS_Store
Thumbs.db

# Logs
*.log
npm-debug.log*

# Database
*.db
*.sqlite

# What a test run leaves behind. The metrics reports and the seed manifest name
# the rows one particular run created, on one particular database — committing
# them would put a second developer's ids in everyone's tree, and the next run
# rewrites them anyway.
test-results/
tests/.e2e-seed-manifest.json

# The phone app as it is built and run here (mobile/run-mobile.ts).
mobile/.build/
mobile/.checkout/

# Seeded accounts for the sign-in screen — demo data, never commit.
password_list.txt
reporting/password_list.txt
`;
    await fs.writeFile(path.join(outputDir, ".gitignore"), gitignore);

    // Container assets: the compose file that runs the split services, the
    // root Dockerfile that packages the whole application as one image, and the
    // start script that image runs.
    await this.writeContainerFiles(outputDir);

    // The reporting application this project ships beside itself.
    await this.writeReportingFiles(outputDir);
    // The compose file names MCP_STATE_SECRET as required once the MCP server is on, so the secret
    // is written beside it, once.
    if (this.options.headless === true && this.options.reportingPack) {
      const { changed } = await writeHeadlessReporting(outputDir);
      if (changed) {
        console.log(
          "🔑 Reporting MCP: MCP_STATE_SECRET written to .env (POST /api/mcp, REPORTING_MCP_ENABLED=1)"
        );
      }
    }
    if (this.options.chat) await this.writeAssistantFiles(outputDir);

    // The file the sign-in screens read at runtime to list seeded accounts.
    await this.writePasswordList(outputDir);

    // Copy GitHub Actions workflows
    await this.copyGitHubWorkflows(outputDir);
  }

  /**
   * Render the root-level container files.
   *
   * These use plain substitution rather than Handlebars: the templates are YAML
   * and shell, both of which are full of braces of their own, and compiling
   * them would mean escaping every one. The placeholders here are a fixed,
   * documented handful.
   *
   * A missing template is a warning, not a failure — an application that cannot
   * be containerised is still an application, and the generate step should not
   * die over it.
   */
  private async writeContainerFiles(outputDir: string): Promise<void> {
    const files: Array<{ template: string; output: string; executable?: boolean }> = [
      { template: "docker-compose.yml.hbs", output: "docker-compose.yml" },
      { template: "Dockerfile.hbs", output: "Dockerfile" },
      // Every service builds from the project root, so the context is the whole
      // tree. Without this the daemon receives node_modules and .git first.
      { template: ".dockerignore.hbs", output: ".dockerignore" },
      // Compose reads `.env` from the project root. This is the file the
      // reader copies to it — the AI endpoint and the secrets, which are the
      // two things no default can supply.
      { template: ".env.example.root.hbs", output: ".env.example" },
      { template: "docker-start.sh.hbs", output: "docker-start.sh", executable: true },
      { template: "start.sh.hbs", output: "start.sh", executable: true },
      { template: "stop.sh.hbs", output: "stop.sh", executable: true },
      // The collector the `observability` compose profile mounts. Plain YAML: no placeholders.
      {
        template: "observability/otel-collector.yaml.hbs",
        output: "observability/otel-collector.yaml",
      },
    ];

    // The Dockerfile copies this directory unconditionally, so it has to exist
    // even when nobody has put a certificate in it.
    const certsDir = path.join(outputDir, "docker", "ca-certificates");
    await fs.mkdir(certsDir, { recursive: true });
    await fs.writeFile(
      path.join(certsDir, ".gitkeep"),
      "Certificates placed here are trusted while the image builds.\n" +
        "Needed only behind a TLS-intercepting proxy. See the Dockerfile.\n"
    );

    const backendPort = this.options.port;
    const frontendPort = this.options.frontendPort ?? DEFAULT_FRONTEND_PORT;
    const projectId = this.options.projectName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const projectSnake = this.options.projectName.toLowerCase().replace(/[^a-z0-9]+/g, "_");

    const render = (content: string): string =>
      // The `e2e` service builds the `tests/` project, which `skipTests` leaves out.
      selectHeadless(
        this.options.skipTests
          ? content.replace(/\n  # <e2e>[\s\S]*?# <\/e2e>\n/, "\n")
          : content.replace(/\n  # <\/?e2e>/g, ""),
        this.options.headless === true && this.options.reportingPack !== undefined
      )
        .replace(/\{\{project\.name \| replace '-' '_'\}\}/g, projectSnake)
        .replace(/\{\{project\.name\}\}/g, this.options.projectName)
        .replace(/\{\{project\.id\}\}/g, projectId)
        .replace(/\{\{project\.backendPort\}\}/g, String(backendPort))
        .replace(/\{\{project\.frontendPort\}\}/g, String(frontendPort));

    for (const file of files) {
      try {
        const templateDir = await this.findTemplatesDir();
        const source = path.join(templateDir, "tanstack-start-nestjs", file.template);
        const rendered = render(await fs.readFile(source, "utf-8"));
        const destination = path.join(outputDir, file.output);
        await fs.mkdir(path.dirname(destination), { recursive: true });
        await fs.writeFile(destination, rendered);
        // chmod is best-effort: Windows and some CI filesystems reject it.
        if (file.executable) await fs.chmod(destination, 0o755).catch(() => {});
      } catch (error) {
        console.warn(`${file.output} generation skipped: ${(error as Error).message}`);
      }
    }
  }

  /**
   * `password_list.txt` at the project root.
   *
   * Both sign-in screens (the main app and the reporting platform) read this
   * file at runtime via their own `GET /api/sys/demo-accounts` endpoints and
   * list the seeded accounts so a reader can click to fill the form. When the
   * file is absent or empty those screens show no accounts — which is the
   * right behaviour for a production deployment where someone has cleaned up.
   *
   * The file is never committed (`.gitignore` lists it) and must not be
   * hardcoded in source: it is demonstration data about one generation run.
   * The reporting directory gets a copy because its Docker build context is
   * `./reporting` and the report container needs the file at build time.
   */
  private async writePasswordList(outputDir: string): Promise<void> {
    const pack = this.options.reportingPack;
    if (!pack) return;

    const appAccounts = pack.access.roles.map((role) => ({
      email: role.appEmail,
      role: role.name,
      isAdmin: role.isAdmin,
      entities: role.isAdmin ? pack.access.entityTotal : role.tables.length,
    }));

    const reportAccounts = pack.access.roles.map((role) => ({
      email: role.email,
      role: role.name,
      isAdmin: role.isAdmin,
      tables: role.isAdmin ? pack.access.entityTotal : role.tables.length,
    }));

    const content =
      JSON.stringify(
        {
          app: appAccounts,
          appPassword: pack.access.appPassword,
          report: reportAccounts,
          reportPassword: pack.access.reportPassword,
        },
        null,
        2
      ) + "\n";

    await fs.writeFile(path.join(outputDir, "password_list.txt"), content);
    // Also write into reporting/ so the report Docker image (build context
    // `./reporting`) can COPY it without needing the project root.
    try {
      const reportingDir = path.join(outputDir, "reporting");
      await fs.mkdir(reportingDir, { recursive: true });
      await fs.writeFile(path.join(reportingDir, "password_list.txt"), content);
    } catch {
      // Non-fatal — the reporting image falls back to showing no accounts.
    }
  }

  /** `assistant/` and the `.env` that turns it on, for a project generated with `chat`. */
  private async writeAssistantFiles(outputDir: string): Promise<void> {
    const { files } = await writeAssistant(outputDir, await this.findTemplatesDir());
    console.log(
      `💬 Chat assistant: ${files} files in assistant/ — docker compose --profile chat up --build`
    );
  }

  /**
   * `reporting/` — the Enterprise Reporting platform, bundled.
   *
   * The platform's own source (`platform/`, copied from this repository's
   * `reporting/`), the pack derived from the model, a Dockerfile that builds
   * the platform from that copy (or fetches the same directory when there was
   * none to make), the PostgreSQL init that gives it a database of its own, and
   * a README naming both sets of accounts. The compose
   * file's `report` and `report-seeder` services are what use them.
   *
   * Skipped entirely when no pack was derived — a model with no entities has no
   * reporting layer, and emitting two compose services that fail to start is
   * worse than emitting none. The compose file still names them, and compose
   * is content to be told about a service whose build context is absent until
   * something asks for it, which is the same trade the `single` profile makes.
   */
  private async writeReportingFiles(outputDir: string): Promise<void> {
    const pack = this.options.reportingPack;
    if (!pack) return;

    const reportingDir = path.join(outputDir, "reporting");
    await fs.mkdir(path.join(reportingDir, "pg-init"), { recursive: true });

    // The pack. Pretty-printed on purpose: it is the one reporting artefact
    // this project contains, a reader will open it to see where a report came
    // from, and every line of it is derived from something the model declares.
    await fs.writeFile(
      path.join(reportingDir, "reporting-pack.json"),
      `${JSON.stringify(pack, null, 2)}\n`
    );

    // The platform itself, from this repository's `reporting/`. Where there is no copy to make (the
    // browser bundle's memory filesystem), the Dockerfile fetches the same directory instead.
    let vendored = false;
    try {
      // Not asked for: a copy left by an earlier generation into this directory goes, or the
      // Dockerfile (the fetched one) and the files beside it would describe different builds.
      if (this.options.vendorReporting === false) {
        await fs.rm(path.join(reportingDir, "platform"), { recursive: true, force: true });
        await fs.rm(path.join(reportingDir, ".dockerignore"), { force: true });
      }
      const source =
        this.options.vendorReporting === false
          ? null
          : await findReportingSource(await this.findTemplatesDir());
      if (source) {
        const files = await writeReportingPlatform(outputDir, source);
        await fs.writeFile(path.join(reportingDir, ".dockerignore"), REPORTING_DOCKERIGNORE);
        vendored = true;
        console.log(`📊 Reporting platform: ${files} files in reporting/platform/`);
      }
    } catch (error) {
      console.warn(
        `reporting/platform skipped, the image will fetch it: ${(error as Error).message}`
      );
    }

    const templates: Array<{ template: string; output: string; executable?: boolean }> = [
      { template: "reporting/Dockerfile.hbs", output: "reporting/Dockerfile" },
      {
        template: "reporting/pg-init/01-reporting-database.sh.hbs",
        output: "reporting/pg-init/01-reporting-database.sh",
        executable: true,
      },
      { template: "reporting/README.md.hbs", output: "reporting/README.md" },
    ];

    // The gateway serves the platform under /report, so with chat it is built for that prefix.
    if (this.options.chat) {
      templates.push({
        template: "reporting/subpath-overlay.ts",
        output: "reporting/subpath-overlay.ts",
      });
    }

    for (const file of templates) {
      try {
        const templateDir = await this.findTemplatesDir();
        const source = path.join(templateDir, "tanstack-start-nestjs", file.template);
        const rendered = this.renderReportingTemplate(
          selectPlatformSource(await fs.readFile(source, "utf-8"), vendored),
          pack
        );
        const destination = path.join(outputDir, file.output);
        await fs.writeFile(destination, rendered);
        if (file.executable) await fs.chmod(destination, 0o755).catch(() => {});
      } catch (error) {
        console.warn(`${file.output} generation skipped: ${(error as Error).message}`);
      }
    }
  }

  /**
   * Substitution for the reporting templates.
   *
   * Plain replacement rather than Handlebars, the same choice
   * `writeContainerFiles` makes and for the same reason: these are YAML, shell
   * and Markdown, all full of braces of their own. The account table is built
   * here because it is a loop over the pack, which a `.replace` cannot express
   * and which nothing else needs.
   */
  private renderReportingTemplate(content: string, pack: ReportingPack): string {
    // `# <chat>` … `# </chat>` is kept (markers stripped) with chat, removed without it.
    content = this.options.chat
      ? content.replace(/^# <\/?chat>\n/gm, "")
      : content.replace(/^# <chat>\n[\s\S]*?^# <\/chat>\n/gm, "");
    // `# <headless>` … `# </headless>`: the MCP section of the README, only with --with-headless.
    content = selectHeadless(content, this.options.headless === true);
    const projectId = this.options.projectName.toLowerCase().replace(/[^a-z0-9]+/g, "-");
    const projectSnake = this.options.projectName.toLowerCase().replace(/[^a-z0-9]+/g, "_");
    const frontendPort = this.options.frontendPort ?? DEFAULT_FRONTEND_PORT;

    const accounts = pack.access.roles
      .map((role) => {
        const tables = role.isAdmin
          ? `all ${pack.access.entityTotal}`
          : `${role.tables.length} of ${pack.access.entityTotal}`;
        return `| \`${role.name}\` | \`${role.appEmail}\` | \`${role.email}\` | ${tables} |`;
      })
      .join("\n");

    return content
      .replace(/\{\{reporting\.accounts\}\}/g, accounts)
      .replace(/\{\{reporting\.queries\}\}/g, String(pack.queries.length))
      .replace(/\{\{reporting\.reports\}\}/g, String(pack.reports.length))
      .replace(/\{\{reporting\.charts\}\}/g, String(pack.charts.length))
      .replace(/\{\{reporting\.dashboards\}\}/g, String(pack.dashboards.length))
      .replace(/\{\{reporting\.roles\}\}/g, String(pack.access.roles.length))
      .replace(/\{\{reporting\.appPassword\}\}/g, pack.access.appPassword)
      .replace(/\{\{reporting\.reportPassword\}\}/g, pack.access.reportPassword)
      .replace(/\{\{project\.name \| replace '-' '_'\}\}/g, projectSnake)
      .replace(/\{\{project\.name\}\}/g, this.options.projectName)
      .replace(/\{\{project\.id\}\}/g, projectId)
      .replace(/\{\{project\.frontendPort\}\}/g, String(frontendPort));
  }

  /** Public for the pipeline, which finds the phone app's source beside the templates. */
  async findTemplatesDir(): Promise<string> {
    const cwd = process.cwd();
    const candidates = [
      // When cwd is the generator package (bun --filter mode)
      path.join(cwd, "templates"),
      // When cwd is workspace root
      path.join(cwd, "packages/generator/templates"),
      // Navigate up 3 from packages/generator to workspace root, then back
      path.join(cwd, "../../../packages/generator/templates"),
      path.join(cwd, "../../packages/generator/templates"),
      // __dirname relative (dist/cli/ → up to package root → templates)
      path.join(__dirname, "../../templates"),
      path.join(__dirname, "../../../templates"),
    ];
    for (const c of candidates) {
      try {
        const s = await fs.stat(c);
        if (s.isDirectory()) return c;
      } catch {
        /* continue */
      }
    }
    return candidates[0]!;
  }

  /**
   * Copy GitHub Actions workflow templates to the output directory
   */
  private async copyGitHubWorkflows(outputDir: string): Promise<void> {
    const workflowsDir = path.join(outputDir, ".github", "workflows");
    await fs.mkdir(workflowsDir, { recursive: true });

    if (this.options.stackOption === "tanstackjs-nestjs") {
      console.log("📋 Setting up GitHub Actions workflows...");

      // Find the templates directory by traversing up from the dist directory
      let templatesDir = path.resolve(__dirname, "../../../templates");

      // If __dirname doesn't point to the right place, try to find the root
      if (!(await this.directoryExists(templatesDir))) {
        // Try alternate paths
        const currentDir = process.cwd();
        const possiblePaths = [
          path.join(currentDir, "packages/generator/templates"),
          path.join(currentDir, "../packages/generator/templates"),
          path.join(currentDir, "../../packages/generator/templates"),
        ];

        for (const possiblePath of possiblePaths) {
          if (await this.directoryExists(possiblePath)) {
            templatesDir = possiblePath;
            break;
          }
        }
      }

      // Copy frontend workflows
      try {
        const frontendWorkflowsSource = path.join(
          templatesDir,
          "tanstack-start-nestjs/frontend/.github/workflows"
        );

        if (await this.directoryExists(frontendWorkflowsSource)) {
          const entries = await fs.readdir(frontendWorkflowsSource);
          for (const entry of entries) {
            if (entry.endsWith(".hbs")) {
              const source = path.join(frontendWorkflowsSource, entry);
              const destName = entry.replace(".hbs", "");
              const dest = path.join(workflowsDir, destName);
              const content = await fs.readFile(source, "utf-8");
              const rendered = this.renderWorkflowTemplate(content);
              await fs.writeFile(dest, rendered);
              console.log(`   ✓ Created frontend workflow: ${destName}`);
            }
          }
        }
      } catch (_e) {
        // Workflows may not exist yet
      }

      // Copy backend workflows
      try {
        const backendWorkflowsSource = path.join(
          templatesDir,
          "tanstack-start-nestjs/backend/.github/workflows"
        );

        if (await this.directoryExists(backendWorkflowsSource)) {
          const entries = await fs.readdir(backendWorkflowsSource);
          for (const entry of entries) {
            if (entry.endsWith(".hbs")) {
              const source = path.join(backendWorkflowsSource, entry);
              const destName = `backend-${entry.replace(".hbs", "")}`;
              const dest = path.join(workflowsDir, destName);
              const content = await fs.readFile(source, "utf-8");
              const rendered = this.renderWorkflowTemplate(content);
              await fs.writeFile(dest, rendered);
              console.log(`   ✓ Created backend workflow: ${destName}`);
            }
          }
        }
      } catch (_e) {
        // Workflows may not exist yet
      }
    }
  }

  /**
   * Check if a directory exists
   */
  private async directoryExists(dir: string): Promise<boolean> {
    try {
      const stat = await fs.stat(dir);
      return stat.isDirectory();
    } catch {
      return false;
    }
  }

  /**
   * Render template variables in workflow files
   */
  private renderWorkflowTemplate(content: string): string {
    return content
      .replace(/\{\{project\.name\}\}/g, this.options.projectName)
      .replace(
        /\{\{project\.id\}\}/g,
        this.options.projectName.toLowerCase().replace(/[^a-z0-9]+/g, "-")
      )
      .replace(/\{\{project\.version\}\}/g, this.options.projectVersion)
      .replace(/\{\{project\.description\}\}/g, this.options.projectDescription);
  }

  /**
   * Generate README content
   */
  private generateReadme(): string {
    const stackInfo =
      "- **Backend**: NestJS + Fastify + Kysely\n- **Frontend**: TanStack Start + Shadcn UI + TanStack Query/Table/Form";

    return `# ${this.options.projectName}

${this.options.projectDescription}

## Tech Stack

${stackInfo}

## Two applications

\`docker compose up --build\` brings up **two** applications, not one:

| | |
|---|---|
| http://localhost:${this.options.frontendPort ?? DEFAULT_FRONTEND_PORT} | **${this.options.projectName}** — this application |
| http://localhost:3100 | **Enterprise Reporting** — its reports, charts and dashboard |

The second is the Enterprise Reporting platform, pointed at this application's
database and seeded with the reporting layer derived from the same model. It has
**its own sign-in and its own accounts**: a role here decides which of this
application's tables your queries may *read*, where a role in the application
decides what you may *do* to a record. The names line up; neither password works
on the other side.

\`reporting/README.md\` names both sets of accounts, says what is in the pack,
and explains what to set before the first start.
${
  this.options.mobile
    ? `
## On a phone

This application also has a phone app, on http://localhost:4090. \`./start.sh\` starts it, and so
does \`docker compose up --build\`. Sign in with the same e-mail and password: it shows and does what
your roles allow here, and nothing more. \`mobile/README.md\` says how to open it on a real phone.
`
    : ""
}
## Features

- **Compiere-style Application Dictionary**: Runtime-configurable UI via sys_field metadata
- **sys_ Tables**: System/dictionary tables for configuration
- **bus_ Tables**: Business entity tables generated from ERD
- **Dynamic UI**: Form and table layouts driven by seq_no ordering
- **Admin Interface**: Drag-drop field reordering with immediate effect
- **ETag Concurrency**: Optimistic locking for safe concurrent edits

## Getting Started

### Prerequisites

- **Bun.js 1.5.0** (REQUIRED runtime — exact version)
- PostgreSQL 14+

### Installation

\`\`\`bash
# Install dependencies (run from the workspace root)
bun install

# Setup environment
cp backend/.env.example backend/.env
# Edit .env with your database credentials

# Run migrations and seed
cd backend && bun run db:setup
\`\`\`

### Development

\`\`\`bash
# Start both backend and frontend
bun run dev

# Or start individually
bun run dev:backend   # API on http://localhost:${this.options.port}
bun run dev:frontend  # App on http://localhost:${this.options.frontendPort ?? DEFAULT_FRONTEND_PORT}
\`\`\`

### Production Build

\`\`\`bash
bun run build
\`\`\`

## Project Structure

\`\`\`
${this.options.projectName}/
├── backend/           # NestJS API
│   ├── src/
│   │   ├── modules/
│   │   │   ├── sys/   # Application Dictionary modules
│   │   │   └── bus/   # Business entity modules
│   │   └── ...
│   ├── migrations/    # Database migrations
│   └── seeds/         # Seed data
├── frontend/          # TanStack Start App
│   ├── src/routes/
│   └── ...
└── package.json       # Root workspace config
\`\`\`

## Runtime UI Configuration

The UI layout can be modified at runtime through the admin interface:

1. Navigate to /admin
2. Select an entity to configure
3. Drag and drop fields to reorder
4. Changes take effect immediately

Field ordering is controlled by:
- \`seq_no\`: Order in detail forms
- \`seq_no_grid\`: Order in list/table views

## License

MIT
`;
  }

  /**
   * Get human-readable stack description
   */
  private getStackDescription(): string {
    return "tanstackjs-nestjs - Modern Web (TanStack Start + NestJS)";
  }
}

export default FullStackGenerator;
