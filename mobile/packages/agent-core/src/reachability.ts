import type { NetworkMonitor, NetworkState } from "@lap/agent-domain";

/** The part of the monitor this needs; `DefaultNetworkMonitor` has it, the port does not. */
export interface SettableNetwork extends NetworkMonitor {
  set(state: NetworkState): void;
}

/**
 * Part II §123, I-13 — the header says "Online" only if the server can actually be reached.
 *
 * The browser's `online` event means "there is a network", not "our API answers": a phone on
 * captive-portal Wi-Fi or with the server down is `online` to the browser and useless to the app.
 * Every HTTP client shares one `fetch`, so wrapping it observes the truth for all of them: a
 * transport failure or a 5xx/429 marks the link `degraded` (local data still serves, live data is
 * disclosed as unavailable); the next answer below 500 restores `online`.
 *
 * Not counted: a call the caller cancelled (`AbortError`, e.g. the end of a long poll or a
 * timeout it set itself), and a 4xx, which proves the server is up. A device the browser reports
 * `offline` stays offline: only the `online` and `degraded` states are ever changed here.
 */
export function withReachability(fetchImpl: typeof fetch, network: SettableNetwork): typeof fetch {
  return async (...args: Parameters<typeof fetch>): Promise<Response> => {
    let response: Response;
    try {
      response = await fetchImpl(...args);
    } catch (e) {
      if (!isCancellation(e) && (network.state() === "online" || network.state() === "syncing")) {
        network.set("degraded");
      }
      throw e;
    }
    if (response.status >= 500 || response.status === 429) {
      if (network.state() === "online" || network.state() === "syncing") network.set("degraded");
    } else if (network.state() === "degraded") {
      network.set("online");
    }
    return response;
  };
}

function isCancellation(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { name?: string }).name === "AbortError";
}

/**
 * A `degraded` link only recovers if something looks: live calls are skipped while it is degraded
 * (that is what the state means) and sync pauses, so nothing else would ever succeed again. This
 * probes as soon as the link degrades, then backs off (1 s, 2 s, 4 s … capped at `maxDelayMs`), and
 * stops once the state changes. `probe` must use the unwrapped fetch, or it would observe itself.
 * Returns a function that stops watching.
 */
export function watchRecovery(
  network: SettableNetwork,
  probe: () => Promise<boolean>,
  maxDelayMs = 15_000,
  setTimer: (fn: () => void, ms: number) => unknown = (fn, ms) => setTimeout(fn, ms),
  clearTimer: (handle: unknown) => void = (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
): () => void {
  let timer: unknown;
  let attempt = 0;
  let stopped = false;

  const schedule = (ms: number): void => {
    timer = setTimer(() => {
      void probe().then((ok) => {
        if (stopped || network.state() !== "degraded") return;
        if (ok) network.set("online");
        else {
          attempt += 1;
          schedule(Math.min(1000 * 2 ** (attempt - 1), maxDelayMs));
        }
      }, () => undefined);
    }, ms);
  };

  const off = network.onChange((state) => {
    if (state === "degraded") {
      attempt = 0;
      schedule(0);
    } else if (timer !== undefined) {
      clearTimer(timer);
      timer = undefined;
    }
  });
  return () => {
    stopped = true;
    off();
    if (timer !== undefined) clearTimer(timer);
  };
}
