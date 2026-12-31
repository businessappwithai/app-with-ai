/**
 * The two commands the runner starts: one suite, and the application's API.
 *
 * Bun runs both. The browser edition, which has no Bun, brings its own copy of this file.
 */

export const suiteCommand = (file: string, timeoutMs: number): string[] => [
  "bun",
  "test",
  "--timeout",
  String(timeoutMs),
  file,
];

/** Run in `backend/`, whose own `start` script says what starting it means. */
export const startCommand: string[] = ["bun", "run", "start"];
