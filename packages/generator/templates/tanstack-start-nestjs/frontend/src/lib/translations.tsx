/**
 * Loads the words of the screens in the language asked for, and draws them again
 * once they are there. `t` in lib/translate.ts is what reads them.
 *
 * The first render is in English, on the server and in the browser alike; a page
 * already in English is not drawn twice. When the words cannot be loaded the
 * screens stay in English.
 */

import { createContext, Fragment, type ReactNode, useContext, useEffect, useState } from "react";
import { getClientLogger } from "@/lib/logger";
import {
  DEFAULT_LANGUAGE,
  sameMessages,
  setMessages,
  type UiMessages,
  wantedLanguage,
} from "@/lib/translate";

interface Language {
  locale: string;
  /** Every language there are files for. */
  locales: string[];
}

const LanguageContext = createContext<Language>({
  locale: DEFAULT_LANGUAGE,
  locales: [DEFAULT_LANGUAGE],
});

const log = getClientLogger("translations");

export function TranslationProvider({ children }: { children: ReactNode }) {
  const [language, setLanguage] = useState<Language>({
    locale: DEFAULT_LANGUAGE,
    locales: [DEFAULT_LANGUAGE],
  });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let gone = false;
    // Not the API client: the sign-in page needs this before there is a session.
    fetch(`/api/i18n/${encodeURIComponent(wantedLanguage())}/ui`)
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return (await response.json()) as Language & { messages: UiMessages };
      })
      .then(({ locale, locales, messages }) => {
        if (gone) return;
        const same = sameMessages(messages);
        setMessages(locale, messages);
        document.documentElement.lang = locale;
        setLanguage({ locale, locales });
        if (!same) setVersion((before) => before + 1);
      })
      .catch((error) => {
        log.warn(`The words of the screens could not be loaded: ${error?.message ?? error}`);
      });
    return () => {
      gone = true;
    };
  }, []);

  return (
    <LanguageContext.Provider value={language}>
      {/* A new key draws everything below again: `t` is a function, not state. */}
      <Fragment key={version}>{children}</Fragment>
    </LanguageContext.Provider>
  );
}

export function useLanguage(): Language {
  return useContext(LanguageContext);
}
