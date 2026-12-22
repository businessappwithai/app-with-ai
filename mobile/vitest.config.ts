import { defineConfig } from "vitest/config";
import { workspaceAliases } from "./vitest.aliases.js";

export default defineConfig({
  resolve: { alias: workspaceAliases() },
  test: {
    // On Bun, `import { z } from "zod"` of the unbundled package reads undefined inside Vitest.
    server: { deps: { inline: ["zod"] } },
    include: [
      "packages/**/*.test.ts", "services/**/*.test.ts", "infrastructure/**/*.test.ts",
      // The device app's platform layer is testable without a browser and worth testing there:
      // the end-to-end suite runs in Chromium, which cannot exercise the Android-only paths.
      "apps/**/*.test.ts",
      // ADR-0015: the deployment recipe (what reaches a layer, what reaches the page).
      "deploy/**/*.test.ts",
    ],
    environment: "node",
  },
});
