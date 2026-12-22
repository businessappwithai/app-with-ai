import type { NetworkMonitor, NetworkState } from "@lap/agent-domain";

type Listener = (state: NetworkState) => void;

/** Part II §123 — the online/degraded/offline/syncing state machine (I-13). */
export class DefaultNetworkMonitor implements NetworkMonitor {
  private current: NetworkState;
  private listeners: Listener[] = [];

  constructor(initial: NetworkState = "online") {
    this.current = initial;
  }

  state(): NetworkState { return this.current; }

  /** "degraded" still has a link but no usable services, so callers treat it as offline for
   *  live data while local reads keep working. */
  isOnline(): boolean { return this.current === "online" || this.current === "syncing"; }

  onChange(listener: Listener): () => void {
    this.listeners.push(listener);
    return () => { this.listeners = this.listeners.filter((l) => l !== listener); };
  }

  set(state: NetworkState): void {
    if (state === this.current) return;
    this.current = state;
    for (const l of this.listeners) l(state);
  }
}

/** Browser/WebView adapter: reflects `navigator.onLine` plus explicit service failures. */
export function attachBrowserNetwork(monitor: DefaultNetworkMonitor): () => void {
  const g = globalThis as {
    addEventListener?: (t: string, h: () => void) => void;
    removeEventListener?: (t: string, h: () => void) => void;
    navigator?: { onLine?: boolean };
  };
  if (g.addEventListener === undefined) return () => {};

  const online = (): void => monitor.set("syncing");
  const offline = (): void => monitor.set("offline");
  g.addEventListener("online", online);
  g.addEventListener("offline", offline);
  monitor.set(g.navigator?.onLine === false ? "offline" : "online");

  return () => {
    g.removeEventListener?.("online", online);
    g.removeEventListener?.("offline", offline);
  };
}
