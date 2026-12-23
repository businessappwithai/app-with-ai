import * as fs from "node:fs/promises";
import * as path from "node:path";
import { Injectable, type OnModuleInit, ServiceUnavailableException } from "@nestjs/common";
import type { Kysely } from "kysely";
import {
  buildCatalogue,
  DEFAULT_LOCALE,
  type DictionaryRows,
  type LabelCatalogue,
  type LifecycleStates,
  type LabelEntry,
  type MessageCatalogue,
  mergeDefault,
  neededKeys,
  parseCatalogue,
  parseMessages,
  placeholders,
  reopenKey,
  serializeCatalogue,
  serializeMessages,
  stateKey,
} from "../../common/i18n-catalogue";
import { appError } from "../../common/errors/app-error";
import { giveKeys, readDictionary } from "../../common/i18n-store";
import { getLogger } from "../../common/logging/logger.service";
import { forgetWords, haveWords, say } from "../../common/say";
import { cacheTtl } from "../../common/ttl-cache";
import { InjectDatabase } from "../../database/database.service.decorator";
import { EntityAccessPolicy } from "../auth/entity-access.policy";
import type { Capabilities } from "../auth/capability.service";
import { LifecycleStore } from "../workflow-definitions/lifecycle-store.service";

const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const FILE = "dictionary.json";
/** The files of messages, beside the labels. */
const MESSAGE_FILES = ["ui", "api"] as const;
/** What the English said when each entry was translated. */
const SOURCE_FILE = "source.json";
const LONGEST = 4000;

export type TranslationFile = "dictionary" | (typeof MESSAGE_FILES)[number];
const FILES: readonly TranslationFile[] = ["dictionary", ...MESSAGE_FILES];

export interface ServedMessages {
  locale: string;
  defaultLocale: string;
  locales: string[];
  messages: MessageCatalogue;
}

/** One text a language needs, and what it says now. */
export interface TranslationEntry {
  file: TranslationFile;
  key: string;
  /** The default language's text. */
  source: string;
  sourcePlural?: string;
  text?: string;
  plural?: string;
  /** The default text has changed since this was translated. */
  changed?: true;
}

export interface TranslationWrite {
  file: TranslationFile;
  key: string;
  /** Empty or null takes the translation away. */
  text: string | null;
  plural?: string | null;
  /** From a sheet: the default text it was translated from, when that has changed since. */
  source?: string | null;
}

/** What became of a sheet's translations. */
export interface TranslationsSaved {
  saved: number;
  refused: Array<{ file: TranslationFile; key: string; message: string }>;
}

export interface ServedCatalogue {
  /** The language answered with: the one asked for, its parent, or the default. */
  locale: string;
  defaultLocale: string;
  locales: string[];
  entries: LabelCatalogue;
}

/**
 * The application's label files, `i18n/<language>/dictionary.json`.
 *
 * Every label on screen is read from them. The default language's file is
 * written from the Application Dictionary: at start, and by I18nInterceptor
 * before the answer to any change of the dictionary. The dictionary is the source: a
 * name typed into that file is replaced by the dictionary's the next time. Another language's files are
 * written only by Admin → Translations, one entry at a time, or by hand.
 *
 * Beside each `dictionary.json` stand `ui.json`, the words of the screens, and
 * `api.json`, the API's messages. A language is a folder with any of the three.
 */
@Injectable()
export class I18nCatalogueService implements OnModuleInit {
  private readonly root = path.resolve(process.cwd(), "..", "i18n");
  /** What the dictionary came to when the default file was last brought into step. */
  private derived = "";
  /** The labels as last worked out, served when the default file cannot be read. */
  private current: LabelCatalogue = {};
  /** The tables a key is about: whoever may read one of them may read the key. */
  private audience: Audience = new Map();
  private checkedAt = 0;
  private queue: Promise<unknown> = Promise.resolve();
  /** Files already read, by language, until they change on disk. */
  private readonly files = new Map<string, { stamp: string; entries: unknown }>();
  private followedAt = 0;

  constructor(
    @InjectDatabase() private readonly db: Kysely<any>,
    private readonly access: EntityAccessPolicy,
    private readonly lifecycles: LifecycleStore
  ) {}

  /** A label file that cannot be written does not stop the application: it serves what it holds. */
  async onModuleInit(): Promise<void> {
    // Its own hook may run after this one; the statuses are part of the file.
    await this.lifecycles.reload();
    await this.refresh().catch((error) => this.failed(error));
    await this.loadWords();
  }

  /** Hand the API its own words: `say` and `labelOf` read memory, never a file. */
  private async loadWords(): Promise<void> {
    this.followedAt = Date.now();
    const locales = await this.locales();
    for (const locale of locales) {
      haveWords(locale, {
        messages: await this.messages(locale, "api"),
        labels: await this.read(locale),
      });
    }
    forgetWords(locales);
  }

  /** Files changed by hand are taken up without a restart, at most once per CACHE_TTL_I18N_MS. */
  private async followFiles(): Promise<void> {
    if (Date.now() - this.followedAt >= cacheTtl("i18n").ttlMs) await this.loadWords();
  }

  private failed(error: any): void {
    getLogger("app").event("app.i18n.write_failed", { reason: error?.message ?? String(error) });
  }

  private file(locale: string, name = FILE): string {
    return path.join(this.root, locale, name);
  }

  private async replace(target: string, text: string): Promise<void> {
    const temporary = `${target}.${process.pid}.tmp`;
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(temporary, text, "utf-8");
    await fs.rename(temporary, target);
  }

  /** One at a time: each reads the file the last one wrote. */
  private serialized<T>(work: () => Promise<T>): Promise<T> {
    const run = this.queue.then(work, work);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /**
   * Refuse a change to the dictionary whose label could not be written, before
   * anything is changed: the screen would go on showing the old one.
   */
  async assertWritable(): Promise<void> {
    const probe = `${this.file(DEFAULT_LOCALE)}.${process.pid}.probe`;
    try {
      await fs.mkdir(path.dirname(probe), { recursive: true });
      await fs.writeFile(probe, "");
      await fs.rm(probe, { force: true });
    } catch (error: any) {
      this.failed(error);
      throw new ServiceUnavailableException({
        message:
          "The labels file (i18n/en/dictionary.json) cannot be written, so nothing was changed.",
        details: { code: "I18N_FILE_UNWRITABLE" },
      });
    }
  }

  /** Bring the default file into step with the dictionary. */
  async refresh(): Promise<void> {
    await this.serialized(async () => {
      await this.noteSources();
      await this.write();
      await this.loadWords();
    });
  }

  private async write(): Promise<void> {
    const rows = await readDictionary(this.db);
    await giveKeys(this.db, rows);
    const file = await this.readDefault();
    const derived = buildCatalogue(rows, this.lifecycles.effective());
    const next = mergeDefault(derived, file);
    this.audience = audienceOf(rows, this.lifecycles.effective());
    this.checkedAt = Date.now();
    this.current = next;
    const text = serializeCatalogue(next);
    if (text !== serializeCatalogue(file)) {
      await this.replace(this.file(DEFAULT_LOCALE), text);
      getLogger("app").event("app.i18n.written", { entries: Object.keys(next).length });
    }
    // Only now: after a write that failed, the next reader finds the two apart and tries again.
    this.derived = JSON.stringify(derived);
  }

  /** The default file as it stands. One that is not JSON is set aside, not overwritten. */
  private async readDefault(): Promise<LabelCatalogue> {
    const target = this.file(DEFAULT_LOCALE);
    const text = await fs.readFile(target, "utf-8").catch(() => null);
    if (text === null) return {};
    try {
      return parseCatalogue(text);
    } catch (error: any) {
      getLogger("app").event("app.i18n.invalid", { file: target, reason: error?.message });
      await fs.rename(target, `${target}.invalid`).catch(() => undefined);
      return this.current;
    }
  }

  /**
   * Has the dictionary changed without this process being told, by another
   * instance or by SQL? Asked at most once per CACHE_TTL_I18N_MS.
   */
  private async followDictionary(): Promise<void> {
    if (Date.now() - this.checkedAt < cacheTtl("i18n").ttlMs) return;
    this.checkedAt = Date.now();
    const rows = await readDictionary(this.db);
    const derived = JSON.stringify(buildCatalogue(rows, this.lifecycles.effective()));
    if (derived !== this.derived) await this.refresh();
  }

  /** The languages there is a file for. The default is always one. */
  private async locales(): Promise<string[]> {
    const names = await fs.readdir(this.root).catch(() => [] as string[]);
    const found = new Set([DEFAULT_LOCALE]);
    for (const name of names) {
      if (!LOCALE.test(name)) continue;
      for (const file of FILES) {
        if (!(await fs.stat(this.file(name, `${file}.json`)).catch(() => null))) continue;
        found.add(name);
        break;
      }
    }
    return [...found].sort();
  }

  /** A file, or what was last read of it when it cannot be read now. */
  private async readFile<T>(target: string, parse: (text: string) => T, otherwise: T): Promise<T> {
    const known = this.files.get(target) as { stamp: string; entries: T } | undefined;
    const fallback = known?.entries ?? otherwise;
    try {
      const stat = await fs.stat(target);
      const stamp = `${stat.mtimeMs}:${stat.size}`;
      if (known?.stamp === stamp) return known.entries;
      let entries = fallback;
      try {
        entries = parse(await fs.readFile(target, "utf-8"));
      } catch (error: any) {
        getLogger("app").event("app.i18n.invalid", { file: target, reason: error?.message });
      }
      this.files.set(target, { stamp, entries });
      return entries;
    } catch {
      return fallback;
    }
  }

  private read(locale: string): Promise<LabelCatalogue> {
    const otherwise = locale === DEFAULT_LOCALE ? this.current : {};
    return this.readFile(this.file(locale), parseCatalogue, otherwise);
  }

  private messages(
    locale: string,
    file: (typeof MESSAGE_FILES)[number] | "source"
  ): Promise<MessageCatalogue> {
    return this.readFile(this.file(locale, `${file}.json`), parseMessages, {});
  }

  /** The language asked for, its parent, or the default. */
  private nearest(asked: string, locales: string[]): string {
    const match = (wanted: string) =>
      locales.find((locale) => locale.toLowerCase() === wanted.toLowerCase());
    return (
      (LOCALE.test(asked) && (match(asked) ?? match(asked.split("-")[0]!))) || DEFAULT_LOCALE
    );
  }

  /** The words of the screens in one language, over the default language's. Nothing in them is private. */
  async serveMessages(asked: string): Promise<ServedMessages> {
    await this.followFiles();
    const locales = await this.locales();
    const locale = this.nearest(asked, locales);
    const messages = {
      ...(await this.messages(DEFAULT_LOCALE, "ui")),
      ...(locale === DEFAULT_LOCALE ? {} : await this.messages(locale, "ui")),
    };
    return { locale, defaultLocale: DEFAULT_LOCALE, locales, messages };
  }

  // ── Admin → Translations ───────────────────────────────────────────────────

  /** What one language needs: each file's keys, with the default language's text. */
  private async needed(locale: string): Promise<Map<string, TranslationEntry>> {
    const out = new Map<string, TranslationEntry>();
    const put = (entry: TranslationEntry) => out.set(`${entry.file}:${entry.key}`, entry);
    for (const [key, entry] of Object.entries(await this.read(DEFAULT_LOCALE))) {
      put({
        file: "dictionary",
        key,
        source: entry.name,
        ...(entry.plural && { sourcePlural: entry.plural }),
      });
    }
    const forms = new Intl.PluralRules(locale).resolvedOptions().pluralCategories;
    for (const file of MESSAGE_FILES) {
      const source = await this.messages(DEFAULT_LOCALE, file);
      for (const [key, text] of neededKeys(source, forms)) put({ file, key, source: text });
    }
    return out;
  }

  private async translated(locale: string): Promise<Record<TranslationFile, LabelCatalogue>> {
    const asLabels = (messages: MessageCatalogue): LabelCatalogue =>
      Object.fromEntries(Object.entries(messages).map(([key, name]) => [key, { name }]));
    return {
      dictionary: await this.read(locale),
      ui: asLabels(await this.messages(locale, "ui")),
      api: asLabels(await this.messages(locale, "api")),
    };
  }

  /**
   * Remember the default text of each translation nobody has noted it for, such
   * as one that came in a file. Before the default file changes, so that the
   * change can be told.
   */
  private async noteSources(): Promise<void> {
    for (const locale of await this.locales()) {
      if (locale === DEFAULT_LOCALE) continue;
      const noted = await this.messages(locale, "source");
      const [needed, has] = [await this.needed(locale), await this.translated(locale)];
      const missing = [...needed].filter(([id, { file, key }]) => has[file][key] && !noted[id]);
      if (missing.length === 0) continue;
      const next = { ...noted };
      for (const [id, entry] of missing) next[id] = sourceText(entry);
      await this.replace(this.file(locale, SOURCE_FILE), serializeMessages(next));
    }
  }

  /** A language there is a folder for, other than the default, spelled as its folder is. */
  private async another(asked: string): Promise<string> {
    const locale = (await this.locales()).find((each) => each === asked);
    if (!locale) throw appError("NOT_FOUND", { message: say("i18n.noSuchLanguage", { code: asked }) });
    if (locale === DEFAULT_LOCALE) {
      throw appError("VALIDATION_FAILED", { message: say("i18n.defaultIsWritten") });
    }
    return locale;
  }

  async translations(asked: string): Promise<{ locale: string; entries: TranslationEntry[] }> {
    await this.followDictionary().catch((error) => this.failed(error));
    const locale = await this.another(asked);
    return this.serialized(async () => {
      await this.noteSources().catch((error) => this.failed(error));
      const noted = await this.messages(locale, "source");
      const has = await this.translated(locale);
      const entries = [...(await this.needed(locale))].map(([id, entry]) => {
        const own = has[entry.file][entry.key];
        if (!own) return entry;
        return {
          ...entry,
          text: own.name,
          ...(own.plural && { plural: own.plural }),
          ...(noted[id] && noted[id] !== sourceText(entry) && { changed: true as const }),
        };
      });
      return { locale, entries };
    });
  }

  /** Write one entry of one language, or take it away. */
  async translate(asked: string, write: TranslationWrite): Promise<TranslationEntry> {
    const locale = await this.another(asked);
    return this.serialized(async () => {
      const entry = (await this.needed(locale)).get(idOf(write));
      if (!entry) throw appError("NOT_FOUND", { message: say("i18n.noSuchEntry", { key: write.key }) });
      const refusal = refusalOf(entry, write);
      if (refusal) throw appError("VALIDATION_FAILED", { message: refusal });
      const own = labelOf(entry, write);
      await this.save(locale, [{ entry, own, source: sourceText(entry) }]);
      return { ...entry, ...(own && { text: own.name, ...(own.plural && { plural: own.plural }) }) };
    });
  }

  /**
   * Write what a sheet holds. One that cannot be used is answered with its reason
   * and does not stop the others.
   */
  async translateAll(asked: string, writes: TranslationWrite[]): Promise<TranslationsSaved> {
    const locale = await this.another(asked);
    return this.serialized(async () => {
      const needed = await this.needed(locale);
      const refused: TranslationsSaved["refused"] = [];
      const good = new Map<string, Saving>();
      for (const write of writes) {
        const entry = needed.get(idOf(write));
        const message = entry
          ? refusalOf(entry, write)
          : say("i18n.noSuchEntry", { key: write.key });
        if (message) refused.push({ file: write.file, key: write.key, message });
        else {
          const source = write.source?.trim() || sourceText(entry!);
          good.set(idOf(write), { entry: entry!, own: labelOf(entry!, write), source });
        }
      }
      if (good.size > 0) await this.save(locale, [...good.values()]);
      return { saved: good.size, refused };
    });
  }

  /** Each file once, however many entries it is for. */
  private async save(locale: string, savings: Saving[]): Promise<void> {
    for (const file of FILES) {
      const mine = savings.filter(({ entry }) => entry.file === file);
      if (mine.length === 0) continue;
      const text =
        file === "dictionary"
          ? serializeCatalogue(
              changed(
                await this.read(locale),
                mine.map(({ entry, own }) => [entry.key, own])
              )
            )
          : serializeMessages(
              changed(
                await this.messages(locale, file),
                mine.map(({ entry, own }) => [entry.key, own?.name ?? null])
              )
            );
      await this.replace(this.file(locale, `${file}.json`), text);
    }
    const noted = changed(
      await this.messages(locale, "source"),
      savings.map(({ entry, own, source }) => [idOf(entry), own ? source : null])
    );
    await this.replace(this.file(locale, SOURCE_FILE), serializeMessages(noted));
    await this.loadWords();
  }

  /** Start a language: it is offered at once, in English until it is translated. */
  async addLanguage(asked: string): Promise<{ locale: string }> {
    const locale = canonical(asked);
    if (!locale) throw appError("VALIDATION_FAILED", { message: say("i18n.notALanguage", { code: asked }) });
    return this.serialized(async () => {
      const known = (await this.locales()).some((each) => each.toLowerCase() === locale.toLowerCase());
      if (known) throw appError("CONFLICT", { message: say("i18n.languageExists", { code: locale }) });
      await this.replace(this.file(locale, "ui.json"), serializeMessages({}));
      await this.loadWords();
      return { locale };
    });
  }

  /** Take away every translation of one language, those of texts no longer said too. */
  async clearTranslations(asked: string): Promise<{ cleared: number }> {
    const locale = await this.another(asked);
    return this.serialized(async () => {
      const has = await this.translated(locale);
      const cleared = FILES.reduce((sum, file) => sum + Object.keys(has[file]).length, 0);
      await this.replace(this.file(locale, "dictionary.json"), serializeCatalogue({}));
      for (const file of [...MESSAGE_FILES, "source"]) {
        await this.replace(this.file(locale, `${file}.json`), serializeMessages({}));
      }
      await this.loadWords();
      return { cleared };
    });
  }

  /** Take away a language nobody has translated anything into. */
  async removeLanguage(asked: string): Promise<void> {
    const locale = await this.another(asked);
    await this.serialized(async () => {
      const has = await this.translated(locale);
      const count = FILES.reduce((sum, file) => sum + Object.keys(has[file]).length, 0);
      if (count > 0) {
        throw appError("CONFLICT", { message: say("i18n.languageInUse", { code: locale, count }) });
      }
      for (const file of [...FILES, "source"]) {
        await fs.rm(this.file(locale, `${file}.json`), { force: true });
      }
      // Whatever else somebody keeps there is theirs.
      await fs.rmdir(path.join(this.root, locale)).catch(() => undefined);
      await this.loadWords();
    });
  }

  /**
   * The labels in one language, over the default language's, for the windows
   * this caller may see: a key says what a table and its columns are called.
   */
  async serve(asked: string, capabilities: Capabilities): Promise<ServedCatalogue> {
    await this.followDictionary().catch((error) => this.failed(error));
    const locales = await this.locales();
    const locale = this.nearest(asked, locales);
    const base = await this.read(DEFAULT_LOCALE);
    const chosen = locale === DEFAULT_LOCALE ? base : await this.read(locale);

    const tables = new Set([...this.audience.values()].flatMap((names) => names ?? []));
    const readable = new Set(await this.access.readable(capabilities, [...tables]));
    const entries: LabelCatalogue = {};
    for (const [key, names] of this.audience) {
      if (names === null && !capabilities.isMaster) continue;
      if (names?.length && !names.some((name) => readable.has(name))) continue;
      const entry = base[key];
      const translated = chosen[key];
      if (!entry && !translated) continue;
      // A translation with no plural uses its own name, not the default language's plural.
      entries[key] = translated ?? entry!;
    }
    return { locale, defaultLocale: DEFAULT_LOCALE, locales, entries };
  }
}

/** A language's code as it is written, or null for one that is not a language. */
function canonical(asked: string): string | null {
  try {
    const [locale] = Intl.getCanonicalLocales(asked.trim());
    if (!locale || !LOCALE.test(locale)) return null;
    const names = new Intl.DisplayNames([DEFAULT_LOCALE], { type: "language", fallback: "none" });
    return names.of(locale) ? locale : null;
  } catch {
    return null;
  }
}

/** The default text an entry was translated from, as source.json holds it. */
function sourceText(entry: TranslationEntry): string {
  return entry.sourcePlural ? `${entry.source}\n${entry.sourcePlural}` : entry.source;
}

/** An entry about to be written; `own` null takes its translation away. */
interface Saving {
  entry: TranslationEntry;
  own: LabelEntry | null;
  /** The default text it was translated from. */
  source: string;
}

const idOf = ({ file, key }: { file: TranslationFile; key: string }): string => `${file}:${key}`;

/** What an entry would be called; its plural only where the default text has one. */
function labelOf(entry: TranslationEntry, write: TranslationWrite): LabelEntry | null {
  const name = write.text?.trim() ?? "";
  const plural = entry.sourcePlural ? (write.plural?.trim() ?? "") : "";
  return name ? { name, ...(plural && { plural }) } : null;
}

/** Why a translation cannot be used, or null. */
function refusalOf(entry: TranslationEntry, write: TranslationWrite): string | null {
  const own = labelOf(entry, write);
  if (!own) return null;
  if (Math.max(own.name.length, own.plural?.length ?? 0) > LONGEST) {
    return say("i18n.tooLong", { limit: LONGEST });
  }
  if (entry.file === "dictionary") return null;
  // A name in braces the application does not fill in would be shown as it is typed.
  const known = placeholders(entry.source);
  const unknown = placeholders(own.name).filter((name) => !known.includes(name));
  if (unknown.length === 0) return null;
  return say("i18n.unknownPlaceholder", { names: unknown.map((name) => `{${name}}`).join(", ") });
}

function changed<T>(
  entries: Record<string, T>,
  changes: Array<[key: string, value: T | null]>
): Record<string, T> {
  const next = { ...entries };
  for (const [key, value] of changes) {
    if (value === null) delete next[key];
    else next[key] = value;
  }
  return next;
}

/** Null: an administrative window's, for the administrator. Empty: everybody signed in. */
type Audience = Map<string, string[] | null>;

function audienceOf(rows: DictionaryRows, flows: Record<string, LifecycleStates>): Audience {
  const out: Audience = new Map();
  const names = new Map(rows.tables.map((table) => [table.id, table.tableName]));
  const tabTable = new Map(rows.tabs.map((tab) => [tab.id, names.get(tab.tableId)]));
  for (const window of rows.windows) {
    if (!window.key) continue;
    // A line item's reader sees the name of the window it is in.
    const shown = rows.tabs
      .filter((tab) => tab.windowId === window.id)
      .map((tab) => tabTable.get(tab.id))
      .filter((name): name is string => !!name);
    out.set(window.key, shown.length > 0 ? shown : null);
  }
  for (const table of rows.tables) {
    if (table.key && !out.has(table.key)) out.set(table.key, [table.tableName]);
  }
  for (const tab of rows.tabs) {
    if (tab.key) out.set(tab.key, [tabTable.get(tab.id)].filter((name) => !!name) as string[]);
  }
  for (const row of [...rows.fields, ...rows.groups]) {
    const table = tabTable.get(row.tabId);
    if (row.key) out.set(row.key, table ? [table] : null);
  }
  for (const row of [...rows.categories, ...rows.values]) if (row.key) out.set(row.key, []);
  for (const [table, flow] of Object.entries(flows)) {
    out.set(reopenKey(table), [table]);
    for (const state of flow.values) out.set(stateKey(table, state), [table]);
  }
  return out;
}
