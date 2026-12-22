import { describe, expect, it } from "vitest";
import { TestNativeSpeechBridge } from "@lap/agent-domain/testing";
import { EnergyVad } from "./vad.js";
import { BridgeAsr, BridgeTts, splitForSpeech } from "./bridge.js";

function frame(amplitude: number, length = 160): Int16Array {
  return Int16Array.from({ length }, (_, i) => (i % 2 === 0 ? amplitude : -amplitude));
}

describe("EnergyVad (Part II §56)", () => {
  it("declares speech only after the attack window, ignoring a single loud sample", () => {
    const vad = new EnergyVad({ threshold: 700, attackFrames: 2, releaseFrames: 3 });
    expect(vad.isSpeech(frame(5000))).toBe(false);   // one loud frame is not speech
    expect(vad.isSpeech(frame(5000))).toBe(true);
  });

  it("holds through a brief pause and releases after sustained silence", () => {
    const vad = new EnergyVad({ threshold: 700, attackFrames: 1, releaseFrames: 3 });
    expect(vad.isSpeech(frame(5000))).toBe(true);
    expect(vad.isSpeech(frame(0))).toBe(true);       // a gap between words is not the end of a turn
    expect(vad.isSpeech(frame(0))).toBe(true);
    expect(vad.isSpeech(frame(0))).toBe(false);
  });

  it("treats an empty frame as silence rather than dividing by zero", () => {
    expect(new EnergyVad().isSpeech(new Int16Array(0))).toBe(false);
  });

  it("resets cleanly between calls", () => {
    const vad = new EnergyVad({ attackFrames: 1 });
    vad.isSpeech(frame(9000));
    vad.reset();
    expect(vad.isSpeech(frame(0))).toBe(false);
  });
});

describe("speech bridge (I-9)", () => {
  it("raises a typed error when the runtime is absent", async () => {
    const asr = new BridgeAsr(new TestNativeSpeechBridge("", false));
    await expect(asr.transcribe(frame(0))).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("bounds a hanging transcription", async () => {
    const asr = new BridgeAsr({
      available: () => true,
      asrTranscribe: () => new Promise(() => {}),
      ttsSynthesize: async () => new Uint8Array(),
      ttsCancel: () => {},
    }, { asrMs: 30 });
    await expect(asr.transcribe(frame(0))).rejects.toMatchObject({ kind: "timeout" });
  });

  it("synthesizes sentence by sentence so barge-in drops at most one", async () => {
    const bridge = new TestNativeSpeechBridge();
    const tts = new BridgeTts(bridge);
    const chunks: Uint8Array[] = [];
    for await (const chunk of tts.synthesize("First sentence. Second sentence.")) chunks.push(chunk);
    expect(chunks).toHaveLength(2);
  });

  it("cancels through to the native runtime", () => {
    const bridge = new TestNativeSpeechBridge();
    new BridgeTts(bridge).cancel();
    expect(bridge.cancelled).toBe(1);
  });
});

describe("splitForSpeech", () => {
  it("splits on sentence boundaries without breaking identifiers", () => {
    expect(splitForSpeech("MSCU1234567 is discharged. It is at Chennai.")).toEqual([
      "MSCU1234567 is discharged.", "It is at Chennai.",
    ]);
  });

  it("keeps a decimal or abbreviation intact", () => {
    expect(splitForSpeech("The ETA is 14.30 today.")).toHaveLength(1);
  });
});
