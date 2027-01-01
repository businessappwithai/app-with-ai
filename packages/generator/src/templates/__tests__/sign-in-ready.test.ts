/**
 * The server sends the sign-in form as HTML before the code that answers it has loaded. A click in
 * between was lost: the generated browser tests stayed on the form in about one sign-in in four.
 *
 * The words of another language arrive later still, and the page is then drawn anew: an address
 * typed before that was gone, and on a signed-in page so was whatever had been opened.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const read = (path: string) =>
  readFileSync(
    join(import.meta.dirname, "../../../templates/tanstack-start-nestjs/frontend/src", path),
    "utf8"
  );
const login = read("routes/auth/login.tsx");

it("takes no input until the page answers it", () => {
  expect(login).toContain("const { settled: ready } = useLanguage();");
  const controls = [...login.matchAll(/disabled=\{([^}]+)\}/g)].map((m) => m[1]);
  expect(controls.length).toBeGreaterThanOrEqual(4);
  for (const condition of controls) expect(condition).toContain("!ready");
});

it("draws no signed-in screen before the words that stay", () => {
  expect(read("components/layout/app-layout.tsx")).toMatch(/if \(isLoading \|\| !settled \|\|/);
});

it("stops waiting for words that never come", () => {
  const words = read("lib/translations.tsx");
  expect(words).toContain("signal: AbortSignal.timeout(WORDS_PATIENCE_MS)");
  expect(words.slice(words.indexOf(".catch("))).toContain("settled: true");
});
