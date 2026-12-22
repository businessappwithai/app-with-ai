/**
 * Part II §52 — voice on the device browser/WebView.
 *
 * The transcript goes through exactly the same `AgentRuntime.process` call as a typed message,
 * tagged `channel: "voice"`. That is the point of §52: there is no second brain here, only a
 * different way in.
 *
 * There are two ways to obtain that transcript, and which one is available depends on where the
 * app is running:
 *
 * - **The Android shell** provides recognition natively (`PlatformSpeechRecognizer`). This is the
 *   path that matters on the target device, because a WebView does *not* implement the Web Speech
 *   API — `webkitSpeechRecognition` is a Chrome feature, absent from the WebView the APK hosts.
 * - **A browser** provides the Web Speech API. This is the path the end-to-end suite exercises.
 *
 * Native is preferred when present; the browser API is the fallback. Both report the same error
 * codes, so `voiceErrorMessage` is the single place that decides what a user is told.
 */

interface SpeechRecognitionAlternativeLike { transcript: string }
interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
  isFinal: boolean;
  length: number;
}
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: { length: number; [index: number]: SpeechRecognitionResultLike };
}
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

type RecognitionCtor = new () => SpeechRecognitionLike;

function recognitionCtor(): RecognitionCtor | undefined {
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

function nativeRecognition(): NonNullable<Window["LapNative"]> | undefined {
  const native = window.LapNative;
  if (native?.speechRecognitionAvailable?.() !== true) return undefined;
  return native;
}

export function voiceInputSupported(): boolean {
  return nativeRecognition() !== undefined || recognitionCtor() !== undefined;
}

export function speechOutputSupported(): boolean {
  return typeof window.speechSynthesis !== "undefined";
}

/** The language the recognizer should listen in. */
function language(): string {
  return navigator.language !== "" ? navigator.language : "en-US";
}

/**
 * Turns a recognizer error code into something worth showing a user, or `undefined` when the
 * failure is not one — an aborted utterance is what *stopping* looks like, and putting an error
 * in front of someone who just tapped the microphone off is a bug, not a courtesy.
 */
export function voiceErrorMessage(code: string | undefined): string | undefined {
  switch (code) {
    case "aborted":
      return undefined;
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone permission is needed for voice.";
    case "no-speech":
      return "I didn't catch anything — tap the microphone and try again.";
    case "audio-capture":
      return "This device has no microphone available for voice input.";
    case "network":
      return "Speech recognition needs a connection this device does not have right now.";
    case "language-not-supported":
      return "This device cannot recognize speech in this language.";
    default:
      return `Voice input failed (${code ?? "unknown"}).`;
  }
}

export interface VoiceCapture {
  stop(): void;
}

export interface VoiceCaptureHandlers {
  onPartial(text: string): void;
  onFinal(text: string): Promise<void> | void;
  onError(message: string): void;
  onEnd(): void;
}

/** Starts listening. Partial transcripts update the UI only — never a turn (Part II §56). */
export function startVoiceCapture(handlers: VoiceCaptureHandlers): VoiceCapture | undefined {
  const native = nativeRecognition();
  if (native !== undefined) return startNativeCapture(native, handlers);

  const Ctor = recognitionCtor();
  if (Ctor === undefined) {
    handlers.onError("This device's browser has no speech recognition.");
    return undefined;
  }
  return startBrowserCapture(Ctor, handlers);
}

function startNativeCapture(
  native: NonNullable<Window["LapNative"]>,
  handlers: VoiceCaptureHandlers,
): VoiceCapture {
  native.startRecognition?.(language(), {
    onPartial: (text) => {
      if (text.trim() !== "") handlers.onPartial(text.trim());
    },
    onFinal: (text) => {
      if (text.trim() !== "") void handlers.onFinal(text.trim());
    },
    onError: (code) => {
      const message = voiceErrorMessage(code);
      if (message !== undefined) handlers.onError(message);
    },
    onEnd: () => handlers.onEnd(),
  });

  // Cancel, not stop: the user tapping the microphone off wants the utterance dropped, not
  // transcribed and sent.
  return { stop: () => native.cancelRecognition?.() };
}

function startBrowserCapture(
  Ctor: RecognitionCtor,
  handlers: VoiceCaptureHandlers,
): VoiceCapture {
  const recognition = new Ctor();
  recognition.lang = language();
  recognition.continuous = false;
  recognition.interimResults = true;

  recognition.onresult = (event) => {
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      if (result === undefined) continue;
      const text = result[0].transcript.trim();
      if (text === "") continue;
      if (result.isFinal) void handlers.onFinal(text);
      else handlers.onPartial(text);
    }
  };
  recognition.onerror = (e) => {
    const message = voiceErrorMessage(e.error);
    if (message !== undefined) handlers.onError(message);
  };
  recognition.onend = () => handlers.onEnd();

  recognition.start();
  return { stop: () => recognition.abort() };
}

function nativeTts(): NonNullable<Window["LapNative"]> | undefined {
  const native = window.LapNative;
  if (native?.ttsAvailable?.() !== true) return undefined;
  return native;
}

/**
 * Speaks a response. Cancels anything in flight first — barge-in beats politeness (§57).
 *
 * The native engine is preferred for the same reason the native recognizer is: `speechSynthesis`
 * is not something a WebView can be relied on to provide, and the platform engine is already
 * loaded behind the bridge.
 */
export function speak(text: string): void {
  if (text.trim() === "") return;

  const native = nativeTts();
  if (native !== undefined) {
    native.ttsCancel();
    void native.ttsSpeak(text).catch(() => {
      /* I-9: a bridge that does not answer must not break the turn that produced the text. */
    });
    return;
  }

  if (!speechOutputSupported()) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = language();
  utterance.rate = 1.05;
  window.speechSynthesis.speak(utterance);
}

export function stopSpeaking(): void {
  nativeTts()?.ttsCancel();
  if (speechOutputSupported()) window.speechSynthesis.cancel();
}
