/**
 * The languages the request being served asks for, the most wanted first: the
 * `app_language` cookie the language picker sets, then Accept-Language. Kept
 * apart from the logger's request context, whose every field is on every line.
 */

import { AsyncLocalStorage } from "node:async_hooks";

const store = new AsyncLocalStorage<string[]>();

export function wantedLanguages(headers: Record<string, unknown> | undefined): string[] {
  const chosen = /(?:^|;\s*)app_language=([^;]+)/.exec(String(headers?.cookie ?? ""))?.[1];
  const accepted = String(headers?.["accept-language"] ?? "")
    .split(",")
    .slice(0, 10)
    .map((part) => {
      const [tag = "", ...rest] = part.trim().split(";");
      const q = rest.map((each) => /^\s*q=([\d.]+)/.exec(each)?.[1]).find(Boolean);
      return { tag, q: q ? Number(q) : 1 };
    })
    .filter(({ tag, q }) => tag && tag !== "*" && q > 0)
    .sort((a, b) => b.q - a.q)
    .map(({ tag }) => tag);
  return chosen ? [chosen, ...accepted] : accepted;
}

/** Call before the hook's first await: `enterWith` reaches only what follows it. */
export function beginLanguages(headers: Record<string, unknown> | undefined): void {
  store.enterWith(wantedLanguages(headers));
}

export function askedLanguages(): string[] {
  return store.getStore() ?? [];
}
