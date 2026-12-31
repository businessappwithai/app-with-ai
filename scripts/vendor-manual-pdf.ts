#!/usr/bin/env bun
/**
 * Puts the manual's PDF maker beside the website, where the manuals it opens and the browser
 * edition's applications load it from: `website/assets/vendor/manual-pdf/`.
 *
 *   bun scripts/vendor-manual-pdf.ts            # after a change to manual-pdf.ts, or to takumi-pdf
 *   bun scripts/vendor-manual-pdf.ts --check
 *
 * Committed, as `vendor/pglite` is: the site is deployed without installing this repository.
 */
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const TO = join(ROOT, "website/assets/vendor/manual-pdf");
const WASM = "takumi_pdf_wasm_bg.wasm";

const built = await Bun.build({
  entrypoints: [join(ROOT, "packages/generator/src/browser/manual-pdf.entry.ts")],
  target: "browser",
  format: "esm",
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
  naming: { entry: "index.js", asset: "[name].[ext]" },
});
if (!built.success) throw new AggregateError(built.logs, "The PDF maker did not build");
const code = (await built.outputs.find((output) => output.kind === "entry-point")!.text())
  // The WebAssembly sits beside the module, wherever the site is served from.
  .replace(
    /new URL\("[^"]*takumi_pdf_wasm_bg[^"]*",\s*import\.meta\.url\)/,
    `new URL("./${WASM}",import.meta.url)`
  );
if (!code.includes(`new URL("./${WASM}",import.meta.url)`)) {
  throw new Error("takumi-pdf no longer loads its WebAssembly the way this script expects.");
}
const files: Array<[string, Uint8Array]> = [
  ["index.js", new TextEncoder().encode(code)],
  [WASM, await Bun.file(join(ROOT, "node_modules/takumi-pdf/pkg", WASM)).bytes()],
];

if (process.argv.includes("--check")) {
  for (const [name, bytes] of files) {
    const file = Bun.file(join(TO, name));
    if (!(await file.exists()) || !Bun.deepEquals(await file.bytes(), bytes)) {
      console.error(`✗ ${name} is out of date. Run: bun scripts/vendor-manual-pdf.ts`);
      process.exit(1);
    }
  }
  console.log("✓ website/assets/vendor/manual-pdf is up to date");
} else {
  for (const [name, bytes] of files) {
    await Bun.write(join(TO, name), bytes);
    console.log(`✓ ${name} ${(bytes.length / 1024).toFixed(0)} KB`);
  }
}
