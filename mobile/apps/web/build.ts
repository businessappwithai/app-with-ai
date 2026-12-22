// Bundles the device app and (with --serve) serves it.
//
// PGlite ships `pglite.wasm`, `pglite.data` and `vector.tar.gz` and reaches them through
// `new URL("./pglite.wasm", import.meta.url)`. esbuild rewrites those to emitted asset URLs when
// the extensions are given the `file` loader — so the WASM database and the pgvector extension
// both load from the app's own origin, which is what the Android WebView needs (no CDN, no
// network at boot).
import { createServer } from "node:http";
import { cp, mkdir, readFile, rm, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import * as esbuild from "esbuild";

const here = fileURLToPath(new URL(".", import.meta.url));
const outDir = resolve(here, "dist");
const publicDir = resolve(here, "public");

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".data": "application/octet-stream",
  ".gz": "application/gzip",
};

/**
 * esbuild keeps PGlite's `new URL("./pglite.wasm", import.meta.url)` as a runtime URL relative to
 * the emitted bundle rather than inlining it, so the three runtime assets have to sit next to
 * `app.js`. Copying them from the installed package (not a CDN) is what lets the app cold-start
 * with no network — the Android WebView loads all of this from local assets.
 */
async function copyPGliteAssets(): Promise<string[]> {
  const require = createRequire(import.meta.url);
  const pgliteDist = dirname(require.resolve("@electric-sql/pglite"));
  const assets = ["pglite.wasm", "pglite.data", "vector.tar.gz"];
  const copied: string[] = [];
  for (const asset of assets) {
    await cp(join(pgliteDist, asset), join(outDir, asset));
    copied.push(asset);
  }
  return copied;
}

/**
 * ADR-0008 — zod v4 (pulled in by AG-UI) re-exports every message locale as `z.locales`, a
 * namespace export the bundler cannot tree-shake: ~150 KB minified of translations the device
 * never shows. Nothing here selects a locale, and zod configures English itself, so the locale
 * index is narrowed to English. A caller reaching for another `z.locales.*` would get undefined.
 */
const zodEnglishOnly: esbuild.Plugin = {
  name: "zod-english-only",
  setup(b) {
    b.onResolve({ filter: /^\.\.\/locales\/index\.js$/ }, (args) => {
      if (!/[\\/]zod[\\/]v4[\\/]/.test(args.importer)) return undefined;
      return { path: join(args.resolveDir, "..", "locales", "index.js"), namespace: "zod-locales" };
    });
    b.onLoad({ filter: /.*/, namespace: "zod-locales" }, (args) => ({
      contents: 'export { default as en } from "./en.js";',
      resolveDir: dirname(args.path),
      loader: "js",
    }));
  },
};

export async function build(options: { minify?: boolean } = {}): Promise<void> {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(outDir, { recursive: true });
  await cp(publicDir, outDir, { recursive: true });

  await esbuild.build({
    entryPoints: [resolve(here, "src/main.tsx")],
    outfile: join(outDir, "app.js"),
    bundle: true,
    format: "esm",
    target: ["es2022", "chrome110", "safari16"],
    platform: "browser",
    jsx: "automatic",
    sourcemap: true,
    minify: options.minify ?? false,
    // Assets PGlite fetches at runtime; keep the names stable so the service worker can cache them.
    loader: { ".wasm": "file", ".data": "file", ".tar.gz": "file" },
    assetNames: "assets/[name]",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    plugins: [zodEnglishOnly],
    logLevel: "warning",
  });

  const assets = await copyPGliteAssets();
  console.log(`copied runtime assets: ${assets.join(", ")}`);
}

async function serve(port: number): Promise<void> {
  const server = createServer((req, res) => {
    void (async () => {
      const requested = decodeURIComponent((req.url ?? "/").split("?")[0] ?? "/");
      const relative = normalize(requested === "/" ? "/index.html" : requested).replace(/^(\.\.[/\\])+/, "");
      const file = join(outDir, relative);

      try {
        const info = await stat(file);
        if (!info.isFile()) throw new Error("not a file");
        const body = await readFile(file);
        res.writeHead(200, {
          "content-type": MIME[extname(file)] ?? "application/octet-stream",
          "content-length": body.byteLength,
          // PGlite's WASM build is happier with these, and they are what the Android
          // WebView asset loader sets too.
          "cross-origin-opener-policy": "same-origin",
          "cross-origin-embedder-policy": "require-corp",
          "cache-control": "no-store",
        });
        res.end(body);
      } catch {
        res.writeHead(404, { "content-type": "text/plain" }).end("not found");
      }
    })();
  });
  await new Promise<void>((resolveListen) => server.listen(port, resolveListen));
  console.log(`device app: http://localhost:${port}`);
}

async function main(): Promise<void> {
  const minify = process.argv.includes("--minify");
  await build({ minify });
  console.log(`built ${outDir}`);
  if (process.argv.includes("--serve")) {
    const portArg = process.argv.find((a) => a.startsWith("--port="));
    await serve(portArg === undefined ? 5173 : Number.parseInt(portArg.split("=")[1] ?? "5173", 10));
  }
}

const invokedDirectly = process.argv[1] !== undefined
  && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  main().catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
}
