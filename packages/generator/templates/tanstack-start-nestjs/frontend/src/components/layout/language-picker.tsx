/**
 * Which language the application is shown in. Drawn only when there is more than
 * one to choose from. A native select, so that it works on the sign-in page and
 * on a phone alike.
 */

import { Languages } from "lucide-react";
import { chooseLanguage, languageName, t } from "@/lib/translate";
import { useLanguage } from "@/lib/translations";

export function LanguagePicker() {
  const { locale, locales } = useLanguage();
  if (locales.length < 2) return null;

  return (
    <label className="flex h-9 items-center gap-1.5 rounded-md px-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-within:ring-2 focus-within:ring-primary">
      <Languages className="h-4 w-4" aria-hidden />
      <span className="sr-only">{t("language.choose")}</span>
      <select
        value={locale}
        onChange={(event) => chooseLanguage(event.target.value)}
        className="cursor-pointer bg-transparent outline-none [&>option]:bg-popover [&>option]:text-popover-foreground"
      >
        {locales.map((code) => (
          <option key={code} value={code} lang={code}>
            {languageName(code)}
          </option>
        ))}
      </select>
    </label>
  );
}
