import { AppError, type Asr, type NativeSpeechBridge, type Tts } from "@lap/agent-domain";
import { withTimeout } from "@lap/shared-kernel";

export interface SpeechTimeouts {
  asrMs?: number;
  ttsMs?: number;
}

/**
 * ASR/TTS run on the native side (Sherpa-ONNX-class runtimes, Part II §99); this adapter is the
 * JS half. I-9: both directions are bounded and raise typed errors the channel can fall back on.
 */
export class BridgeAsr implements Asr {
  constructor(
    private readonly bridge: NativeSpeechBridge,
    private readonly timeouts: SpeechTimeouts = {},
  ) {}

  async transcribe(pcm: Int16Array): Promise<string> {
    if (!(this.bridge.asrAvailable?.() ?? this.bridge.available())) {
      throw AppError.of("unavailable", "ASR runtime not available", { invariant: "I-9" });
    }
    return withTimeout(
      () => this.bridge.asrTranscribe(pcm),
      this.timeouts.asrMs ?? 4000,
      "asr.transcribe",
    );
  }
}

export class BridgeTts implements Tts {
  constructor(
    private readonly bridge: NativeSpeechBridge,
    private readonly timeouts: SpeechTimeouts = {},
  ) {}

  async *synthesize(text: string): AsyncIterable<Uint8Array> {
    if (!(this.bridge.ttsAvailable?.() ?? this.bridge.available())) {
      throw AppError.of("unavailable", "TTS runtime not available", { invariant: "I-9" });
    }
    // Sentence-at-a-time keeps first-audio latency inside the Part II §102 budget and makes
    // barge-in cheap: cancelling drops at most one pending sentence.
    for (const sentence of splitForSpeech(text)) {
      const audio = await withTimeout(
        () => this.bridge.ttsSynthesize(sentence),
        this.timeouts.ttsMs ?? 4000,
        "tts.synthesize",
      );
      yield audio;
    }
  }

  cancel(): void {
    this.bridge.ttsCancel();
  }
}

/** Split on sentence boundaries, keeping fragments speakable (never mid-number). */
export function splitForSpeech(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+(?=[A-Z(])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}
