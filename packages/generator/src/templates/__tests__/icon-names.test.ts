import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { isKnownIcon, LUCIDE_ICONS } from "../../../../../common/language/icons";

const ROOT = resolve(import.meta.dirname, "../../../../..");
const FRONTEND = join(ROOT, "packages/generator/templates/tanstack-start-nestjs/frontend");
const MODELS = join(ROOT, "common/language/examples");

// 25 icon names, used 130 times by the published models, drew an emoji: the pinned set was older
// than the names. The editors package runs the same range, so its copy says what a name draws.
const range = /"lucide-react": "([^"]+)"/;
const require = createRequire(join(ROOT, "packages/editors/package.json"));
const icons = join(dirname(require.resolve("lucide-react")), "../esm/icons");

describe("the icons a model names", () => {
  it("are the ones the checker knows", async () => {
    const drawn = readFileSync(join(icons, "../dynamicIconImports.mjs"), "utf8");
    const ids = [...drawn.matchAll(/^\s*"([a-z][a-z\d-]*)": \(\) =>/gm)].map((match) => match[1]!);
    expect(ids.length).toBeGreaterThan(1900);
    expect([...LUCIDE_ICONS].sort()).toEqual(ids.sort());
  });

  it("come from the same set as the editors", () => {
    const of = (file: string) => range.exec(readFileSync(file, "utf8"))?.[1];
    expect(of(join(FRONTEND, "package.json.hbs"))).toBe(
      of(join(ROOT, "packages/editors/package.json"))
    );
  });

  it.each(readdirSync(MODELS).filter((file) => file.endsWith(".eml.mmd")))(
    "%s names only icons that can be drawn",
    (file) => {
      const text = readFileSync(join(MODELS, file), "utf8");
      const unknown = [...text.matchAll(/^\s*%%.*\bicon:\s*([A-Za-z][\w-]*)/gm)]
        .map((match) => match[1]!)
        .filter((name) => !isKnownIcon(name));
      expect(unknown).toEqual([]);
    }
  );

  it("fall back to a drawn shape, not an emoji", () => {
    const source = readFileSync(join(FRONTEND, "src/components/ui/icon.tsx"), "utf8");
    expect(source).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});
