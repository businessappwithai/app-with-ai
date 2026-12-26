// One showcase page at /<lang>/showcase/…: the same page component as the English
// one, read in another language. The route is added by plugins/site-pages.mjs.
import { useMemo } from "react";
import { I18nContext } from "../showcase/i18n";

const pages = require.context("../pages/showcase", true, /\.jsx$/);

export default function LocalizedShowcase({ words, file }) {
  const { lang, tag, dir, strings } = words;
  const value = useMemo(() => ({ lang, tag, dir, t: (s) => strings[s] ?? s }), [lang, tag, dir, strings]);
  const Page = pages(`./${file}`).default;
  return (
    <I18nContext.Provider value={value}>
      <Page />
    </I18nContext.Provider>
  );
}
