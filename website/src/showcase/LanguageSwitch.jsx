// The same page in the other languages (plugins/site-pages.mjs writes the same
// switcher into every HTML page).
import useBaseUrl from "@docusaurus/useBaseUrl";
import { LANGUAGES } from "../../scripts/i18n/languages.mjs";
import { useI18n } from "./i18n";

export default function LanguageSwitch({ path }) {
  const { lang } = useI18n();
  const base = useBaseUrl("/");
  return (
    <details className="lang-switch">
      <summary>🌐 {LANGUAGES.find((l) => l.code === lang).name}</summary>
      <ul>
        {LANGUAGES.map((l) => (
          <li key={l.code}>
            <a
              href={`${base}${l.code === "en" ? "" : `${l.code}/`}${path}`}
              lang={l.tag}
              data-lang={l.code}
              aria-current={l.code === lang ? "true" : undefined}
            >
              {l.name}
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}
