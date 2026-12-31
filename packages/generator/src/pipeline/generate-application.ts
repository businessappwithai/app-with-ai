/**
 * The generation pipeline.
 *
 * Every entry point — the `appwithai` CLI and the web app's `/api/generate`
 * route — goes through here, so a model generates the same application however
 * it was submitted. They used to assemble the generator's options separately,
 * and the copies drifted: the web path never parsed `%%category` directives, so
 * an app generated through the UI lost every category the model declared and
 * fell back to a single "General" group.
 *
 * Adding a generator input means adding it here once. A caller that needs
 * something different passes it as a setting; it does not rebuild the options.
 */

import * as fs from "node:fs/promises";
import * as path from "node:path";
import {
  FullStackGenerator,
  type FullStackGeneratorOptions,
} from "../generators/full-stack.generator";
import {
  DEFAULT_LOCALE,
  type LabelCatalogue,
  mergeMessages,
  mergeRegenerated,
  parseCatalogue,
  parseMessages,
  serializeCatalogue,
  serializeMessages,
} from "../i18n/catalogue";
import { type ModelTranslations, readTranslations } from "../../../../common/language/translations";
import { modelCatalogue } from "../i18n/model-catalogue";
import { type LabelMemory, translateLabels, translationSources } from "../i18n/shipped";
import { renderManual } from "../manual";
import { renderSkills, SKILLS_DIRECTORY } from "../manual/skills";
import { writeMobile } from "../generators/tanstack-start-nestjs/mobile";
import { findMobileSource } from "../generators/tanstack-start-nestjs/vendor-mobile";
import { buildReportingPack } from "../reporting/pack";
import { buildModelLogic, renderModelLogic } from "../rules/model-logic";
import { buildRuleModel, renderRuleModel } from "../rules/rule-model";
import { NO_LOG, type PipelineLogger } from "./logger-port";
import {
  GENERATION_DEFAULTS,
  type GenerationSettings,
  normalizeDatabaseType,
  type ParsedModel,
  parseModel,
} from "./parse-model";

/**
 * Re-exported so every existing importer keeps working: these moved to
 * parse-model.ts only so the browser stack could reach them without `node:fs`.
 */
export {
  GENERATION_DEFAULTS,
  type GenerationSettings,
  NO_LOG,
  normalizeDatabaseType,
  type ParsedModel,
  type PipelineLogger,
  parseModel,
};

/** Read model sources from disk, skipping any that are absent. */
export async function readModelSources(filePaths: Array<string | undefined>): Promise<string[]> {
  const sources: string[] = [];
  for (const filePath of filePaths) {
    if (!filePath) continue;
    try {
      sources.push(await fs.readFile(path.resolve(filePath), "utf-8"));
    } catch {
      // A missing optional input is not an error here — callers validate the
      // files they require before getting this far.
    }
  }
  return sources;
}

/** Every application with a backend has the phone app, unless the caller says `mobile: false`. */
const hasMobile = (settings: Pick<GenerationSettings, "mobile" | "skipBackend">): boolean =>
  settings.mobile !== false && !settings.skipBackend;

/**
 * Assemble the generator's options from a parsed model plus settings.
 *
 * This is the function that has to stay single: every field below was once
 * spelled out at each call site, and the one that forgot `categories` shipped
 * applications missing a feature the model had asked for.
 */
export function buildGeneratorOptions(
  model: ParsedModel,
  settings: GenerationSettings
): FullStackGeneratorOptions {
  const stackOption = settings.stackOption ?? GENERATION_DEFAULTS.stackOption;
  const port = settings.port ?? GENERATION_DEFAULTS.port;
  const frontendPort = settings.frontendPort ?? port + 1;
  const databaseType = normalizeDatabaseType(settings.databaseType);

  return {
    stackOption,
    projectName: settings.projectName,
    projectVersion: settings.projectVersion ?? GENERATION_DEFAULTS.projectVersion,
    projectDescription: settings.projectDescription ?? GENERATION_DEFAULTS.projectDescription,
    outputDir: settings.outputDir,
    port,
    frontendPort,
    tanstackStartNestjs: {
      backend: {
        databaseType,
        port,
        enableSwagger: settings.enableSwagger ?? GENERATION_DEFAULTS.enableSwagger,
        enableCors: settings.enableCors ?? GENERATION_DEFAULTS.enableCors,
      },
      frontend: {
        apiBaseUrl: settings.apiBaseUrl ?? `http://localhost:${port}`,
        enableDarkMode: settings.enableDarkMode ?? GENERATION_DEFAULTS.enableDarkMode,
        databaseUrl: settings.databaseUrl,
      },
    },
    skipFrontend: !!settings.skipFrontend,
    skipBackend: !!settings.skipBackend,
    skipTests: !!settings.skipTests,
    chat: !!settings.chat,
    mobile: hasMobile(settings),
    // The chat assistant reaches both products through their MCP servers only,
    // so an application generated with it has them.
    headless: !!settings.headless || !!settings.chat,
    vendorReporting: settings.vendorReporting !== false,
    skipCliScaffold: settings.skipCliScaffold ?? GENERATION_DEFAULTS.skipCliScaffold,
    recordsPerEntity: settings.recordsPerEntity ?? GENERATION_DEFAULTS.recordsPerEntity,
    categories: model.categories,
    modelEnums: model.enums,
    compiledRules: model.rules,
    compiledHooks: model.hooks,
    compiledTriggers: model.triggers,
    compiledWorkflows: model.workflows,
    compiledSagas: model.sagas,
    compiledRbac: model.rbac,
    compiledReports: model.reports,
    modelConfig: model.applicationHelp
      ? { ...model.config, APP_HELP: model.applicationHelp }
      : model.config,
    /*
     * The reporting layer the generated project ships beside itself.
     *
     * Derived here rather than inside the generator because it is a reading of
     * the whole parsed model — its entities, enums, state machines,
     * relationships, `%%report` questions and `%%rbac` roles — and the
     * generator is handed the compiled pieces one at a time. It is the same
     * derivation the browser stack writes into `model.json` and the same one
     * the Enterprise Reporting platform is seeded from, so a report a reader
     * sees in one is the report they see in the other.
     */
    reportingPack: buildReportingPack(model, {
      projectName: settings.projectName,
      projectDescription: settings.projectDescription,
      databaseName: settings.projectName.toLowerCase().replace(/[^a-z0-9]+/g, "_"),
    }),
  };
}

/** Extra fields recorded in the manifest beyond what the settings carry. */
export interface ManifestExtras {
  input?: unknown;
  packageManager?: string;
}

/**
 * Write `.appwithai.json` so `appwithai info` — and anything else inspecting a
 * generated project — can tell what produced it.
 */
export async function writeManifest(
  outputDir: string,
  model: ParsedModel,
  settings: GenerationSettings,
  extras: ManifestExtras = {},
  log: PipelineLogger = NO_LOG
): Promise<void> {
  const port = settings.port ?? GENERATION_DEFAULTS.port;
  try {
    await fs.writeFile(
      path.join(outputDir, ".appwithai.json"),
      JSON.stringify(
        {
          name: settings.projectName,
          version: settings.projectVersion ?? GENERATION_DEFAULTS.projectVersion,
          description: settings.projectDescription ?? GENERATION_DEFAULTS.projectDescription,
          stack: settings.stackOption ?? GENERATION_DEFAULTS.stackOption,
          database: normalizeDatabaseType(settings.databaseType),
          input: extras.input,
          backendPort: port,
          frontendPort: settings.frontendPort ?? port + 1,
          apiUrl: settings.apiBaseUrl ?? `http://localhost:${port}`,
          entities: model.entities.map((entity) => entity.name),
          categories: model.categories.map((category) => category.name),
          rules: model.rules.map((rule) => `${rule.name} on ${rule.entity} (${rule.operation})`),
          hooks: model.hooks.map((hook) => `${hook.type} ${hook.handler} on ${hook.entity}`),
          workflows: model.workflows.map(
            (w) => `${w.name} on ${w.entity} (${w.states.length} states)`
          ),
          sagas: model.sagas.map(
            (s) => `${s.name} on ${s.entity} (${s.steps.length} steps, ${s.trigger})`
          ),
          rbac: [
            ...model.rbac.operations.map(
              (r) => `${r.entity}.${r.operation} -> ${r.roles.join("|")}`
            ),
            ...model.rbac.transitions.map(
              (r) => `${r.entity}.${r.transition} (transition) -> ${r.roles.join("|")}`
            ),
          ],
          packageManager: extras.packageManager,
          generatedAt: new Date().toISOString(),
        },
        null,
        2
      )
    );
  } catch (err) {
    // Non-fatal — a missing manifest does not invalidate the generated app —
    // but the manifest is what tooling reads back to know how this application
    // was generated, so its absence should be explainable.
    log.event("pipeline.artifact.write_failed", { artifact: ".appwithai.json", err });
  }
}

/**
 * How many files the run put on disk.
 *
 * Walked rather than counted as they are written: the generators call
 * `fs.writeFile` from a hundred and thirty-seven places and threading a counter
 * through all of them would be a far larger change than the number is worth.
 * The walk uses the same `fs` the pipeline already imports, which in a browser
 * tab is the memory filesystem, so this reports the same number there.
 *
 * Never throws. A count is a log field, and no log field is worth failing a
 * generation run that has already succeeded.
 */
async function countFiles(directory: string): Promise<number> {
  let total = 0;
  try {
    const entries = (await fs.readdir(directory, { withFileTypes: true })) as Array<{
      name: string;
      isDirectory: () => boolean;
    }>;
    for (const entry of entries) {
      // node_modules is not this run's output, and on a populated directory it
      // is most of what a walk would find.
      if (entry.name === "node_modules" || entry.name === ".git") continue;
      total += entry.isDirectory() ? await countFiles(path.join(directory, entry.name)) : 1;
    }
  } catch {
    return total;
  }
  return total;
}

export interface GenerateApplicationOptions extends GenerationSettings {
  /** Model source text. Several are concatenated (CLI multi-file mode). */
  sources: string | string[];
  /** Pre-parsed model, when the caller has already parsed and logged it. */
  model?: ParsedModel;
  manifest?: ManifestExtras;
  /** Set false to skip `.appwithai.json` (dry runs). */
  writeManifestFile?: boolean;
}

/**
 * Parse, generate, and record the manifest — the whole pipeline, in the order
 * every entry point needs it.
 */
export async function generateApplication(
  options: GenerateApplicationOptions
): Promise<ParsedModel> {
  const log = options.logger ?? NO_LOG;
  const startedAt = Date.now();

  log.event("pipeline.generation.started", {
    project: options.projectName,
    stack: options.stackOption ?? GENERATION_DEFAULTS.stackOption,
    input: Array.isArray(options.sources) ? `${options.sources.length} sources` : "1 source",
    output: options.outputDir,
  });

  // Each stage names itself so a failure says which one stopped, rather than
  // leaving a stack trace as the only clue to how far the run got.
  let stage = "parse";
  try {
    const model = options.model ?? parseModel(options.sources);

    log.event("pipeline.model.parsed", {
      entities: model.entities.length,
      rules: model.rules.length,
      workflows: model.workflows.length,
      sagas: model.sagas.length,
      hooks: model.hooks.length,
      enums: model.enums.length,
    });

    stage = "emit";
    await fs.mkdir(options.outputDir, { recursive: true });

    const generator = new FullStackGenerator(buildGeneratorOptions(model, options));
    await generator.generate(model.entities, model.relationships);

    log.event("pipeline.files.written", {
      count: await countFiles(options.outputDir),
      output: options.outputDir,
      durationMs: Date.now() - startedAt,
    });

    stage = "artifacts";
    await writeModelSource(options.outputDir, options.sources, log);
    await writeManual(options.outputDir, model, options, log);
    await writeSkills(options.outputDir, model, options, log);
    // After the generator's own .env files (and chat's): the phone app adds to them.
    if (hasMobile(options)) {
      const port = options.port ?? GENERATION_DEFAULTS.port;
      const { files } = await writeMobile(
        options.outputDir,
        model,
        {
          projectName: options.projectName,
          backendPort: port,
          frontendPort: options.frontendPort ?? port + 1,
          chat: !!options.chat,
        },
        await findMobileSource(await generator.findTemplatesDir())
      );
      log.event("pipeline.mobile.written", { files });
    }
    await writeI18n(options.outputDir, model, log);
    await writeLanguages(
      options.outputDir,
      await generator.findTemplatesDir(),
      options.languages,
      readTranslations([options.sources].flat().join("\n")),
      log
    );
    await writeRuleModel(options.outputDir, model, log);
    await writeModelLogic(options.outputDir, options.sources, log);

    if (options.writeManifestFile !== false) {
      await writeManifest(options.outputDir, model, options, options.manifest ?? {}, log);
    }

    log.event("pipeline.generation.completed", {
      project: options.projectName,
      files: await countFiles(options.outputDir),
      durationMs: Date.now() - startedAt,
    });

    return model;
  } catch (err) {
    log.event("pipeline.generation.failed", { project: options.projectName, stage, err });
    throw err;
  }
}

/**
 * Write what a rule may name into the front end, for the rule editor.
 *
 * Skipped when there is no front end (`skipFrontend`): the file has no reader
 * there, and creating `frontend/src/lib` would leave a stray tree behind.
 */
async function writeRuleModel(
  outputDir: string,
  model: ParsedModel,
  log: PipelineLogger = NO_LOG
): Promise<void> {
  const directory = path.join(outputDir, "frontend", "src", "lib");
  try {
    await fs.access(directory);
  } catch {
    return;
  }
  try {
    await fs.writeFile(
      path.join(directory, "rule-model.ts"),
      renderRuleModel(buildRuleModel(model)),
      "utf-8"
    );
  } catch (err) {
    log.event("pipeline.artifact.write_failed", { artifact: "rule-model.ts", err });
  }
}

/**
 * Write the workflows the model declares into the front end, for the Rules & workflows screen.
 * Skipped without a front end, for the same reason as `writeRuleModel`.
 */
async function writeModelLogic(
  outputDir: string,
  sources: string | string[],
  log: PipelineLogger = NO_LOG
): Promise<void> {
  const directory = path.join(outputDir, "frontend", "src", "lib");
  try {
    await fs.access(directory);
  } catch {
    return;
  }
  try {
    await fs.writeFile(
      path.join(directory, "model-logic.ts"),
      renderModelLogic(buildModelLogic(sources)),
      "utf-8"
    );
  } catch (err) {
    log.event("pipeline.artifact.write_failed", { artifact: "model-logic.ts", err });
  }
}

/**
 * Write the manual into the front end's static directory.
 *
 * `frontend/public/` is what TanStack Start serves at the site root, so the
 * dashboard's Manual button can be a plain `/manual.html` anchor — and the file
 * is equally openable by double-clicking it out of the downloaded zip, which is
 * the other way readers meet this application. One location, reachable both
 * ways; a second copy would be the one that goes stale.
 *
 * It is open to everybody, on purpose: the sign-in page links to it. Its PDF is made from this
 * file by the API (`GET /api/sys/manual.pdf`), which asks for no session either.
 *
 * A failure here is not fatal. An application without its manual is a smaller
 * loss than a generation run that stopped part-way through.
 */
async function writeManual(
  outputDir: string,
  model: ParsedModel,
  options: GenerateApplicationOptions,
  log: PipelineLogger = NO_LOG
): Promise<void> {
  try {
    const directory = path.join(outputDir, "frontend", "public");
    await fs.mkdir(directory, { recursive: true });
    await fs.writeFile(
      path.join(directory, "manual.html"),
      renderManual(model, {
        name: options.projectName,
        version: options.projectVersion ?? GENERATION_DEFAULTS.projectVersion,
        description: options.projectDescription ?? GENERATION_DEFAULTS.projectDescription,
        stack: "nestjs",
        pdf: "/api/sys/manual.pdf",
      }),
      "utf-8"
    );
  } catch (err) {
    // Non-fatal — an application without its manual still runs — but no longer
    // silent. This ran for a year as a bare `catch {}`, so a manual that failed
    // to render was indistinguishable from one nobody opened.
    log.event("pipeline.artifact.write_failed", { artifact: "manual.html", err });
  }
}

/**
 * `i18n/en/dictionary.json`, the labels every screen of the application shows,
 * and the copy under `model/` that says what this generation wrote.
 *
 * The running application keeps the first in step with its dictionary, and a
 * person may correct a word in it, so a second generation reads both: a label
 * nobody changed takes the model's new word, one somebody changed stays.
 * Other languages' files are never touched.
 *
 * Fatal, unlike the manual: without its labels an application shows keys.
 */
async function writeI18n(
  outputDir: string,
  model: ParsedModel,
  log: PipelineLogger
): Promise<void> {
  const read = async (file: string): Promise<LabelCatalogue> => {
    const text = await fs.readFile(file, "utf-8").catch(() => null);
    try {
      return text ? parseCatalogue(text) : {};
    } catch (err) {
      // Not JSON: the application would set it aside, and so does this.
      log.event("pipeline.artifact.write_failed", { artifact: file, err });
      await fs.writeFile(`${file}.invalid`, text ?? "", "utf-8");
      return {};
    }
  };
  const file = path.join(outputDir, "i18n", DEFAULT_LOCALE, "dictionary.json");
  const baseline = path.join(outputDir, "model", "i18n", DEFAULT_LOCALE, "dictionary.json");
  const next = modelCatalogue(model);
  const merged = mergeRegenerated(await read(baseline), await read(file), next);
  for (const [target, labels] of [
    [file, merged],
    [baseline, next],
  ] as const) {
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, serializeCatalogue(labels), "utf-8");
  }

  // The words of the screens and of the API, from the English each was just built with.
  const messagesIn = async (target: string) => {
    const text = await fs.readFile(target, "utf-8").catch(() => null);
    try {
      return text ? parseMessages(text) : {};
    } catch (err) {
      log.event("pipeline.artifact.write_failed", { artifact: target, err });
      await fs.writeFile(`${target}.invalid`, text ?? "", "utf-8");
      return {};
    }
  };
  // A half that was not generated (`skipFrontend`, `skipBackend`) has no words.
  const source = (file: string) =>
    fs.readFile(path.join(outputDir, file), "utf-8").catch(() => null);
  const module = await source("backend/src/common/api-en.ts");
  const english = {
    ui: await source("frontend/src/i18n/ui.en.json"),
    api: module && module.slice(module.indexOf("{"), module.lastIndexOf("}") + 1),
  };
  // The rule and workflow editors bring their own words, served with the screens'.
  const editors = english.ui && (await source("frontend/src/editors/i18n/en.json"));

  for (const [name, text] of Object.entries(english)) {
    if (!text) continue;
    const words = parseMessages(text);
    if (name === "ui" && editors) {
      for (const [key, word] of Object.entries(parseMessages(editors))) {
        words[`editors.${key}`] = word;
      }
    }
    const target = path.join(outputDir, "i18n", DEFAULT_LOCALE, `${name}.json`);
    const generated = path.join(outputDir, "model", "i18n", DEFAULT_LOCALE, `${name}.json`);
    const now = mergeMessages(await messagesIn(generated), await messagesIn(target), words);
    await fs.writeFile(target, serializeMessages(now), "utf-8");
    await fs.writeFile(generated, serializeMessages(words), "utf-8");
  }
}

/**
 * `i18n/<language>/` for every language shipped with the templates, or the ones
 * asked for. `--languages` decides which; without it the model's
 * `%%meta languages`, and without that every shipped one. A label the model
 * translates (`%%translate`) is called that, whatever the shipped file says.
 * Read after the English files, which say what there is to translate.
 * As with English, a second generation keeps a word somebody changed.
 */
async function writeLanguages(
  outputDir: string,
  templatesDir: string,
  asked: string[] | undefined,
  model: ModelTranslations,
  log: PipelineLogger
): Promise<void> {
  const shipped = path.join(templatesDir, "tanstack-start-nestjs", "i18n");
  const locales =
    asked ??
    (model.languages.length > 0
      ? model.languages
      : (await fs.readdir(shipped).catch(() => [] as string[])).sort());
  const json = async (file: string): Promise<unknown> => {
    const text = await fs.readFile(file, "utf-8").catch(() => null);
    try {
      return text ? JSON.parse(text) : {};
    } catch (err) {
      log.event("pipeline.artifact.write_failed", { artifact: file, err });
      await fs.writeFile(`${file}.invalid`, text ?? "", "utf-8");
      return {};
    }
  };
  const written = (folder: string, locale: string, name: string) =>
    path.join(outputDir, folder, locale, `${name}.json`);
  const labels = async (file: string) => parseCatalogue(JSON.stringify(await json(file)));
  const messages = async (file: string) => parseMessages(JSON.stringify(await json(file)));
  const english = {
    dictionary: await labels(written("i18n", DEFAULT_LOCALE, "dictionary")),
    ui: await messages(written("i18n", DEFAULT_LOCALE, "ui")),
    api: await messages(written("i18n", DEFAULT_LOCALE, "api")),
  };

  for (const locale of locales) {
    const from = path.join(shipped, locale);
    // A language the model translates needs no shipped folder: its labels are the
    // model's, and the screens stay English until Admin → Translations.
    if (!model.languages.includes(locale) && !(await fs.readdir(from).catch(() => null))) {
      throw new Error(`No translations are shipped for the language "${locale}".`);
    }
    const next = {
      dictionary: translateLabels(english.dictionary, {
        ...((await json(path.join(from, "labels.json"))) as LabelMemory),
        ...model.labels[locale],
      }),
      ui: await messages(path.join(from, "ui.json")),
      api: await messages(path.join(from, "api.json")),
    };
    await fs.mkdir(path.join(outputDir, "i18n", locale), { recursive: true });
    await fs.mkdir(path.join(outputDir, "model", "i18n", locale), { recursive: true });
    // Help text is put together by the application, from these sentences and patterns.
    await fs.writeFile(
      written("i18n", locale, "help"),
      serializeMessages({
        ...(await messages(path.join(from, "help.json"))),
        ...model.help[locale],
      }),
      "utf-8"
    );
    const now = { ...next };
    const dictionary = written(path.join("model", "i18n"), locale, "dictionary");
    now.dictionary = mergeRegenerated(
      await labels(dictionary),
      await labels(written("i18n", locale, "dictionary")),
      next.dictionary
    );
    await fs.writeFile(
      written("i18n", locale, "dictionary"),
      serializeCatalogue(now.dictionary),
      "utf-8"
    );
    await fs.writeFile(dictionary, serializeCatalogue(next.dictionary), "utf-8");
    for (const name of ["ui", "api"] as const) {
      const target = written("i18n", locale, name);
      const generated = written(path.join("model", "i18n"), locale, name);
      now[name] = mergeMessages(await messages(generated), await messages(target), next[name]);
      await fs.writeFile(target, serializeMessages(now[name]), "utf-8");
      await fs.writeFile(generated, serializeMessages(next[name]), "utf-8");
    }
    await fs.writeFile(
      written("i18n", locale, "source"),
      serializeMessages(translationSources(english, now)),
      "utf-8"
    );
  }
}

/**
 * The application described for a chat assistant: one Markdown skill per entity
 * and an index, in `assistant-skills/` at the project root.
 *
 * Beside the manual and from the same derivations (`manual/skills.ts`), so the
 * two cannot disagree about a form or a button. At the root rather than in the
 * front end's public directory: they are context for a server-side assistant,
 * not pages for a browser, and nothing serves them. An orchestrator mounts the
 * directory into its assistant; the browser (WASM) stack has no assistant and
 * does not write them.
 *
 * Non-fatal, like the manual.
 */
async function writeSkills(
  outputDir: string,
  model: ParsedModel,
  options: GenerateApplicationOptions,
  log: PipelineLogger = NO_LOG
): Promise<void> {
  try {
    const directory = path.join(outputDir, SKILLS_DIRECTORY);
    await fs.mkdir(directory, { recursive: true });
    const files = renderSkills(model, { name: options.projectName });
    for (const [name, content] of Object.entries(files)) {
      await fs.writeFile(path.join(directory, name), content, "utf-8");
    }
  } catch (err) {
    log.event("pipeline.artifact.write_failed", { artifact: SKILLS_DIRECTORY, err });
  }
}

/**
 * Ship the model into the application it generated.
 *
 * The generated code is the model compiled: reading it back tells you what the
 * application does but not what it was asked to do, and nothing in it records
 * that a decision table had three rows for a reason. An administrator extending
 * the application — and the assistant helping them — needs the source, and the
 * only copy otherwise lives in the generator's database.
 *
 * It also makes the generated app self-describing: regenerating it needs only
 * the directory it produced.
 */
export async function writeModelSource(
  outputDir: string,
  sources: string | string[],
  log: PipelineLogger = NO_LOG
): Promise<void> {
  const document = (Array.isArray(sources) ? sources : [sources]).filter(Boolean).join("\n\n");
  if (!document.trim()) return;

  try {
    await fs.mkdir(path.join(outputDir, "model"), { recursive: true });
    await fs.writeFile(path.join(outputDir, "model", "model.eml.mmd"), document, "utf-8");
    // definition/ is the live copy the backend's ModelSyncService writes back
    // to when admin changes are made through the UI.
    await fs.mkdir(path.join(outputDir, "definition"), { recursive: true });
    await fs.writeFile(path.join(outputDir, "definition", "model.eml.mmd"), document, "utf-8");
  } catch (err) {
    // Non-fatal, exactly like the manifest: the application runs without it.
    // Worth a line, though — this is the only copy of the model that ships with
    // the application, and losing it is how a generated app stops being
    // regenerable from its own directory.
    log.event("pipeline.artifact.write_failed", { artifact: "model/model.eml.mmd", err });
  }
}
