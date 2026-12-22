/**
 * Promise shim over the Android `@JavascriptInterface` bridge.
 *
 * A `JavascriptInterface` method can only return a primitive synchronously, so the native side
 * takes a callback id and resolves through `window.__lapResolve`. This module turns that into the
 * promise-shaped `window.LapNative` the platform's `NativeModelBridge` / `NativeSpeechBridge`
 * adapters expect, and it is a no-op in a plain browser (there is no bridge to wrap).
 *
 * Recognition is the exception to the promise shape: it streams. Partial hypotheses arrive while
 * the user is still speaking (Part II §56), so the native side pushes events through
 * `window.__lapSpeechEvent` and this module hands them to whoever is currently listening.
 */

import { AppError, type DeviceKeyProvider } from "@lap/agent-domain";
import type { NativeAuth, NativeAuthEvent } from "./session.js";

interface RawBridge {
  modelAvailable(): boolean;
  modelGenerate(requestJson: string, callbackId: string): void;
  speechAvailable(): boolean;
  asrAvailable(): boolean;
  asrStreamingAvailable(): boolean;
  ttsAvailable(): boolean;
  asrTranscribe(pcmBase64: string, callbackId: string): void;
  asrStart(languageTag: string): void;
  asrStop(): void;
  asrCancel(): void;
  ttsSpeak(text: string, callbackId: string): void;
  ttsCancel(): void;
  pendingCaller(): string;
  deviceKey?(): string;
  wipeDeviceKey?(): boolean;
  signInAvailable?(): boolean;
  signedIn?(): boolean;
  startSignIn?(): boolean;
  accessToken?(callbackId: string): void;
  signOut?(callbackId: string): void;
}

/** What the native recognizer reports. The codes match the Web Speech vocabulary. */
export interface NativeRecognitionHandlers {
  onPartial(text: string): void;
  onFinal(text: string): void;
  onError(code: string): void;
  onEnd(): void;
}

interface SpeechEvent {
  kind: "partial" | "final" | "error" | "end";
  text: string;
}

declare global {
  interface Window {
    LapNativeBridge?: RawBridge;
    __lapResolve?: (payload: { id: string; value: string }) => void;
    __lapSpeechEvent?: (event: SpeechEvent) => void;
    __lapAuthEvent?: (event: NativeAuthEvent) => void;
  }
}

const pending = new Map<string, (value: string) => void>();
let nextId = 0;

/** At most one utterance is in flight; a second `start` supersedes the first. */
let listening: NativeRecognitionHandlers | undefined;

/** I-9: a native call that never calls back must not hang the turn. */
function call(
  invoke: (callbackId: string) => void,
  timeoutMs: number,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const id = `cb${(nextId += 1)}`;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`native bridge call ${id} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    pending.set(id, (value) => {
      clearTimeout(timer);
      pending.delete(id);
      resolve(value);
    });
    invoke(id);
  });
}

/** Exported for the unit tests; the dispatch rules are the part worth pinning down. */
export function dispatchSpeechEvent(event: SpeechEvent): void {
  const handlers = listening;
  if (handlers === undefined) return;
  switch (event.kind) {
    case "partial":
      handlers.onPartial(event.text);
      return;
    case "final":
      handlers.onFinal(event.text);
      return;
    case "error":
      handlers.onError(event.text);
      return;
    case "end":
      // `end` is terminal: nothing after it belongs to this utterance.
      listening = undefined;
      handlers.onEnd();
  }
}

export function installNativeBridge(): boolean {
  const raw = window.LapNativeBridge;
  if (raw === undefined) return false;

  window.__lapResolve = ({ id, value }) => {
    pending.get(id)?.(value);
  };
  window.__lapSpeechEvent = dispatchSpeechEvent;

  window.LapNative = {
    modelAvailable: () => raw.modelAvailable(),
    modelGenerate: (request) => call((id) => raw.modelGenerate(request, id), 20_000),
    speechAvailable: () => raw.speechAvailable(),
    asrAvailable: () => raw.asrAvailable(),
    ttsAvailable: () => raw.ttsAvailable(),
    asrTranscribe: (pcm) => call((id) => raw.asrTranscribe(pcm, id), 8000),
    ttsSpeak: (text) => call((id) => raw.ttsSpeak(text, id), 8000),
    ttsCancel: () => raw.ttsCancel(),

    pendingCaller: () => raw.pendingCaller(),

    speechRecognitionAvailable: () => raw.asrStreamingAvailable(),
    startRecognition: (languageTag, handlers) => {
      listening = handlers;
      raw.asrStart(languageTag);
    },
    stopRecognition: () => raw.asrStop(),
    // Cancelling does not drop the handlers: the native side still reports `end`, and that event
    // is what releases the microphone in the UI.
    cancelRecognition: () => raw.asrCancel(),
  };
  return true;
}

/**
 * ADR-0012 — the device's data key, held by the Android Keystore and handed over once per launch.
 * Undefined in a plain browser (no bridge) and on an older shell that predates the method, in which
 * case the platform stores unsealed and says so.
 */
export function nativeDeviceKeys(): DeviceKeyProvider | undefined {
  const raw = window.LapNativeBridge;
  if (raw?.deviceKey === undefined) return undefined;
  return {
    async dataKey() {
      const encoded = raw.deviceKey?.() ?? "";
      if (encoded === "") {
        throw AppError.of("unavailable", "this device cannot supply a data key", { invariant: "I-13" });
      }
      return Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
    },
    async destroy() {
      raw.wipeDeviceKey?.();
    },
  };
}

const authListeners = new Set<(event: NativeAuthEvent) => void>();

/**
 * Part II §89 — sign-in through the shell. Undefined in a browser and in a build with no issuer
 * configured, in which case the device runs without a login (a server in `AUTH_MODE=dev`).
 *
 * The refresh token never crosses the bridge; only short-lived access tokens do (ADR-0010).
 */
export function nativeAuth(): NativeAuth | undefined {
  const raw = window.LapNativeBridge;
  if (raw?.signInAvailable === undefined || !raw.signInAvailable()) return undefined;
  window.__lapAuthEvent = (event) => {
    for (const listener of [...authListeners]) listener(event);
  };
  return {
    signedIn: () => raw.signedIn?.() ?? false,
    startSignIn: () => raw.startSignIn?.() ?? false,
    async accessToken() {
      // I-9: a token call that never answers must not hang the app. 12 s covers a token refresh.
      const answer = await call((id) => raw.accessToken?.(id), 12_000);
      return parseTokenAnswer(answer);
    },
    async signOut() {
      await call((id) => raw.signOut?.(id), 12_000);
    },
    onEvent(handler) {
      authListeners.add(handler);
      return () => authListeners.delete(handler);
    },
  };
}

/** Exported for the unit tests: any answer that is not a well-formed token is "no token". */
export function parseTokenAnswer(answer: string): string | undefined {
  try {
    const parsed = JSON.parse(answer) as { status?: string; token?: string };
    return parsed.status === "token" && typeof parsed.token === "string" && parsed.token !== ""
      ? parsed.token : undefined;
  } catch {
    return undefined;
  }
}
