import { defineConfig } from "vitest/config";
import { workspaceAliases } from "./vitest.aliases.js";

export default defineConfig({
  resolve: { alias: workspaceAliases() },
  test: {
    // On Bun, `import { z } from "zod"` of the unbundled package reads undefined inside Vitest.
    server: { deps: { inline: ["zod"] } },
    include: ["tests/integration/**/*.test.ts"],
    environment: "node",
    testTimeout: 120_000,
    hookTimeout: 120_000,
    pool: "forks",
    fileParallelism: false,
  },
});
