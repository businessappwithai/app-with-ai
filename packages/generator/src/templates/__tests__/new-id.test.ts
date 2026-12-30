/**
 * A browser has `crypto.randomUUID` on `https://` and `localhost` only. The forms called it, so an
 * application opened at `http://<server>:4000` answered Save with nothing: the browser suite in
 * Docker, which opens `http://frontend:4000`, is what found it.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { newId } from "../../../templates/tanstack-start-nestjs/frontend/src/lib/new-id";

const ROOT = join(__dirname, "../../../../..");
const APP = join(ROOT, "packages/generator/templates/tanstack-start-nestjs/frontend/src");
const REPORTING = join(ROOT, "reporting/src");

const sources = (folder: string) =>
  readdirSync(folder, { recursive: true, encoding: "utf-8" })
    .filter((file) => /\.tsx?(\.hbs)?$/.test(file) && !/(^|\/)(__tests__|editors)\//.test(file))
    .map((file) => join(folder, file));

describe("ids made in a browser", () => {
  it("are version 4 UUIDs, and differ", () => {
    const ids = Array.from({ length: 200 }, newId);
    for (const id of ids) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("never come from crypto.randomUUID, which plain HTTP does not have", () => {
    const browser = [
      // The server runs the model assistant's runtime; new-id.ts names the call to say why not.
      ...sources(APP).filter((file) => !/lib\/(copilot-runtime|new-id)\.ts$/.test(file)),
      ...sources(join(ROOT, "packages/editors/src")),
      ...sources(join(REPORTING, "components")),
      ...sources(join(REPORTING, "hooks")),
    ];
    expect(browser.length).toBeGreaterThan(100);
    expect(browser.filter((file) => /randomUUID\(/.test(readFileSync(file, "utf-8")))).toEqual([]);
  });
});
