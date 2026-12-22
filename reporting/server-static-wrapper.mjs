/**
 * The production server: the built client's files, then the TanStack Start server for every
 * other request.
 *
 * `dist/server/server.js` alone renders pages but serves none of `dist/client/assets`, so a page
 * never hydrates and Sign In does nothing; this is what `bun run start`, the Docker image and a
 * `bun build --compile` binary run. Files are read from the working directory's `dist/client`
 * and `public`, so a compiled binary is started from the directory that holds them.
 */
import { extname, resolve, sep } from "node:path";
import { serve } from "bun";

const ROOT = process.cwd();
const STATIC_DIR = resolve(ROOT, "dist/client");
const PUBLIC_DIR = resolve(ROOT, "public");
const PORT = Number(process.env.PORT || 3000);

/** WebAssembly.instantiateStreaming refuses anything but application/wasm (DuckDB, Datasets). */
const MIME_TYPES = {
  ".js": "application/javascript",
  ".mjs": "application/javascript",
  ".css": "text/css",
  ".html": "text/html",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".eot": "application/vnd.ms-fontobject",
  ".wasm": "application/wasm",
  ".map": "application/json",
  ".txt": "text/plain",
};

const mainServer = (await import("./dist/server/server.js")).default;

/**
 * The file `pathname` names under `dir`, or null when it is outside `dir` or absent. `resolve`
 * removes `..`, and the separator in the comparison keeps `dist/client-other` out of `dist/client`.
 */
async function fileUnder(dir, pathname) {
  const path = resolve(dir, pathname.replace(/^\/+/, ""));
  if (!path.startsWith(dir + sep)) return null;
  const file = Bun.file(path);
  return (await file.exists()) ? { file, path } : null;
}

function fileResponse({ file, path }, cacheControl) {
  const headers = { "Content-Type": MIME_TYPES[extname(path)] ?? "application/octet-stream" };
  if (cacheControl) headers["Cache-Control"] = cacheControl;
  return new Response(file, { status: 200, headers });
}

serve({
  port: PORT,
  // A natural-language query waits on the model for longer than Bun's default 10-second idle
  // timeout, which Bun 1.5 applies before the first byte of the answer too. 255 is the maximum.
  idleTimeout: 255,
  async fetch(request) {
    const { pathname } = new URL(request.url);

    // Hashed build output: the name changes with the content, so a year is safe.
    if (pathname.startsWith("/assets/")) {
      const found = await fileUnder(STATIC_DIR, pathname);
      return found
        ? fileResponse(found, "public, max-age=31536000, immutable")
        : new Response("Not Found", { status: 404 });
    }

    if (pathname === "/favicon.ico" || pathname === "/icon.svg" || pathname.startsWith("/vs/")) {
      const found = await fileUnder(PUBLIC_DIR, pathname);
      if (found) return fileResponse(found, null);
    }

    return mainServer.fetch(request);
  },
});

console.log(
  `[server] listening on http://0.0.0.0:${PORT} (static: ${STATIC_DIR}, public: ${PUBLIC_DIR})`
);
