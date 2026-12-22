import type { Vad } from "@lap/agent-domain";

export interface EnergyVadOptions {
  /** RMS above which a frame counts as speech, in 16-bit sample units. */
  threshold?: number;
  /** Consecutive speech frames before speech is declared (debounce). */
  attackFrames?: number;
  /** Consecutive silent frames before speech is considered over (Part II §56 turn detection). */
  releaseFrames?: number;
}

/**
 * Energy-based VAD. Real, on-device, and cheap enough for the 2 GB target (Part II §96):
 * a neural VAD is a `Vad` adapter swap away (Playbook P-5) but must not be a prerequisite for
 * the voice channel to function.
 */
export class EnergyVad implements Vad {
  private readonly threshold: number;
  private readonly attackFrames: number;
  private readonly releaseFrames: number;
  private speechRun = 0;
  private silenceRun = 0;
  private speaking = false;

  constructor(options: EnergyVadOptions = {}) {
    this.threshold = options.threshold ?? 700;
    this.attackFrames = options.attackFrames ?? 2;
    this.releaseFrames = options.releaseFrames ?? 12;
  }

  isSpeech(frame: Int16Array): boolean {
    let sum = 0;
    for (let i = 0; i < frame.length; i++) {
      const s = frame[i] ?? 0;
      sum += s * s;
    }
    const rms = frame.length === 0 ? 0 : Math.sqrt(sum / frame.length);

    if (rms >= this.threshold) {
      this.speechRun += 1;
      this.silenceRun = 0;
      if (this.speechRun >= this.attackFrames) this.speaking = true;
    } else {
      this.silenceRun += 1;
      this.speechRun = 0;
      if (this.silenceRun >= this.releaseFrames) this.speaking = false;
    }
    return this.speaking;
  }

  reset(): void {
    this.speechRun = 0;
    this.silenceRun = 0;
    this.speaking = false;
  }
}
