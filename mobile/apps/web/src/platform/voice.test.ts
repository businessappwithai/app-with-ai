/**
 * The voice paths the browser suite cannot reach.
 *
 * `tests/e2e` runs in Chromium, where the Web Speech API exists — so the branch that matters on
 * the actual device (an Android WebView, which has no Web Speech API and a native recognizer
 * instead) is exactly the branch no browser test can enter. These tests enter it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchSpeechEvent, installNativeBridge } from "./nativeBridge.js";
import {
  speak, startVoiceCapture, stopSpeaking, voiceErrorMessage, voiceInputSupported,
  type VoiceCaptureHandlers,
} from "./voice.js";

interface NativeStub {
  speechRecognitionAvailable: () => boolean;
  startRecognition: ReturnType<typeof vi.fn>;
  stopRecognition: ReturnType<typeof vi.fn>;
  cancelRecognition: ReturnType<typeof vi.fn>;
  ttsAvailable: () => boolean;
  ttsSpeak: ReturnType<typeof vi.fn>;
  ttsCancel: ReturnType<typeof vi.fn>;
}

function handlers(): VoiceCaptureHandlers & {
  partials: string[]; finals: string[]; errors: string[]; ended: number;
} {
  const state = { partials: [] as string[], finals: [] as string[], errors: [] as string[], ended: 0 };
  return {
    ...state,
    onPartial(text) { this.partials.push(text); },
    onFinal(text) { this.finals.push(text); },
    onError(message) { this.errors.push(message); },
    onEnd() { this.ended += 1; },
  };
}

/** A native bridge as `installNativeBridge` shapes it, minus the parts voice.ts does not use. */
function installNative(overrides: Partial<NativeStub> = {}): NativeStub {
  const native: NativeStub = {
    speechRecognitionAvailable: () => true,
    startRecognition: vi.fn(),
    stopRecognition: vi.fn(),
    cancelRecognition: vi.fn(),
    ttsAvailable: () => false,
    ttsSpeak: vi.fn(async () => "ok"),
    ttsCancel: vi.fn(),
    ...overrides,
  };
  (globalThis.window as unknown as { LapNative: unknown }).LapNative = native;
  return native;
}

beforeEach(() => {
  // A WebView: a window, a navigator, and neither SpeechRecognition nor speechSynthesis.
  (globalThis as unknown as { window: unknown }).window = {};
  // Node defines `navigator` as a getter, so it has to be replaced rather than assigned.
  Object.defineProperty(globalThis, "navigator", {
    configurable: true, value: { language: "en-GB" },
  });
});

afterEach(() => {
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { navigator?: unknown }).navigator;
});

describe("voice input on a WebView (Part II §52)", () => {
  it("is unsupported when neither the browser nor the shell can listen", () => {
    expect(voiceInputSupported()).toBe(false);
  });

  it("is supported through the native bridge with no Web Speech API present", () => {
    installNative();
    expect(voiceInputSupported()).toBe(true);
  });

  it("does not claim support when the shell reports no recognizer", () => {
    installNative({ speechRecognitionAvailable: () => false });
    expect(voiceInputSupported()).toBe(false);
  });

  it("prefers the native recognizer over the browser API when both exist", () => {
    const native = installNative();
    const start = vi.fn();
    (globalThis.window as unknown as { SpeechRecognition: unknown }).SpeechRecognition =
      class { start = start; stop() {} abort() {} lang = ""; continuous = false;
        interimResults = false; onresult = null; onerror = null; onend = null; };

    startVoiceCapture(handlers());

    expect(native.startRecognition).toHaveBeenCalledOnce();
    expect(start).not.toHaveBeenCalled();
  });

  it("listens in the device's language", () => {
    const native = installNative();
    startVoiceCapture(handlers());
    expect(native.startRecognition.mock.calls[0]?.[0]).toBe("en-GB");
  });

  it("streams partials and commits only the final transcript (§56)", () => {
    const native = installNative();
    const h = handlers();
    startVoiceCapture(h);

    // Drive the bridge exactly as the Kotlin side does: events, not a resolved promise.
    const bridgeHandlers = native.startRecognition.mock.calls[0]?.[1] as {
      onPartial(t: string): void; onFinal(t: string): void; onEnd(): void;
    };
    bridgeHandlers.onPartial("where is");
    bridgeHandlers.onFinal("where is MSCU1234567");
    bridgeHandlers.onEnd();

    expect(h.partials).toEqual(["where is"]);
    expect(h.finals).toEqual(["where is MSCU1234567"]);
    expect(h.ended).toBe(1);
  });

  it("cancels rather than stops when the user taps the microphone off", () => {
    const native = installNative();
    const capture = startVoiceCapture(handlers());
    capture?.stop();

    // Stopping would transcribe and send what was said; the user asked for the opposite.
    expect(native.cancelRecognition).toHaveBeenCalledOnce();
    expect(native.stopRecognition).not.toHaveBeenCalled();
  });

  it("reports a native recognition failure in the user's terms", () => {
    const native = installNative();
    const h = handlers();
    startVoiceCapture(h);
    const bridgeHandlers = native.startRecognition.mock.calls[0]?.[1] as {
      onError(code: string): void;
    };
    bridgeHandlers.onError("not-allowed");

    expect(h.errors).toEqual(["Microphone permission is needed for voice."]);
  });

  it("says so plainly when nothing can listen", () => {
    const h = handlers();
    expect(startVoiceCapture(h)).toBeUndefined();
    expect(h.errors[0]).toMatch(/no speech recognition/i);
  });
});

describe("voiceErrorMessage", () => {
  it("treats an aborted utterance as not an error", () => {
    // The user tapped the microphone off. Showing them a failure for doing so is the bug.
    expect(voiceErrorMessage("aborted")).toBeUndefined();
  });

  it("maps permission failures to the action that fixes them", () => {
    expect(voiceErrorMessage("not-allowed")).toMatch(/permission/i);
    expect(voiceErrorMessage("service-not-allowed")).toMatch(/permission/i);
  });

  it("distinguishes silence from breakage", () => {
    expect(voiceErrorMessage("no-speech")).toMatch(/didn't catch/i);
    expect(voiceErrorMessage("audio-capture")).toMatch(/no microphone/i);
  });

  it("still says something useful for a code it does not know", () => {
    expect(voiceErrorMessage("wat")).toBe("Voice input failed (wat).");
    expect(voiceErrorMessage(undefined)).toBe("Voice input failed (unknown).");
  });
});

describe("speech output", () => {
  it("uses the native engine when the shell provides one", () => {
    const native = installNative({ ttsAvailable: () => true });
    speak("Container MSCU1234567 is discharged.");

    expect(native.ttsCancel).toHaveBeenCalledOnce();       // barge-in first (§57)
    expect(native.ttsSpeak).toHaveBeenCalledWith("Container MSCU1234567 is discharged.");
  });

  it("never speaks an empty response", () => {
    const native = installNative({ ttsAvailable: () => true });
    speak("   ");
    expect(native.ttsSpeak).not.toHaveBeenCalled();
  });

  it("does not throw when neither engine exists", () => {
    expect(() => { speak("hello"); stopSpeaking(); }).not.toThrow();
  });

  it("survives a bridge that never answers (I-9)", async () => {
    const native = installNative({
      ttsAvailable: () => true,
      ttsSpeak: vi.fn(async () => { throw new Error("bridge timed out"); }),
    });
    expect(() => speak("hello")).not.toThrow();
    await Promise.resolve();
    expect(native.ttsSpeak).toHaveBeenCalledOnce();
  });
});

/**
 * The same path with the real shim in place: a raw `@JavascriptInterface` bridge as Android
 * injects it, wrapped by `installNativeBridge`, driven by `window.__lapSpeechEvent` exactly as
 * `AgentBridge.emitSpeech` drives it.
 */
describe("the native bridge shim end to end", () => {
  function installRawBridge(): { asrStart: ReturnType<typeof vi.fn> } {
    const raw = {
      modelAvailable: () => false,
      modelGenerate: vi.fn(),
      speechAvailable: () => true,
      asrAvailable: () => false,
      asrStreamingAvailable: () => true,
      ttsAvailable: () => false,
      asrTranscribe: vi.fn(),
      asrStart: vi.fn(),
      asrStop: vi.fn(),
      asrCancel: vi.fn(),
      ttsSpeak: vi.fn(),
      ttsCancel: vi.fn(),
    };
    (globalThis.window as unknown as { LapNativeBridge: unknown }).LapNativeBridge = raw;
    installNativeBridge();
    return raw;
  }

  it("carries a whole utterance from the Kotlin side to the UI", () => {
    const raw = installRawBridge();
    const h = handlers();
    startVoiceCapture(h);

    expect(raw.asrStart).toHaveBeenCalledWith("en-GB");
    const emit = (globalThis.window as unknown as {
      __lapSpeechEvent: (e: { kind: string; text: string }) => void;
    }).__lapSpeechEvent;

    emit({ kind: "partial", text: "where is" });
    emit({ kind: "final", text: "where is MSCU1234567" });
    emit({ kind: "end", text: "" });

    expect(h.partials).toEqual(["where is"]);
    expect(h.finals).toEqual(["where is MSCU1234567"]);
    expect(h.ended).toBe(1);

    // `end` is terminal. A late event from a finished utterance must not reopen it.
    emit({ kind: "final", text: "late" });
    expect(h.finals).toEqual(["where is MSCU1234567"]);
  });

  it("ignores events that arrive with nobody listening", () => {
    expect(() => dispatchSpeechEvent({ kind: "final", text: "orphan" })).not.toThrow();
  });
});
