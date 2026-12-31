/**
 * Nothing scans the front end template's `src/lib`: the generator copies it file by file. A new
 * file it does not name is an import that resolves nowhere, and no generated front end builds.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

const ROOT = join(__dirname, "../../..");

it("the generator names every file of the front end's src/lib", () => {
  const generator = readFileSync(
    join(ROOT, "src/generators/tanstack-start-nestjs/tanstack-start-frontend.generator.ts"),
    "utf-8"
  );
  const files = readdirSync(join(ROOT, "templates/tanstack-start-nestjs/frontend/src/lib"), {
    withFileTypes: true,
  })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name.replace(/\.hbs$/, ""));
  expect(files.length).toBeGreaterThan(15);
  expect(files.filter((file) => !generator.includes(file))).toEqual([]);
});
