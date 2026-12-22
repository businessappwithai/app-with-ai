import { AbstractAgent, EventType, contentToText } from "@ag-ui/client";
import type { BaseEvent, Message, RunAgentInput } from "@ag-ui/client";
import { Observable, type Subscriber } from "rxjs";
import type { AgentResponse, ToolCallRecord } from "@lap/agent-domain";
import { AppError } from "@lap/agent-domain";
import { uuidv7 } from "@lap/shared-kernel";
import { A2UI_ACTIVITY_TYPE, A2UI_OPERATIONS_KEY, surfaceForResponse } from "./a2ui.js";

export type TurnChannel = "chat" | "voice";

/** One turn on the on-device runtime. The agent never sees a model, only this (Part II §118). */
export type RunTurn = (text: string, channel: TurnChannel) => Promise<AgentResponse>;

export interface LocalRuntimeAgentOptions {
  agentId: string;
  description: string;
  runTurn: RunTurn;
  /**
   * Pause between streamed words. The answer is already composed and policy-approved when it
   * starts streaming — the stream is presentation only (I-4, I-6), mirroring
   * `ChatChannelAdapter.stream`.
   */
  chunkMs?: number;
}

/** What the UI shows for a tool the runtime ran. Serialized as the AG-UI tool result. */
export interface ToolOutcome {
  ok: boolean;
  durationMs: number;
  freshness?: string | undefined;
  degraded?: boolean | undefined;
  error?: string | undefined;
}

/**
 * ADR-0008 — the on-device runtime presented to CopilotKit as an AG-UI agent.
 *
 * CopilotKit's hooks (`useAgent`, `useRenderToolCall`, suggestions) drive the chat screen; this
 * adapter is the only thing they talk to. A run takes the newest user message, hands it to the
 * runtime, and replays what the runtime already decided as AG-UI events: the tools it executed
 * (with their results, so CopilotKit renders them and never re-executes them) followed by the
 * streamed answer. Nothing leaves the device — there is no CopilotRuntime and no HTTP agent, so
 * offline is still a mode, not an error (I-13).
 *
 * The full `AgentResponse` (evidence pack, disclosures, freshness) has no AG-UI message shape,
 * so it is kept beside the transcript, keyed by the answer's message id.
 */
export class LocalRuntimeAgent extends AbstractAgent {
  private readonly runTurn: RunTurn;
  private readonly chunkMs: number;
  private readonly responses = new Map<string, AgentResponse>();

  constructor(options: LocalRuntimeAgentOptions) {
    super({ agentId: options.agentId, description: options.description });
    this.runTurn = options.runTurn;
    this.chunkMs = options.chunkMs ?? 12;
  }

  /** The runtime's response behind an assistant message, if this device produced it this run. */
  responseFor(messageId: string): AgentResponse | undefined {
    return this.responses.get(messageId);
  }

  /**
   * Replaces the transcript, e.g. when a stored conversation is resumed. `from` carries the
   * provenance of messages copied out of another agent's transcript.
   */
  resetTranscript(messages: Message[], from?: LocalRuntimeAgent): void {
    this.responses.clear();
    for (const message of messages) {
      const response = from?.responseFor(message.id);
      if (response !== undefined) this.responses.set(message.id, response);
    }
    this.setMessages(messages);
  }

  override run(input: RunAgentInput): Observable<BaseEvent> {
    return new Observable<BaseEvent>((subscriber) => {
      let cancelled = false;
      // Anything that escapes `drive` must end the run: an Observable that neither completes nor
      // errors leaves CopilotKit's `runAgent` — and the screen — waiting forever (I-9).
      this.drive(input, subscriber, () => cancelled).catch((e: unknown) => {
        if (!cancelled) subscriber.error(AppError.from(e));
      });
      return () => { cancelled = true; };
    });
  }

  private async drive(
    input: RunAgentInput,
    out: Subscriber<BaseEvent>,
    isCancelled: () => boolean,
  ): Promise<void> {
    const { threadId, runId } = input;
    out.next({ type: EventType.RUN_STARTED, threadId, runId } as BaseEvent);

    const text = latestUserText(input.messages);
    const channel: TurnChannel = input.forwardedProps?.["channel"] === "voice" ? "voice" : "chat";

    let response: AgentResponse | undefined;
    let fallback: string | undefined;
    if (text === "") {
      fallback = "I didn't catch a question there.";
    } else {
      try {
        response = await this.runTurn(text, channel);
      } catch (e) {
        const error = AppError.from(e);
        fallback = error.kind === "timeout"
          ? "That took too long on this device. Try again?"
          : "Something went wrong handling that. Nothing was saved.";
      }
    }
    if (isCancelled()) return;

    if (response !== undefined && response.toolCalls.length > 0) {
      const parentMessageId = uuidv7();
      for (const call of response.toolCalls) emitToolCall(out, call, parentMessageId);
    }

    const messageId = uuidv7();
    if (response !== undefined) this.responses.set(messageId, response);
    out.next({ type: EventType.TEXT_MESSAGE_START, messageId, role: "assistant" } as BaseEvent);
    for (const delta of chunks(response?.text ?? fallback ?? "")) {
      if (isCancelled()) return;
      out.next({ type: EventType.TEXT_MESSAGE_CONTENT, messageId, delta } as BaseEvent);
      if (this.chunkMs > 0) await pause(this.chunkMs);
    }
    out.next({ type: EventType.TEXT_MESSAGE_END, messageId } as BaseEvent);

    // ADR-0016: what the answer is built from, drawn as an A2UI surface under it — cards from the
    // same tool data the text was grounded in (I-6), nothing the person could not already read.
    const surface = response === undefined ? undefined : surfaceForResponse(response, messageId);
    if (surface !== undefined && !isCancelled()) {
      out.next({
        type: EventType.ACTIVITY_SNAPSHOT, messageId: `${messageId}-ui`,
        activityType: A2UI_ACTIVITY_TYPE, content: { [A2UI_OPERATIONS_KEY]: surface }, replace: true,
      } as BaseEvent);
    }

    out.next({ type: EventType.RUN_FINISHED, threadId, runId } as BaseEvent);
    out.complete();
  }
}

/** Parses the result a tool card renders. Tolerates anything; a card must never crash the chat. */
export function parseToolOutcome(result: string | undefined): ToolOutcome | undefined {
  if (result === undefined || result === "") return undefined;
  try {
    const value = JSON.parse(result) as Partial<ToolOutcome>;
    return typeof value.ok === "boolean" && typeof value.durationMs === "number"
      ? value as ToolOutcome
      : undefined;
  } catch {
    return undefined;
  }
}

function emitToolCall(out: Subscriber<BaseEvent>, call: ToolCallRecord, parentMessageId: string): void {
  const toolCallId = uuidv7();
  const outcome: ToolOutcome = {
    ok: call.result.ok,
    durationMs: call.durationMs,
    ...(call.result.provenance.freshness === undefined
      ? {} : { freshness: call.result.provenance.freshness }),
    ...(call.result.degraded === undefined ? {} : { degraded: call.result.degraded }),
    ...(call.result.error === undefined ? {} : { error: call.result.error.message }),
  };
  out.next({
    type: EventType.TOOL_CALL_START, toolCallId, toolCallName: call.tool, parentMessageId,
  } as BaseEvent);
  out.next({
    type: EventType.TOOL_CALL_ARGS, toolCallId, delta: JSON.stringify(call.args),
  } as BaseEvent);
  out.next({ type: EventType.TOOL_CALL_END, toolCallId } as BaseEvent);
  out.next({
    type: EventType.TOOL_CALL_RESULT, messageId: uuidv7(), toolCallId,
    content: JSON.stringify(outcome), role: "tool",
  } as BaseEvent);
}

function latestUserText(messages: readonly Message[]): string {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.role !== "user") continue;
    const content = message.content;
    return (typeof content === "string" ? content : contentToText(content)).trim();
  }
  return "";
}

/** Word-sized deltas, whitespace kept with the word before it. AG-UI rejects empty deltas. */
function chunks(text: string): string[] {
  return text.match(/\S+\s*|\s+/g) ?? [];
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
