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
  mergeDefault,
  parseCatalogue,
  reopenKey,
  serializeCatalogue,
  stateKey,
} from "../../common/i18n-catalogue";
import { giveKeys, readDictionary } from "../../common/i18n-store";
import { getLogger } from "../../common/logging/logger.service";
import { cacheTtl } from "../../common/ttl-cache";
import { InjectDatabase } from "../../database/database.service.decorator";
import { EntityAccessPolicy } from "../auth/entity-access.policy";
import type { Capabilities } from "../auth/capability.service";
import { LifecycleStore } from "../workflow-definitions/lifecycle-store.service";

const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const FILE = "dictionary.json";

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
 * name typed into that file is replaced by the dictionary's the next time. No other language's file is
 * ever written here; those belong to whoever translates them.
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
  private readonly files = new Map<string, { stamp: string; entries: LabelCatalogue }>();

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
  }

  private failed(error: any): void {
    getLogger("app").event("app.i18n.write_failed", { reason: error?.message ?? String(error) });
  }

  private file(locale: string): string {
    return path.join(this.root, locale, FILE);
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
    await this.serialized(() => this.write());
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
      const target = this.file(DEFAULT_LOCALE);
      const temporary = `${target}.${process.pid}.tmp`;
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(temporary, text, "utf-8");
      await fs.rename(temporary, target);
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
      if (await fs.stat(this.file(name)).catch(() => null)) found.add(name);
    }
    return [...found].sort();
  }

  /** A language's file, or what was last read of it when it cannot be read now. */
  private async read(locale: string): Promise<LabelCatalogue> {
    const known = this.files.get(locale);
    const fallback = known?.entries ?? (locale === DEFAULT_LOCALE ? this.current : {});
    const target = this.file(locale);
    try {
      const stat = await fs.stat(target);
      const stamp = `${stat.mtimeMs}:${stat.size}`;
      if (known?.stamp === stamp) return known.entries;
      let entries = fallback;
      try {
        entries = parseCatalogue(await fs.readFile(target, "utf-8"));
      } catch (error: any) {
        getLogger("app").event("app.i18n.invalid", { file: target, reason: error?.message });
      }
      this.files.set(locale, { stamp, entries });
      return entries;
    } catch {
      return fallback;
    }
  }

  /**
   * The labels in one language, over the default language's, for the windows
   * this caller may see: a key says what a table and its columns are called.
   */
  async serve(asked: string, capabilities: Capabilities): Promise<ServedCatalogue> {
    await this.followDictionary().catch((error) => this.failed(error));
    const locales = await this.locales();
    const match = (wanted: string) =>
      locales.find((locale) => locale.toLowerCase() === wanted.toLowerCase());
    const locale =
      (LOCALE.test(asked) && (match(asked) ?? match(asked.split("-")[0]!))) || DEFAULT_LOCALE;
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
