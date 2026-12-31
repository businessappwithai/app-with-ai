#!/usr/bin/env bun
/**
 * Writes `packages/generator/templates/common/manual-fonts.ts`: the fonts a manual's PDF is
 * set in, inside a source file, so that a compiled executable, a container and a browser tab
 * all have them with nothing to read from disk or fetch.
 *
 *   bun scripts/build-manual-fonts.ts          # after moving either @fontsource package
 *   bun scripts/build-manual-fonts.ts --check
 *
 * Both fonts are under the SIL Open Font License 1.1.
 */
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const OUT = join(ROOT, "packages/generator/templates/common/manual-fonts.ts");
const FONTS = [
  ["Inter", "inter", ["latin", "latin-ext", "cyrillic", "greek"]],
  ["Newsreader", "newsreader", ["latin", "latin-ext"]],
] as const;

const entries: string[] = [];
for (const [name, slug, subsets] of FONTS) {
  for (const subset of subsets) {
    const file = `@fontsource-variable/${slug}/files/${slug}-${subset}-wght-normal.woff2`;
    const bytes = await Bun.file(join(ROOT, "node_modules", file)).arrayBuffer();
    entries.push(
      `  // ${file}\n  { name: "${name}", data: "${Buffer.from(bytes).toString("base64")}" },`
    );
  }
}
const source = `/**
 * Written by scripts/build-manual-fonts.ts. Do not edit.
 *
 * The fonts of the manual's PDF: Inter (Copyright The Inter Project Authors) and Newsreader
 * (Copyright The Newsreader Project Authors), both under the SIL Open Font License 1.1,
 * https://openfontlicense.org.
 */
export const MANUAL_FONTS: ReadonlyArray<{ name: string; data: string }> = [
${entries.join("\n")}
];
`;

if (process.argv.includes("--check")) {
  const same = (await Bun.file(OUT).text()) === source;
  console.log(same ? "✓ manual-fonts.ts is up to date" : "✗ run bun scripts/build-manual-fonts.ts");
  process.exit(same ? 0 : 1);
}
await Bun.write(OUT, source);
console.log(`✓ wrote ${OUT} (${Math.round(source.length / 1024)} KB)`);
