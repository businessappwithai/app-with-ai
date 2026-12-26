// Remembers the language a reader picks, and takes them to it when they come back to
// the site's front page. Only the front page: a link to any other page is followed
// as written.
(() => {
  const key = "appwithai:language";
  const home = document.currentScript?.dataset.home ?? "/";
  const read = () => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  };

  document.addEventListener("click", (event) => {
    const picked = event.target.closest?.(".lang-switch a[data-lang]")?.dataset.lang;
    if (!picked) return;
    try {
      localStorage.setItem(key, picked);
    } catch {
      // Storage is blocked: the pick holds for this visit only.
    }
  });

  const saved = read();
  const atHome = location.pathname === home || location.pathname === `${home}index.html`;
  if (atHome && /^(zh|hi|es|fr|ar)$/.test(saved ?? "")) {
    location.replace(`${home}${saved}/${location.search}${location.hash}`);
  }
})();
