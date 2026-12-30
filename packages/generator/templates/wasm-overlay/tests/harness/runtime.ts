/**
 * The two commands the runner starts: one suite, and the application's API.
 *
 * This edition has no Bun: Node runs the TypeScript suites by stripping their types, and
 * npm starts the API with the backend's own `start` script.
 */

export const suiteCommand = (file: string, timeoutMs: number): string[] => [
  process.execPath,
  "--test",
  `--test-timeout=${timeoutMs}`,
  file,
];

export const startCommand: string[] = ["npm", "run", "start"];
