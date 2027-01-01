/**
 * The mail and lock icons in the sign-in boxes are sharp, and a press on one is a press on its box.
 *
 * Each box had `backdrop-blur-sm`. A backdrop filter blurs what is behind the element and draws the
 * element over it, so each box blurred its own icon into a smudge. A box switched off is half
 * transparent, which puts it over its icon in the same way: hence the icon's own place in front.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const page = readFileSync(
  join(
    import.meta.dirname,
    "../../../templates/tanstack-start-nestjs/frontend/src/routes/auth/login.tsx"
  ),
  "utf8"
);

describe.each([
  ["Mail", "email"],
  ["Lock", "password"],
])("the %s icon in the %s box", (icon, id) => {
  const drawn = page.match(new RegExp(`<${icon} className="([^"]*)"`))?.[1]?.split(" ") ?? [];
  const input = page.slice(page.indexOf(`id="${id}"`));
  const box = input.slice(0, input.indexOf("/>")).match(/className="([^"]*)"/)?.[1] ?? "";

  it("has nothing blurring it", () => {
    expect(box).not.toBe("");
    expect(box).not.toContain("backdrop-");
  });

  it("is in front of the box, and lets a press through to it", () => {
    expect(drawn).toEqual(expect.arrayContaining(["absolute", "z-10", "pointer-events-none"]));
  });
});
