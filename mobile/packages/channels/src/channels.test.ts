import { describe, expect, it } from "vitest";
import type { AudioSink } from "./VoiceChannelAdapter.js";
import {
  TestAsr, TestContextManager, TestLLM, TestMemoryManager, TestPolicyEngine, TestStateMachine,
  TestToolRegistry, TestTts, TestVad, TestConversationRepository,
} from "@lap/agent-domain/testing";
import { nullLogger, SeededIdGen, FixedClock } from "@lap/shared-kernel";
import { DefaultAgentRuntime } from "@lap/agent-runtime";
import { ChatChannelAdapter } from "./ChatChannelAdapter.js";
import { BargeInController, VoiceChannelAdapter } from "./VoiceChannelAdapter.js";

function runtime() {
  return new DefaultAgentRuntime(
    new TestStateMachine(),
    new TestContextManager(),
    new TestLLM({}, "The container is discharged."),
    new TestPolicyEngine({ allowed: true }),
    new TestToolRegistry(),
    new TestMemoryManager(),
    {
      conversation: new TestConversationRepository(),
      logger: nullLogger,
      ids: new SeededIdGen(),
      clock: new FixedClock(new Date("2026-08-12T08:00:00Z")),
    },
  );
}

class RecordingSink implements AudioSink {
  readonly chunks: Uint8Array[] = [];
  flushed = 0;
  async play(chunk: Uint8Array): Promise<void> { this.chunks.push(chunk); }
  async flush(): Promise<void> { this.flushed += 1; }
}

describe("chat channel (Part II §54)", () => {
  it("starts a session and returns the runtime's answer", async () => {
    const chat = new ChatChannelAdapter(runtime());
    const session = await chat.start({ tenantId: "t", agentId: "a" });
    const response = await chat.send(session, "hello");
    expect(response.text).toBeDefined();
    expect(session.channel).toBe("chat");
  });

  it("streams the composed answer only after it exists (I-4)", async () => {
    const chat = new ChatChannelAdapter(runtime());
    const session = await chat.start({ tenantId: "t", agentId: "a" });

    const deltas: string[] = [];
    let final;
    for await (const chunk of chat.stream(session, "hello", 0)) {
      if (chunk.done) final = chunk.response;
      else deltas.push(chunk.delta);
    }
    expect(final).toBeDefined();
    expect(deltas.join("")).toBe(final?.text);
  });
});

describe("voice channel (Part II §52, §56)", () => {
  it("sends only final utterances to the runtime and speaks the answer", async () => {
    const voice = new VoiceChannelAdapter(
      runtime(), new TestAsr(["where is MSCU1234567"]), new TestTts(), new TestVad(), nullLogger,
    );
    const session = await voice.start({ tenantId: "t", agentId: "a" });
    const partials: string[] = [];
    const responses = await voice.handle(session, new RecordingSink(), (t) => partials.push(t));

    expect(responses).toHaveLength(1);           // one final utterance, one turn
    expect(partials.length).toBeGreaterThan(0);  // partials surfaced for the UI only
  });

  it("uses the same conversation as chat when asked to continue one (§120)", async () => {
    const shared = runtime();
    const chat = new ChatChannelAdapter(shared);
    const chatSession = await chat.start({ tenantId: "t", agentId: "a" });

    const voice = new VoiceChannelAdapter(shared, new TestAsr(), new TestTts(), new TestVad());
    const voiceSession = await voice.start({
      tenantId: "t", agentId: "a", conversationId: chatSession.conversationId,
    });
    expect(voiceSession.conversationId).toBe(chatSession.conversationId);
    expect(voiceSession.channel).toBe("voice");
  });

  it("reports a runtime without streaming recognition instead of hanging (I-9)", async () => {
    const asr = { transcribe: async () => "" };
    const voice = new VoiceChannelAdapter(runtime(), asr, new TestTts(), new TestVad());
    const session = await voice.start({ tenantId: "t", agentId: "a" });
    await expect(voice.handle(session, new RecordingSink()))
      .rejects.toMatchObject({ kind: "unavailable" });
  });
});

describe("barge-in (Part II §57)", () => {
  it("stops playback the moment the caller speaks", async () => {
    const tts = new TestTts();
    const sink = new RecordingSink();
    const controller = new BargeInController(new TestVad(true), tts, sink, nullLogger);

    const speaking = controller.speak("This is a long answer.");
    const interrupted = controller.observeFrame(new Int16Array([9000, 9000]));
    const completed = await speaking;

    expect(interrupted).toBe(true);
    expect(controller.wasInterrupted).toBe(true);
    expect(completed).toBe(false);
    expect(tts.cancelled).toBe(1);
    expect(sink.flushed).toBe(1);
  });

  it("does not interrupt when the caller is silent", async () => {
    const controller = new BargeInController(new TestVad(false), new TestTts(), new RecordingSink());
    const speaking = controller.speak("Short answer.");
    expect(controller.observeFrame(new Int16Array([0, 0]))).toBe(false);
    expect(await speaking).toBe(true);
  });

  it("ignores frames when nothing is being spoken", () => {
    const controller = new BargeInController(new TestVad(true), new TestTts(), new RecordingSink());
    expect(controller.observeFrame(new Int16Array([9000]))).toBe(false);
    expect(controller.isSpeaking).toBe(false);
  });
});
