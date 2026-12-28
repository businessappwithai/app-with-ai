// Which pictures of a showcase exist in the reader's language. The generated application is
// translated, so its screens and the site's banner of it are taken once per language; the
// reporting platform, the chat assistant and the phone app speak English only, so theirs are
// taken once. A story is listed here when scripts/showcase/capture.ts has taken its screens,
// and the site check fails on any picture a page names that is not there.

// The hospital story keeps its pictures at the top of showcase-img.
export const TRANSLATED_STORIES = [
  "showcase-img",
  "showcase-img/construction",
  "showcase-img/crm",
  "showcase-img/manufacturing",
];

export const isApplicationScreen = (name) => name.startsWith("app-") || name.startsWith("admin-") || name === "home-card";

export const picturePath = (dir, name, lang) =>
  lang !== "en" && TRANSLATED_STORIES.includes(dir) && isApplicationScreen(name)
    ? `${dir}/${lang}/${name}.webp`
    : `${dir}/${name}.webp`;
