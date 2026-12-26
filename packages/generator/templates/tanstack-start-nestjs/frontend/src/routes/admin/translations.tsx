/**
 * Admin → Translations: every text of the application beside its translation.
 *
 * The default language is not edited here. Its labels are the Application
 * Dictionary's, changed where windows, tabs and fields are; the words of the
 * screens and the messages came with the application.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Download, Loader2, Plus, Trash2, Upload } from "lucide-react";
import { type FormEvent, useDeferredValue, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { ADBreadcrumb } from "@/components/admin/ad-breadcrumb";
import { ADSidebar } from "@/components/admin/ad-sidebar";
import { Button } from "@/components/ui/button";
import { apiClient, getErrorMessage } from "@/lib/api-client";
import { csvFileName, downloadCsv, downloadFile, toCsv } from "@/lib/csv";
import { DEFAULT_LANGUAGE, languageName, languageNameIn, t } from "@/lib/translate";
import {
  planImport,
  readSheet,
  SheetError,
  type SheetPlan,
  type SheetProblem,
  sheetRows,
  writeXlsx,
} from "@/lib/translation-sheet";
import { useLanguage } from "@/lib/translations";

export const Route = createFileRoute("/admin/translations")({
  component: TranslationsPage,
});

type TextFile = "dictionary" | "ui" | "api";

interface Entry {
  file: TextFile;
  key: string;
  source: string;
  sourcePlural?: string;
  text?: string;
  plural?: string;
  changed?: true;
}

type Shown = "all" | "missing" | "changed";
const PAGE = 50;
const FIELD =
  "w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary";

const fileName = (file: TextFile): string =>
  ({
    dictionary: t("translations.file_dictionary"),
    ui: t("translations.file_ui"),
    api: t("translations.file_api"),
  })[file];

function TranslationsPage() {
  const here = useLanguage();
  const queryClient = useQueryClient();
  // Asked again after one is added: the header learns of it when the page next loads.
  const { data: languages } = useQuery({
    queryKey: ["admin", "translations", "languages"],
    queryFn: () => apiClient.get<{ locales: string[] }>(`/i18n/${DEFAULT_LANGUAGE}/ui`),
  });
  const others = (languages?.locales ?? here.locales).filter((code) => code !== DEFAULT_LANGUAGE);
  const [chosen, setChosen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const locale =
    (chosen && others.includes(chosen) ? chosen : null) ??
    (others.includes(here.locale) ? here.locale : others[0]);
  const nameOf = (code: string) => languageName(code, here.locale);

  const add = useMutation({
    mutationFn: (code: string) => apiClient.post<{ locale: string }>("/i18n", { locale: code }),
    onSuccess: async (added) => {
      await queryClient.invalidateQueries({ queryKey: ["admin", "translations", "languages"] });
      setChosen(added.locale);
      setAdding(false);
      toast.success(t("translations.languageAdded", {
          language: languageNameIn("translations.languageAdded", added.locale),
        }));
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const remove = useMutation({
    mutationFn: (code: string) => apiClient.delete(`/i18n/${encodeURIComponent(code)}`),
    onSuccess: async (_, code) => {
      await queryClient.invalidateQueries({ queryKey: ["admin", "translations", "languages"] });
      toast.success(t("translations.languageRemoved", {
          language: languageNameIn("translations.languageRemoved", code),
        }));
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get("code") ?? "").trim();
    if (code) add.mutate(code);
  };

  return (
    <ADSidebar>
      <div className="space-y-4 p-6">
        <ADBreadcrumb levels={[{ label: t("adminPages.translations") }]} />
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{t("adminPages.translations")}</h1>
            <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
              {t(locale ? "translations.intro" : "translations.none", {
                language: languageNameIn(
                  locale ? "translations.intro" : "translations.none",
                  DEFAULT_LANGUAGE
                ),
              })}
            </p>
          </div>
          <div className="flex items-end gap-2">
            {locale && (
              <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                {t("language.choose")}
                <select
                  className={FIELD}
                  value={locale}
                  onChange={(event) => setChosen(event.target.value)}
                >
                  {others.map((code) => (
                    <option key={code} value={code}>
                      {nameOf(code)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <Button variant="outline" onClick={() => setAdding((open) => !open)} aria-expanded={adding}>
              <Plus className="me-2 h-4 w-4" />
              {t("translations.addLanguage")}
            </Button>
          </div>
        </div>

        {adding && (
          <form
            onSubmit={submit}
            className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-card p-4"
          >
            <label className="flex flex-col gap-1 text-sm font-medium">
              {t("translations.code")}
              <input name="code" className={FIELD} maxLength={35} required />
              <span className="text-xs font-normal text-muted-foreground">
                {t("translations.codeHint")}
              </span>
            </label>
            <Button type="submit" disabled={add.isPending} className="mb-5">
              {t("common.add")}
            </Button>
            <Button type="button" variant="outline" className="mb-5" onClick={() => setAdding(false)}>
              {t("common.cancel")}
            </Button>
          </form>
        )}

        {locale && (
          <Texts
            key={locale}
            locale={locale}
            onRemove={() => remove.mutate(locale)}
          />
        )}
      </div>
    </ADSidebar>
  );
}

function Texts({ locale, onRemove }: { locale: string; onRemove: () => void }) {
  const queryClient = useQueryClient();
  const queryKey = ["admin", "translations", locale];
  const { data, error, isLoading } = useQuery({
    queryKey,
    queryFn: () =>
      apiClient.get<{ entries: Entry[] }>(`/i18n/${encodeURIComponent(locale)}/translations`),
  });
  const [shown, setShown] = useState<Shown>("all");
  const [file, setFile] = useState<TextFile | "all">("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const looked = useDeferredValue(search.trim().toLowerCase());
  const [clearing, setClearing] = useState(false);
  const clear = useMutation({
    mutationFn: () =>
      apiClient.delete<{ cleared: number }>(`/i18n/${encodeURIComponent(locale)}/translations`),
    onSuccess: async ({ cleared }) => {
      await queryClient.invalidateQueries({ queryKey });
      setClearing(false);
      toast.success(t("translations.cleared", { count: cleared }));
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const entries = useMemo(() => data?.entries ?? [], [data]);
  const counts = useMemo(
    () => ({
      all: entries.length,
      missing: entries.filter((entry) => !entry.text).length,
      changed: entries.filter((entry) => entry.changed).length,
    }),
    [entries]
  );
  const found = useMemo(
    () =>
      entries.filter(
        (entry) =>
          (file === "all" || entry.file === file) &&
          (shown === "all" || (shown === "missing" ? !entry.text : entry.changed)) &&
          (!looked ||
            [entry.source, entry.text, entry.key].some((text) =>
              text?.toLowerCase().includes(looked)
            ))
      ),
    [entries, file, shown, looked]
  );

  if (error) return <p className="text-sm text-destructive">{getErrorMessage(error)}</p>;
  if (isLoading) return <Loader2 className="h-5 w-5 animate-spin" aria-label={t("common.loading")} />;

  const pages = Math.max(1, Math.ceil(found.length / PAGE));
  const at = Math.min(page, pages - 1);

  const saved = (entry: Entry) => {
    queryClient.setQueryData<{ entries: Entry[] }>(queryKey, (before) => ({
      entries: (before?.entries ?? []).map((each) =>
        each.file === entry.file && each.key === entry.key ? entry : each
      ),
    }));
  };

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-end gap-3">
        <input
          type="search"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(0);
          }}
          placeholder={t("translations.search")}
          aria-label={t("translations.search")}
          className={`${FIELD} max-w-xs`}
        />
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {t("translations.show")}
          <select
            className={FIELD}
            value={shown}
            onChange={(event) => {
              setShown(event.target.value as Shown);
              setPage(0);
            }}
          >
            <option value="all">{`${t("translations.all")} (${counts.all})`}</option>
            <option value="missing">{`${t("translations.missing")} (${counts.missing})`}</option>
            <option value="changed">{`${t("translations.changed")} (${counts.changed})`}</option>
          </select>
        </label>
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          {t("translations.where")}
          <select
            className={FIELD}
            value={file}
            onChange={(event) => {
              setFile(event.target.value as TextFile | "all");
              setPage(0);
            }}
          >
            <option value="all">{t("translations.all")}</option>
            {(["dictionary", "ui", "api"] as const).map((each) => (
              <option key={each} value={each}>
                {fileName(each)}
              </option>
            ))}
          </select>
        </label>
        <p className="pb-2 text-sm text-muted-foreground">
          {t("translations.progress", { done: counts.all - counts.missing, total: counts.all })}
        </p>
        {counts.all > 0 && counts.all === counts.missing && (
          <Button
            variant="outline"
            title={t("translations.removeHint", {
              language: languageNameIn("translations.removeHint", locale),
            })}
            onClick={onRemove}
          >
            <Trash2 className="me-2 h-4 w-4" />
            {t("translations.removeLanguage", {
              language: languageNameIn("translations.removeLanguage", locale),
            })}
          </Button>
        )}
        {counts.all > counts.missing && (
          <Button variant="outline" onClick={() => setClearing(true)} aria-expanded={clearing}>
            <Trash2 className="me-2 h-4 w-4" />
            {t("translations.clearAll")}
          </Button>
        )}
      </div>

      {/* Two presses, the second beside what it will do: there is no taking it back. */}
      {clearing && counts.all > counts.missing && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive bg-card p-4 text-sm"
        >
          <p className="max-w-2xl">
            {t("translations.clearConfirm", {
              language: languageNameIn("translations.clearConfirm", locale),
              count: counts.all - counts.missing,
            })}
          </p>
          <Button variant="destructive" onClick={() => clear.mutate()} disabled={clear.isPending}>
            {t("translations.clearAll")}
          </Button>
          <Button variant="outline" onClick={() => setClearing(false)} disabled={clear.isPending}>
            {t("common.cancel")}
          </Button>
        </div>
      )}

      <Sheet
        locale={locale}
        entries={entries}
        listed={found}
        onSaved={() => queryClient.invalidateQueries({ queryKey })}
      />

      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/50 text-start text-muted-foreground">
            <tr>
              <th className="w-5/12 px-4 py-2 font-medium">{t("translations.defaultText")}</th>
              <th className="px-4 py-2 font-medium">{t("translations.translation")}</th>
            </tr>
          </thead>
          <tbody>
            {found.slice(at * PAGE, (at + 1) * PAGE).map((entry) => (
              <TextRow
                key={`${entry.file}:${entry.key}`}
                entry={entry}
                locale={locale}
                onSaved={saved}
              />
            ))}
          </tbody>
        </table>
        {found.length === 0 && (
          <p className="p-6 text-center text-sm text-muted-foreground">{t("translations.nothing")}</p>
        )}
      </div>

      {pages > 1 && (
        <div className="flex items-center justify-end gap-3 text-sm text-muted-foreground">
          <Button variant="outline" size="sm" disabled={at === 0} onClick={() => setPage(at - 1)}>
            {t("common.previous")}
          </Button>
          {t("translations.page", { page: at + 1, pages })}
          <Button variant="outline" size="sm" disabled={at + 1 >= pages} onClick={() => setPage(at + 1)}>
            {t("common.next")}
          </Button>
        </div>
      )}
    </section>
  );
}

const problemText = (problem: SheetProblem): string =>
  ({
    oldExcel: t("translations.sheet_oldExcel"),
    unreadable: t("translations.sheet_unreadable"),
    unrecognised: t("translations.sheet_unrecognised"),
  })[problem];

interface Refusal {
  file: TextFile;
  key: string;
  message: string;
}

/** How many translations go to the API in one request. */
const AT_ONCE = 500;

/** The texts as a spreadsheet: downloaded, filled in elsewhere, and uploaded again. */
function Sheet({
  locale,
  entries,
  listed,
  onSaved,
}: {
  locale: string;
  entries: Entry[];
  /** What the list shows: those are the texts a download holds. */
  listed: Entry[];
  onSaved: () => Promise<unknown>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [read, setRead] = useState<{ name: string; plan: SheetPlan } | null>(null);
  const [refused, setRefused] = useState<Refusal[]>([]);

  const rows = () =>
    sheetRows(
      [
        t("translations.defaultText"),
        t("translations.translation"),
        t("translations.defaultPlural"),
        t("translations.pluralTranslation"),
        t("translations.where"),
        t("translations.key"),
      ],
      listed,
      (file) => fileName(file as TextFile)
    );
  const csvName = csvFileName(`translations-${locale}`);
  const excel = () => {
    const book = writeXlsx(`${t("adminPages.translations")} ${locale}`, rows(), WIDTHS);
    downloadFile(csvName.replace(/csv$/, "xlsx"), new Blob([book], { type: XLSX }));
  };
  const csv = () => {
    const [headings = [], ...body] = rows();
    downloadCsv(csvName, toCsv(headings, body));
  };

  const open = async (file: File) => {
    setRead(null);
    setRefused([]);
    try {
      const sheet = await readSheet(new Uint8Array(await file.arrayBuffer()));
      setRead({ name: file.name, plan: planImport(sheet, entries) });
    } catch (error) {
      toast.error(error instanceof SheetError ? problemText(error.problem) : getErrorMessage(error));
    }
  };

  const save = useMutation({
    mutationFn: async (plan: SheetPlan) => {
      const writes = plan.writes.map(({ write }) => write);
      const notSaved: Refusal[] = [];
      let count = 0;
      try {
        for (let at = 0; at < writes.length; at += AT_ONCE) {
          const answer = await apiClient.post<{ saved: number; refused: Refusal[] }>(
            `/i18n/${encodeURIComponent(locale)}/translations`,
            { entries: writes.slice(at, at + AT_ONCE) }
          );
          count += answer.saved;
          notSaved.push(...answer.refused);
        }
      } finally {
        // Those before one that failed are saved.
        await onSaved();
      }
      return { count, notSaved };
    },
    onSuccess: ({ count, notSaved }) => {
      setRead(null);
      setRefused(notSaved);
      if (count > 0) toast.success(t("translations.sheetSaved", { count }));
    },
    onError: (error) => {
      setRead(null);
      toast.error(getErrorMessage(error));
    },
  });

  return (
    <section className="space-y-3 rounded-lg border border-border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-2xl">
          <h2 className="font-semibold">{t("translations.sheet")}</h2>
          <p className="mt-1 text-muted-foreground">{t("translations.sheetHint")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={excel} disabled={listed.length === 0}>
            <Download className="me-2 h-4 w-4" />
            {t("translations.downloadExcel")}
          </Button>
          <Button variant="outline" onClick={csv} disabled={listed.length === 0}>
            <Download className="me-2 h-4 w-4" />
            {t("translations.downloadCsv")}
          </Button>
          <Button onClick={() => input.current?.click()} disabled={save.isPending}>
            <Upload className="me-2 h-4 w-4" />
            {t("translations.upload")}
          </Button>
          <input
            ref={input}
            type="file"
            accept=".xlsx,.xls,.csv,.txt"
            aria-label={t("translations.upload")}
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              // Emptied, so that the same file can be chosen again once it is corrected.
              event.target.value = "";
              if (file) void open(file);
            }}
          />
        </div>
      </div>

      {read && (
        <div className="space-y-2 border-t border-border pt-3">
          <SheetFindings name={read.name} plan={read.plan} />
          <div className="flex gap-2">
            {read.plan.writes.length > 0 && (
              <Button onClick={() => save.mutate(read.plan)} disabled={save.isPending}>
                {save.isPending && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                {t("common.save")}
              </Button>
            )}
            <Button variant="outline" onClick={() => setRead(null)} disabled={save.isPending}>
              {t("common.cancel")}
            </Button>
          </div>
        </div>
      )}

      {refused.length > 0 && (
        <div className="space-y-1 border-t border-border pt-3" role="alert">
          <p className="font-medium text-destructive">
            {t("translations.sheetRefused", { count: refused.length })}
          </p>
          <ul className="max-h-48 list-disc space-y-1 overflow-y-auto ps-5">
            {refused.map((each) => (
              <li key={`${each.file}:${each.key}`}>
                <span className="font-mono text-xs">{each.key}</span> {each.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
/** The widths of a sheet's columns, in characters. */
const WIDTHS = [50, 50, 24, 24, 24, 44];
/** How many of a long list are named. */
const EXAMPLES = 5;
const ROWS_NAMED = 20;

/** What saving an uploaded sheet would do. Nothing is saved until that is asked for. */
function SheetFindings({ name, plan }: { name: string; plan: SheetPlan }) {
  const replaced = plan.writes.filter(({ before }) => before).length;
  const more = plan.unknown.length > ROWS_NAMED ? ", …" : "";
  // A text said in many places is one line here.
  const pairs = [...new Set(plan.writes.map(({ write, source }) => `${source} → ${write.text}`))];
  return (
    <div className="space-y-1">
      <p className="font-medium">
        {name}
        {": "}
        {plan.writes.length > 0
          ? t("translations.sheetFound", { count: plan.writes.length })
          : t("translations.sheetNothing")}
      </p>
      {replaced > 0 && <p>{t("translations.sheetReplaces", { count: replaced })}</p>}
      {plan.same > 0 && (
        <p className="text-muted-foreground">{t("translations.sheetSame", { count: plan.same })}</p>
      )}
      {plan.unknown.length > 0 && (
        <p className="text-amber-700 dark:text-amber-400">
          {t("translations.sheetUnknown", {
            count: plan.unknown.length,
            rows: plan.unknown.slice(0, ROWS_NAMED).join(", ") + more,
          })}
        </p>
      )}
      {plan.conflicts.length > 0 && (
        <div role="alert" className="text-amber-700 dark:text-amber-400">
          <p>{t("translations.sheetConflicts", { count: plan.conflicts.length })}</p>
          <ul>
            {plan.conflicts.slice(0, EXAMPLES).map(({ source, given, used }) => {
              const line = `${source}: ${given.join(" / ")} → ${used}`;
              return <li key={line}>{line}</li>;
            })}
            {plan.conflicts.length > EXAMPLES && <li>…</li>}
          </ul>
        </div>
      )}
      <ul className="text-muted-foreground">
        {pairs.slice(0, EXAMPLES).map((pair) => (
          <li key={pair} className="truncate">
            {pair}
          </li>
        ))}
        {pairs.length > EXAMPLES && <li>…</li>}
      </ul>
    </div>
  );
}

function TextRow({
  entry,
  locale,
  onSaved,
}: {
  entry: Entry;
  locale: string;
  onSaved: (entry: Entry) => void;
}) {
  const [text, setText] = useState(entry.text ?? "");
  const [plural, setPlural] = useState(entry.plural ?? "");
  const touched = text !== (entry.text ?? "") || plural !== (entry.plural ?? "");

  const save = useMutation({
    mutationFn: () =>
      apiClient.put<Entry>(`/i18n/${encodeURIComponent(locale)}/translations`, {
        file: entry.file,
        key: entry.key,
        text: text.trim() || null,
        plural: plural.trim() || null,
      }),
    onSuccess: (after) => {
      setText(after.text ?? "");
      setPlural(after.plural ?? "");
      onSaved(after);
      toast.success(t("translations.saved"));
    },
    onError: (error) => toast.error(getErrorMessage(error)),
  });

  const name = `${t("translations.translation")}: ${entry.source}`;
  return (
    <tr className="border-b border-border align-top last:border-0">
      <td className="px-4 py-3">
        <p className="whitespace-pre-wrap">{entry.source}</p>
        {entry.sourcePlural && <p className="text-muted-foreground">{entry.sourcePlural}</p>}
        <p className="mt-1 break-all font-mono text-xs text-muted-foreground">{entry.key}</p>
      </td>
      <td className="px-4 py-3">
        <form
          className="flex items-start gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            save.mutate();
          }}
        >
          <div className="flex-1 space-y-1.5">
            <textarea
              rows={entry.source.length > 90 ? 3 : 1}
              lang={locale}
              dir="auto"
              value={text}
              onChange={(event) => setText(event.target.value)}
              aria-label={name}
              className={FIELD}
            />
            {entry.sourcePlural && (
              <input
                lang={locale}
                dir="auto"
                value={plural}
                onChange={(event) => setPlural(event.target.value)}
                placeholder={t("translations.plural")}
                aria-label={`${name} (${t("translations.plural")})`}
                className={FIELD}
              />
            )}
            {entry.changed && (
              <p className="text-xs text-amber-700 dark:text-amber-400">
                {t("translations.changedHint")}
              </p>
            )}
          </div>
          <Button
            type="submit"
            size="sm"
            variant={touched ? "default" : "outline"}
            disabled={save.isPending || (!touched && !entry.changed)}
          >
            {t("common.save")}
          </Button>
        </form>
      </td>
    </tr>
  );
}
