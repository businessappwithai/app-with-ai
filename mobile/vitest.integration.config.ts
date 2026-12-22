import { defineConfig } from "vitest/config";
import { workspaceAliases } from "./vitest.aliases.js";

export default defineConfig({
  resolve: { alias: workspaceAliases() },
  test: {
    include: ["tests/integration/**/*.test.ts"],
    environment: "node",
    testTimeout: 120_000,
    hookTimeout: 120_000,
    pool: "forks",
    fileParallelism: false,
  },
});
