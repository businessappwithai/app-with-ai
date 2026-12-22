/**
 * Where this build of OpenBot's app is served, and how its absolute API addresses are moved there.
 *
 * OpenBot's app is written for the root of its own origin: `/api/v2/...`, `/api/copilotkit`,
 * `/api/auth/...`. Here it is served at `/chat/` on the generated application's origin, where `/`
 * and `/api/*` are the application's. `underBase` is the one rule that moves an address: a URL on
 * this host whose path is `/api` or under it gets the base in front. Nothing else is touched — not
 * another host, not `/chat/...` (already under the base), not an asset.
 *
 * Pure, so it is tested without a browser (`openbot-app/__tests__/base.test.ts`).
 */

/** `/chat/` → `/chat`; `/` → ``. */
export function basePrefix(base: string): string {
  return base.replace(/\/+$/, "");
}

const SAME_ORIGIN_PROTOCOLS = new Set(["http:", "https:", "ws:", "wss:"]);

/**
 * The address `url` should really go to, given the page's `base` (Vite's `BASE_URL`) and its
 * `location`. A relative address comes back relative, an absolute one absolute.
 */
export function underBase(
  url: string,
  base: string,
  location: { href: string; host: string }
): string {
  const prefix = basePrefix(base);
  if (prefix === "") return url;
  let parsed: URL;
  try {
    parsed = new URL(url, location.href);
  } catch {
    return url;
  }
  if (!SAME_ORIGIN_PROTOCOLS.has(parsed.protocol) || parsed.host !== location.host) return url;
  if (parsed.pathname !== "/api" && !parsed.pathname.startsWith("/api/")) return url;
  parsed.pathname = prefix + parsed.pathname;
  const absolute = /^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith("//");
  return absolute ? parsed.toString() : parsed.pathname + parsed.search + parsed.hash;
}
