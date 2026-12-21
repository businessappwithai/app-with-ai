/**
 * What of OpenBot's app this deployment offers: conversations with the one assistant, whose every
 * answer comes from the generated application and its reporting platform, and the person's own
 * Memory, which the assistant reads. Nothing else — no other Bots, agents, routines, skills,
 * connections, computers, files or voice — because each of those is a way for a message to go
 * somewhere other than the two products.
 *
 * Read by the overlay in three places: the navigation list (`lib/navigation.ts`), the signed-in
 * gate (`routes/_authed.tsx`, which sends any other address home) and the stylesheet below, for
 * the controls drawn inside OpenBot's own components.
 */

/** Navigation entries kept, by OpenBot's id. Settings, Admin and Teams go too: none is about the two products. */
export const NAVIGATION_IN_SCOPE: ReadonlySet<string> = new Set(["memory"]);

export function inScopeNavigation(item: { id: string }): boolean {
  return NAVIGATION_IN_SCOPE.has(item.id);
}

/** Addresses a signed-in person may open, under the base path. Everything else is sent home. */
const PATHS_IN_SCOPE = [
  /^\/$/,
  /^\/channel(\/|$)/,
  /^\/start\/[^/]+\/?$/,
  /^\/memory\/?$/,
  /^\/onboarding\/?$/,
];

export function inScopePath(pathname: string): boolean {
  const path = pathname === "" ? "/" : pathname;
  return PATHS_IN_SCOPE.some((pattern) => pattern.test(path));
}

/** Controls inside OpenBot's components that lead elsewhere, by their accessible names. */
export const CONTROLS_OUT_OF_SCOPE = [
  '[aria-label="Attach a file"]',
  '[aria-label="Dictate a message"]',
  '[aria-label="Open Computer"]',
  "[aria-label=\"This conversation's Bot\"]",
  'a[href*="/routines/"]',
  'a[href$="/bots"]',
  // The account menu's Organizations group: its settings and invitations are OpenBot's own screens.
  '[role="menu"] [role="group"]:has(a[href$="/settings/organization"])',
  'a[href$="/settings/organization"]',
  'a[href$="/invitations"]',
];

export function installScopeStyles(document: Document): void {
  const style = document.createElement("style");
  style.dataset.appwithai = "scope";
  style.textContent = `${CONTROLS_OUT_OF_SCOPE.join(",\n")} { display: none !important; }`;
  document.head.appendChild(style);
}
