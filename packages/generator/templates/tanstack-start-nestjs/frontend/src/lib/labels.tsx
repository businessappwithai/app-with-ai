/**
 * What every window, tab, field, section, list value, category and status is
 * called, from the i18n files (`i18n/<language>/dictionary.json`), served by
 * `GET /api/i18n/:language/dictionary`.
 *
 * The dictionary says what is on a screen; this says what it is called. A row
 * arrives with its `i18n_key`, and the hooks that read rows put the label for
 * that key in the row's `name` before a component sees it. A key no file has is
 * shown as the key, and named once in the console: showing the dictionary's own
 * name instead would hide the gap.
 */

import { useQuery } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useEffect, useMemo } from "react";
import { useAuth } from "@/contexts/auth-context";
import type { FieldMetadata } from "@/hooks/use-entities";
import { apiClient } from "@/lib/api-client";
import { getClientLogger } from "@/lib/logger";
import { pluralLabel } from "@/lib/plural-label";
import { markDocumentLanguage } from "@/lib/translate";
import { wantedLanguage } from "@/lib/translate";

interface LabelEntry {
  name: string;
  plural?: string;
}

interface Catalogue {
  locale: string;
  defaultLocale: string;
  locales: string[];
  entries: Record<string, LabelEntry>;
}

export interface Labels {
  /** The label for a key. `code` is what to show for a row that has no key yet. */
  name: (key: string | null | undefined, code?: string) => string;
  /** The title of a list of them. */
  plural: (key: string | null | undefined, code?: string) => string;
  /** A row's help or description in this language; the dictionary's while it has no entry. */
  text: <T extends string | null | undefined>(
    key: string | null | undefined,
    suffix: "help" | "description" | "about",
    written: T
  ) => T | string;
}

const log = getClientLogger("labels");
const missing = new Set<string>();

function labelsFrom(loaded: Record<string, LabelEntry> | undefined): Labels {
  const entries = loaded ?? {};
  const find = (key: string | null | undefined, code: string): LabelEntry => {
    const entry = key ? entries[key] : undefined;
    if (entry) return entry;
    const shown = key || code;
    // Nothing is missing while the labels are still on their way.
    if (loaded && !missing.has(shown)) {
      missing.add(shown);
      log.warn(`No label for "${shown}" in the i18n files.`);
    }
    return { name: shown, plural: shown };
  };
  return {
    name: (key, code = "") => find(key, code).name,
    plural: (key, code = "") => {
      const entry = find(key, code);
      return entry.plural ?? pluralLabel(entry.name);
    },
    text: (key, suffix, written) => (key && entries[`${key}.${suffix}`]?.name) || written,
  };
}

interface LabelState extends Labels {
  isLoading: boolean;
  failed: boolean;
  retry: () => void;
}

const LabelContext = createContext<LabelState>({
  name: (key, code = "") => key || code,
  plural: (key, code = "") => key || code,
  text: (_key, _suffix, written) => written,
  isLoading: false,
  failed: false,
  retry: () => undefined,
});

/** The keys of a status and of the Reopen button; src/common/i18n-catalogue.ts writes them. */
export function stateKey(tableName: string, state: string): string {
  return `state.${tableName.replace(/^bus_/, "")}.${state}`;
}

export function reopenKey(tableName: string): string {
  return `action.${tableName.replace(/^bus_/, "")}.reopen`;
}

/** No screen is drawn before the labels. A large model has megabytes of them, so this is long. */
const LABELS_PATIENCE_MS = 30_000;

export function LabelProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const language = wantedLanguage();
  const { data, isError, refetch } = useQuery({
    // Per person: the server leaves out what their roles may not see.
    queryKey: ["i18n", user?.id, language],
    queryFn: () =>
      apiClient.get<Catalogue>(`/i18n/${encodeURIComponent(language)}/dictionary`, undefined, {
        signal: AbortSignal.timeout(LABELS_PATIENCE_MS),
      }),
    // Once more by itself, unless the server refused; after that the page offers "Try again".
    retry: (failures, error) => {
      const status = (error as { statusCode?: number }).statusCode ?? 0;
      return failures < 1 && !(status >= 400 && status < 500);
    },
    enabled: !!user,
    staleTime: 60 * 1000,
    refetchOnWindowFocus: true,
  });

  const locale = data?.locale;
  useEffect(() => {
    if (locale) markDocumentLanguage(locale);
  }, [locale]);

  const entries = data?.entries;
  const value = useMemo<LabelState>(
    () => ({
      ...labelsFrom(entries),
      isLoading: !entries && !isError,
      failed: !entries && isError,
      retry: () => void refetch(),
    }),
    [entries, isError, refetch]
  );

  return <LabelContext.Provider value={value}>{children}</LabelContext.Provider>;
}

export function useLabels(): LabelState {
  return useContext(LabelContext);
}

/** A field as the API serves it, called what the i18n files call it. */
export function localizeField<T extends FieldMetadata>(labels: Labels, field: T): T {
  return {
    ...field,
    name: labels.name(field.i18n_key, field.column_name),
    help: labels.text(field.i18n_key, "help", field.help),
    description: labels.text(field.i18n_key, "description", field.description),
    ...(field.group_i18n_key
      ? {
          group_name: labels.name(field.group_i18n_key),
          group_description: labels.text(
            field.group_i18n_key,
            "description",
            field.group_description
          ),
        }
      : {}),
    ...(field.options
      ? {
          options: field.options.map((option) => ({
            ...option,
            label: labels.name(option.i18n_key, option.value),
          })),
        }
      : {}),
    ...(field.included_tab
      ? {
          included_tab: {
            ...field.included_tab,
            name: labels.name(field.included_tab.i18n_key, field.included_tab.table_name),
          },
        }
      : {}),
  };
}
