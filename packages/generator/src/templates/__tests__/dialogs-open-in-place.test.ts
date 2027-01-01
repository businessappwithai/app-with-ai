/**
 * A dialog opens where it stays.
 *
 * It is centred by a transform, and the opening animation replaces that transform while it runs.
 * "Delete this record?" did not repeat the centring in the animation, so the box flew in from 256
 * pixels to the right and 90 below its place.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

it.each(["alert-dialog.tsx", "dialog.tsx"])("%s keeps its centring while it opens", (file) => {
  const source = readFileSync(
    join(
      import.meta.dirname,
      "../../../templates/tanstack-start-nestjs/frontend/src/components/ui",
      file
    ),
    "utf8"
  );
  const box = source.match(/"(fixed left-\[50%\][^"]*)"/)?.[1]?.split(" ") ?? [];
  expect(box).toEqual(
    expect.arrayContaining([
      "data-[state=open]:slide-in-from-left-1/2",
      "data-[state=open]:slide-in-from-top-[48%]",
      "data-[state=closed]:slide-out-to-left-1/2",
      "data-[state=closed]:slide-out-to-top-[48%]",
    ])
  );
});
