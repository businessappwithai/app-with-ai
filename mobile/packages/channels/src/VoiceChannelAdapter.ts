import {
  AppError,
  type AgentResponse, type AgentRuntime, type AgentSession, type Asr, type SessionInput,
  type TenantId, type Tts, type Uuid, type Vad,
} from "@lap/agent-domain";
import { type Logger, nullLogger } from "@lap/shared-kernel";

export interface VoiceStartOptions {
  tenantId: TenantId;
  agentId: Uuid;
  subjectId?: string | undefined;
  subjectType?: string | undefined;
  /** Continue a conversation the user began in chat (Part II §120). */
  conversationId?: Uuid | undefined;
}

export interface AudioSink {
  play(chunk: Uint8Array): Promise<void>;
  flush(): Promise<void>;
}

/**
 * Part II §57 — barge-in.
 *
 * While TTS is speaking, every inbound frame is still fed to the VAD. The moment the caller
 * starts talking, playback is cancelled and the output buffer is flushed, because on a phone
 * call talking over the caller is worse than any latency win.
 */
export class BargeInController {
  private speaking = false;
  private interrupted = false;

  constructor(
    private readonly vad: Vad,
    private readonly tts: Tts,
    private readonly sink: AudioSink,
    private readonly log: Logger = nullLogger,
  ) {}

  get isSpeaking(): boolean { return this.speaking; }
  get wasInterrupted(): boolean { return this.interrupted; }

  /** Feed one inbound audio frame. Returns true when the caller has barged in. */
  observeFrame(frame: Int16Array): boolean {
    const speech = this.vad.isSpeech(frame);
    if (speech && this.speaking) {
      this.log.debug("barge-in detected; stopping playback");
      this.stop();
      return true;
    }
    return false;
  }

  async speak(text: string): Promise<boolean> {
    this.speaking = true;
    this.interrupted = false;
    let completed = false;
    try {
      for await (const chunk of this.tts.synthesize(text)) {
        if (!this.speaking) break;         // interrupted between chunks
        await this.sink.play(chunk);
      }
      completed = this.speaking;
    } finally {
      // Cleanup only — returning from `finally` would swallow a synthesis error.
      this.speaking = false;
      await this.sink.flush();
    }
    return completed && !this.interrupted;
  }

  stop(): void {
    if (!this.speaking) return;
    this.speaking = false;
    this.interrupted = true;
    this.tts.cancel?.();
  }
}

/**
 * Part II §55–56 — the voice channel. It owns audio and turn-taking; it owns no business logic
 * (Playbook P-6), and it calls exactly the same `AgentRuntime.process` as chat.
 */
export class VoiceChannelAdapter {
  constructor(
    private readonly runtime: AgentRuntime,
    private readonly asr: Asr,
    private readonly tts: Tts,
    private readonly vad: Vad,
    private readonly log: Logger = nullLogger,
  ) {}

  async start(options: VoiceStartOptions): Promise<AgentSession> {
    const input: SessionInput = {
      tenantId: options.tenantId,
      agentId: options.agentId,
      channel: "voice",
      ...(options.subjectId === undefined ? {} : { subjectId: options.subjectId }),
      ...(options.subjectType === undefined ? {} : { subjectType: options.subjectType }),
      ...(options.conversationId === undefined ? {} : { conversationId: options.conversationId }),
    };
    return this.runtime.startSession(input);
  }

  /**
   * Drives a full call: listen → (partials update UI only) → final utterance → runtime → speak,
   * with barge-in armed throughout.
   */
  async handle(
    session: AgentSession,
    sink: AudioSink,
    onPartial?: (text: string) => void,
  ): Promise<AgentResponse[]> {
    if (this.asr.listen === undefined) {
      throw AppError.of("unavailable", "ASR runtime does not support streaming recognition", {
        invariant: "I-9",
      });
    }
    const bargeIn = new BargeInController(this.vad, this.tts, sink, this.log);
    const responses: AgentResponse[] = [];

    for await (const utterance of this.asr.listen()) {
      if (!utterance.final) {
        // Partials never reach the runtime as a turn (Part II §56) — but they do interrupt.
        onPartial?.(utterance.text);
        bargeIn.stop();
        continue;
      }
      if (utterance.text.trim() === "") continue;

      const response = await this.runtime.process(session, {
        text: utterance.text,
        channel: "voice",
      });
      responses.push(response);

      const spoken = [response.text, ...response.disclosures].filter((s) => s !== "").join(" ");
      await bargeIn.speak(spoken);
    }
    return responses;
  }

  /** Single-shot: transcribe one buffer, answer, and return the audio to play. */
  async handleUtterance(session: AgentSession, pcm: Int16Array): Promise<{
    transcript: string; response: AgentResponse; audio: Uint8Array[];
  }> {
    const transcript = await this.asr.transcribe(pcm);
    const response = await this.runtime.process(session, { text: transcript, channel: "voice" });
    const audio: Uint8Array[] = [];
    for await (const chunk of this.tts.synthesize(response.text)) audio.push(chunk);
    return { transcript, response, audio };
  }

  async end(session: AgentSession): Promise<void> {
    this.tts.cancel?.();
    await this.runtime.endSession(session);
  }
}
