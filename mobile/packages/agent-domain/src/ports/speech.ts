export interface Asr {
  transcribe(pcm: Int16Array): Promise<string>;
  /** Streaming recognition with partial hypotheses (Part II §56). */
  listen?(): AsyncIterable<{ text: string; final: boolean }>;
}

export interface Tts {
  synthesize(text: string): AsyncIterable<Uint8Array>;
  cancel?(): void;
}

export interface Vad {
  isSpeech(frame: Int16Array): boolean;
  reset?(): void;
}

/** Native runtimes are reached through a bridge port so the JS side stays testable. */
export interface NativeSpeechBridge {
  asrTranscribe(pcm: Int16Array): Promise<string>;
  ttsSynthesize(text: string): Promise<Uint8Array>;
  ttsCancel(): void;
  available(): boolean;
  /**
   * Per-direction probes. On a real device these differ: a phone with no recognition model still
   * speaks, and a phone whose user denied the microphone still does everything except listen.
   * A bridge that reports only `available()` promises a capability the device may not have.
   * Optional so existing bridges keep working — absent means "ask `available()`".
   */
  asrAvailable?(): boolean;
  ttsAvailable?(): boolean;
}

export interface NativeModelBridge {
  /** Blocking generation on the native model runtime (llama.cpp / onnxruntime). */
  generate(req: { prompt: string; system?: string; maxTokens: number; temperature: number;
    stop?: readonly string[] }): Promise<string>;
  available(): boolean;
  readonly id: string;
}
