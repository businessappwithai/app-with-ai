// On a translated page: puts the text that page scripts write into the page's
// language (the HTML itself is translated by the build). Matching is by whole
// text node; {0} in a string stands for a part that varies and is kept.
(() => {
  const url = document.currentScript?.dataset.strings;

  // The page has a <base> (see scripts/i18n/page.mjs), so a "#section" link a
  // script writes would leave the page: keep it here.
  document.addEventListener("click", (event) => {
    const link = event.target.closest?.('a[href^="#"]');
    if (!link || event.defaultPrevented) return;
    event.preventDefault();
    location.hash = link.getAttribute("href");
  });

  if (!url) return;
  const SKIP = "pre, code, textarea, script, style, [data-i18n-skip], [translate='no']";
  const ATTRS = ["title", "aria-label", "placeholder", "alt"];
  const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  fetch(url)
    .then((response) => response.json())
    .then((strings) => {
      const exact = new Map(Object.entries(strings));
      const patterns = Object.entries(strings)
        .filter(([english]) => /\{\d\}/.test(english) && english.replace(/\{\d\}|\W/g, "").length >= 4)
        .map(([english, other]) => ({
          order: [...english.matchAll(/\{(\d)\}/g)].map((m) => m[1]),
          match: new RegExp(`^${english.split(/\{\d\}/).map(escape).join("([\\s\\S]*?)")}$`),
          other,
        }));

      const translate = (text) => {
        const trimmed = text.replace(/\s+/g, " ").trim();
        if (!trimmed) return null;
        let found = exact.get(trimmed);
        if (found === undefined) {
          for (const { match, order, other } of patterns) {
            const parts = match.exec(trimmed);
            if (!parts) continue;
            found = other.replace(/\{(\d)\}/g, (_m, n) => parts[order.indexOf(n) + 1] ?? "");
            break;
          }
        }
        if (found === undefined || found === trimmed) return null;
        return `${/^\s/.test(text) ? " " : ""}${found}${/\s$/.test(text) ? " " : ""}`;
      };

      const attributes = (element) => {
        for (const name of ATTRS) {
          const value = element.getAttribute(name);
          const next = value && translate(value);
          if (next) element.setAttribute(name, next);
        }
      };
      const textNode = (node) => {
        if (!node.parentElement || node.parentElement.closest(SKIP)) return;
        const next = translate(node.nodeValue);
        if (next) node.nodeValue = next;
      };
      const tree = (node) => {
        if (node.nodeType === Node.TEXT_NODE) return textNode(node);
        if (node.nodeType !== Node.ELEMENT_NODE || node.closest(SKIP)) return;
        attributes(node);
        for (const child of node.childNodes) tree(child);
      };

      tree(document.body);
      new MutationObserver((changes) => {
        for (const change of changes) {
          if (change.type === "childList") for (const node of change.addedNodes) tree(node);
          else if (change.type === "characterData") textNode(change.target);
          else if (!change.target.closest(SKIP)) attributes(change.target);
        }
      }).observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ATTRS,
      });
    });
})();
