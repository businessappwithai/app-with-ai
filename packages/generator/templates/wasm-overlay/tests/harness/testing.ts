/**
 * The test vocabulary these suites are written in, for the edition that has no Bun.
 *
 * Everywhere else the suites run on `bun:test`. This application runs on Node with
 * PostgreSQL compiled to WebAssembly, so the overlay puts this file where the one that
 * names `bun:test` was, and every suite stays as it is.
 *
 * `node:test` supplies the runner. What it does not supply is `expect`, so this is
 * `expect` with exactly the matchers the suites use, and it fails loudly on any matcher
 * it does not have, rather than quietly passing.
 */

import { after, before, beforeEach, describe, it as nodeIt } from "node:test";

// `before`/`after` in node:test run once per file, which is what `beforeAll`
// and `afterAll` meant in bun:test. Re-exported under both names so the suites
// read the same as they did.
export { describe, beforeEach, before as beforeAll, after as afterAll, before, after };

type TestBody = () => void | Promise<void>;

/**
 * `it`, in the two shapes these suites already use.
 *
 * bun:test takes a timeout as a third positional argument and offers
 * `it.skipIf(condition)`; node:test takes an options object and offers neither.
 * Translating here rather than rewriting sixty call sites keeps the suites
 * readable and keeps the difference between the two runners in one place — and
 * a suite that quietly lost its timeout would not fail, it would flake.
 */
interface It {
  (name: string, body: TestBody, timeoutMs?: number): void;
  skip: (name: string, body?: TestBody, timeoutMs?: number) => void;
  only: (name: string, body: TestBody, timeoutMs?: number) => void;
  todo: (name: string, body?: TestBody) => void;
  /** `it.skipIf(cond)("…", fn)` — skip when the condition holds. */
  skipIf: (condition: unknown) => It;
}

function make(runner: typeof nodeIt, skipAll: boolean): It {
  const call = ((name: string, body: TestBody, timeoutMs?: number) => {
    const options = {
      ...(typeof timeoutMs === "number" ? { timeout: timeoutMs } : {}),
      ...(skipAll ? { skip: true } : {}),
    };
    runner(name, options, body);
  }) as It;

  call.skip = (name, body, timeoutMs) =>
    runner(name, { skip: true, ...(typeof timeoutMs === "number" ? { timeout: timeoutMs } : {}) },
      body ?? (() => {}));
  call.only = (name, body, timeoutMs) =>
    runner(name, { only: true, ...(typeof timeoutMs === "number" ? { timeout: timeoutMs } : {}) },
      body);
  call.todo = (name, body) => runner(name, { todo: true }, body ?? (() => {}));
  call.skipIf = (condition) => (condition ? make(runner, true) : call);
  return call;
}

export const it: It = make(nodeIt, false);
/** Some suites spell it `test`; both are the same thing. */
export const test: It = it;

/** node:test sets no limit of its own, so there is none to change. */
export const setDefaultTimeout = (_timeoutMs: number): void => {};

export { sleep } from "./sleep.ts";

function show(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (value instanceof Error) return value.message;
  try {
    const text = JSON.stringify(value);
    return text === undefined ? String(value) : text.length > 300 ? `${text.slice(0, 300)}…` : text;
  } catch {
    return String(value);
  }
}

function fail(
  actual: unknown,
  matcher: string,
  expected?: unknown,
  negated = false,
  message?: string
): never {
  const not = negated ? "not " : "";
  const tail = expected === undefined ? "" : ` ${show(expected)}`;
  const because = message ? `${message}: ` : "";
  throw new Error(`${because}expected ${show(actual)} ${not}${matcher}${tail}`);
}

/** Structural equality, deep enough for JSON the API returned. */
function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const [ka, kb] = [Object.keys(a as object), Object.keys(b as object)];
  if (ka.length !== kb.length) return false;
  return ka.every((key) =>
    deepEqual((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key])
  );
}

function has(container: unknown, item: unknown): boolean {
  if (typeof container === "string") return container.includes(String(item));
  if (Array.isArray(container)) return container.some((entry) => deepEqual(entry, item));
  return false;
}

function lengthOf(value: unknown): number | null {
  if (typeof value === "string" || Array.isArray(value)) return value.length;
  return null;
}

function build(actual: unknown, negated: boolean, message?: string) {
  const check = (ok: boolean, matcher: string, expected?: unknown) => {
    if (ok === negated) fail(actual, matcher, expected, negated, message);
  };
  const asNumber = (matcher: string): number => {
    if (typeof actual !== "number") fail(actual, `be a number to ${matcher}`, undefined, false, message);
    return actual;
  };

  return {
    toBe: (expected: unknown) => check(Object.is(actual, expected), "to be", expected),
    toEqual: (expected: unknown) => check(deepEqual(actual, expected), "to equal", expected),
    toBeTruthy: () => check(Boolean(actual), "to be truthy"),
    toBeFalsy: () => check(!actual, "to be falsy"),
    toBeNull: () => check(actual === null, "to be null"),
    toBeUndefined: () => check(actual === undefined, "to be undefined"),
    toBeDefined: () => check(actual !== undefined, "to be defined"),
    toContain: (item: unknown) => check(has(actual, item), "to contain", item),
    toMatch: (pattern: RegExp | string) =>
      check(
        typeof pattern === "string"
          ? String(actual).includes(pattern)
          : pattern.test(String(actual)),
        "to match",
        String(pattern)
      ),
    toContainEqual: (item: unknown) =>
      check(Array.isArray(actual) && has(actual, item), "to contain an entry equal to", item),
    toHaveLength: (length: number) =>
      check(lengthOf(actual) === length, "to have length", length),
    toBeGreaterThan: (n: number) => check(asNumber("compare") > n, "to be greater than", n),
    toBeGreaterThanOrEqual: (n: number) =>
      check(asNumber("compare") >= n, "to be greater than or equal to", n),
    toBeLessThan: (n: number) => check(asNumber("compare") < n, "to be less than", n),
    toBeLessThanOrEqual: (n: number) =>
      check(asNumber("compare") <= n, "to be less than or equal to", n),
    toBeInstanceOf: (constructor: abstract new (...args: never) => unknown) =>
      check(actual instanceof constructor, "to be an instance of", constructor.name),
    toThrow: () => {
      if (typeof actual !== "function") fail(actual, "be a function to throw");
      let threw = false;
      try {
        (actual as () => unknown)();
      } catch {
        threw = true;
      }
      check(threw, "to throw");
    },
  };
}

/**
 * `expect(value)`, optionally with a sentence saying what was being asserted.
 *
 * The message is the difference between "expected false to be true" — which
 * names neither the entity nor the property — and a line a reader can act on
 * without opening the suite. The signature matches the one every other runner
 * uses, so a case moved here from Vitest or Playwright keeps its message.
 */
export function expect(actual: unknown, message?: string) {
  return { ...build(actual, false, message), not: build(actual, true, message) };
}
