// The showcase in another language: LocalizedShowcase provides the language, and
// the frame reads every sentence through useI18n().t. English needs no provider.
import { createContext, useContext } from "react";

export const I18nContext = createContext({ lang: "en", t: (s) => s });
export const useI18n = () => useContext(I18nContext);

const KEEP = new Set(["page", "img", "base", "images", "w", "h"]);

/** A story or a page with every sentence translated; slugs and file names are kept. */
export function localize(value, t, key = "") {
  if (KEEP.has(key)) return value;
  if (typeof value === "string") return t(value);
  if (Array.isArray(value)) {
    if (key === "pages") return value.map(([slug, title]) => [slug, t(title)]);
    return value.map((item) => localize(item, t, key));
  }
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, localize(v, t, k)]));
  }
  return value;
}
