// Flat config. ESLint 9 removed .eslintrc.cjs support by default; see ADR-0003 for the
// documented divergence from §III.1's file name (protocol P-7).
import js from "@eslint/js";
import tseslint from "@typescript-eslint/eslint-plugin";
import tsparser from "@typescript-eslint/parser";

export default [
  {
    ignores: [
      "**/node_modules/**", "**/dist/**", "**/build/**", "**/*.d.ts",
      "apps/android/**", "tests/e2e/artifacts/**",
      // Claude Code harness hooks (gstack team mode), not platform code.
      ".claude/**",
    ],
  },
  js.configs.recommended,
  {
    files: ["**/*.ts", "**/*.tsx"],
    languageOptions: {
      parser: tsparser,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
      globals: { console: "readonly", process: "readonly", fetch: "readonly", setTimeout: "readonly",
        clearTimeout: "readonly", setInterval: "readonly", clearInterval: "readonly",
        AbortController: "readonly", TextEncoder: "readonly", TextDecoder: "readonly",
        URL: "readonly", crypto: "readonly", performance: "readonly", structuredClone: "readonly" },
    },
    plugins: { "@typescript-eslint": tseslint },
    rules: {
      ...tseslint.configs.recommended.rules,
      // §0.7: no floating promises, no unbounded awaits slipping through review.
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": ["error", { prefer: "type-imports" }],
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "no-restricted-syntax": [
        "error",
        {
          // §0.7: no thrown strings — use the AppError taxonomy.
          selector: "ThrowStatement > Literal",
          message: "Throw AppError, never a string literal (§0.7).",
        },
      ],
      "no-undef": "off",
      "no-console": "off",
    },
  },
  {
    // Composition roots, scripts and servers legitimately write to stdout.
    files: ["scripts/**/*.ts", "services/**/*.ts", "tests/**/*.ts", "apps/web/src/**/*.ts"],
    rules: { "@typescript-eslint/no-explicit-any": "off" },
  },
];
