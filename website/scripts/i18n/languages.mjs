// The languages the site is published in. No imports: the browser bundle reads it too.
export const LANGUAGES = [
  { code: "en", name: "English", tag: "en", dir: "ltr" },
  { code: "zh", name: "中文", tag: "zh-CN", dir: "ltr" },
  { code: "hi", name: "हिन्दी", tag: "hi", dir: "ltr" },
  { code: "es", name: "Español", tag: "es", dir: "ltr" },
  { code: "fr", name: "Français", tag: "fr", dir: "ltr" },
  { code: "ar", name: "العربية", tag: "ar", dir: "rtl" },
];
export const TRANSLATED = LANGUAGES.slice(1);
