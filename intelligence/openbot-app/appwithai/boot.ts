/**
 * Installed before anything else in OpenBot's app (the overlay imports it first in `main.tsx`).
 *
 * Every request the app makes goes through the page's `fetch` (its `lib/client.ts`, CopilotKit's
 * runtime client, and Better Auth's client, which looks `fetch` up on each call) or opens a
 * `WebSocket` (`lib/socket-url.ts`). Wrapping those two is what moves the whole app under the base
 * path, without editing each call site of a third-party checkout.
 */
import { underBase } from "./base";
import { installScopeStyles } from "./scope";

const BASE = import.meta.env.BASE_URL;

function move(url: string): string {
  return underBase(url, BASE, window.location);
}

const nativeFetch = window.fetch.bind(window);

window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  if (typeof input === "string") return nativeFetch(move(input), init);
  if (input instanceof URL) return nativeFetch(move(input.toString()), init);
  const moved = move(input.url);
  return nativeFetch(moved === input.url ? input : new Request(moved, input), init);
};

const NativeWebSocket = window.WebSocket;

class BasedWebSocket extends NativeWebSocket {
  constructor(url: string | URL, protocols?: string | string[]) {
    super(move(url.toString()), protocols);
  }
}

window.WebSocket = BasedWebSocket as typeof WebSocket;

// What is not offered here is not drawn (scope.ts).
installScopeStyles(document);
