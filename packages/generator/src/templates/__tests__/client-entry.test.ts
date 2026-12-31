import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, it } from "vitest";

// TanStack Start may send `__TSR__.dehydrated` after the async script tag. A cached script ran
// first, found no data and left the page blank: seen once in 88 entities of a browser run.
it("starts the page only once the whole document has been read", async () => {
  const source = await readFile(
    join(
      import.meta.dirname,
      "../../../templates/tanstack-start-nestjs/frontend/src/client.tsx.hbs"
    ),
    "utf8"
  );
  expect(source).toContain('document.readyState === "loading"');
  expect(source).toContain('addEventListener("DOMContentLoaded", start');
  expect(source.match(/hydrateRoot\(/g)).toHaveLength(1);
});
