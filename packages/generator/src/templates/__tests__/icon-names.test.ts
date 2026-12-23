import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(import.meta.dirname, "../../../../..");
const FRONTEND = join(ROOT, "packages/generator/templates/tanstack-start-nestjs/frontend");
const MODELS = join(ROOT, "common/language/examples");

// 25 icon names, used 130 times by the published models, drew an emoji: the pinned set was older
// than the names. The editors package runs the same range, so its copy says what a name draws.
const range = /"lucide-react": "([^"]+)"/;
const require = createRequire(join(ROOT, "packages/editors/package.json"));
const icons = join(dirname(require.resolve("lucide-react")), "../esm/icons");

const kebab = (name: string) =>
  name
    .replace(/[\s_]+/g, "-")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1-$2")
    .replace(/([a-z\d])([A-Z])/g, "$1-$2")
    .replace(/([A-Za-z])(\d)/g, "$1-$2")
    .toLowerCase();

describe("the icons a model names", () => {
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
        .filter(
          (name) => !["js", "mjs"].some((ext) => existsSync(join(icons, `${kebab(name)}.${ext}`)))
        );
      expect(unknown).toEqual([]);
    }
  );

  it("fall back to a drawn shape, not an emoji", () => {
    const source = readFileSync(join(FRONTEND, "src/components/ui/icon.tsx"), "utf8");
    expect(source).not.toMatch(/\p{Extended_Pictographic}/u);
  });
});
