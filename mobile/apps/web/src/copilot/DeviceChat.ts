import type { Message } from "@ag-ui/client";
import type { AgentDefinition, AgentResponse, AgentSession } from "@lap/agent-domain";
import { AppError } from "@lap/agent-domain";
import { uuidv7, withTimeout } from "@lap/shared-kernel";
import type { DeviceContext } from "../platform/bootstrap.js";
import { LocalRuntimeAgent, type TurnChannel } from "./LocalRuntimeAgent.js";

/**
 * I-9: the device store is in-process PGlite, so these are generous bounds on a query that has
 * wedged rather than expected latencies. A turn may wait on the model and the Agent API in turn,
 * so its bound is derived from theirs.
 */
export const DEVICE_STORE_TIMEOUT_MS = 10_000;

export interface SessionOptions {
  /** Resume a stored conversation instead of starting a new one. */
  conversationId?: string;
  /** Keep this transcript on screen instead of loading one. */
  carry?: { messages: Message[]; from: LocalRuntimeAgent };
}

/**
 * Part II §118 — the ChatViewModel/ChatUseCase seam between CopilotKit and the device runtime.
 *
 * One `LocalRuntimeAgent` per installed agent package, registered with CopilotKit under the
 * package code. This class owns which runtime session each of them is talking to; the agents
 * only ever see a `runTurn` callback, so a turn never starts against a session that is being
 * swapped out, and a swap waits for the run in flight (see `trackRun`), so a reply never streams
 * into a conversation it was not asked in. This is the one queue for both.
 */
export class DeviceChat {
  readonly agents: Record<string, LocalRuntimeAgent> = {};
  private readonly sessions = new Map<string, AgentSession>();
  /**
   * Opening a session (new conversation, resumed conversation, agent switch) is asynchronous and
   * resets the transcript. A turn started while one is in flight would be appended to a
   * transcript that is about to be replaced, and its reply would vanish — so turns wait on this.
   */
  private sessionReady: Promise<void> = Promise.resolve();
  /** The CopilotKit run streaming now, if any. Its answer is still arriving after `runTurn`. */
  private inflight: Promise<unknown> = Promise.resolve();

  constructor(private readonly device: DeviceContext) {
    for (const definition of device.agents) {
      this.agents[definition.code] = new LocalRuntimeAgent({
        agentId: definition.code,
        description: definition.description,
        runTurn: (text, channel) => this.runTurn(definition.code, text, channel),
      });
    }
  }

  get definitions(): readonly AgentDefinition[] {
    return this.device.agents;
  }

  definition(code: string): AgentDefinition {
    return this.device.platform.agent(code).definition;
  }

  agent(code: string): LocalRuntimeAgent {
    const agent = this.agents[code];
    if (agent === undefined) throw AppError.of("not_found", `unknown agent: ${code}`);
    return agent;
  }

  /** The persisted agent id behind a package code (seeded at bootstrap). */
  agentId(code: string): string {
    return this.device.agentIds[code] ?? "";
  }

  conversationId(code: string): string | undefined {
    return this.sessions.get(code)?.conversationId;
  }

  /** Part II §82: an off-topic question is routed rather than answered badly. */
  route(text: string, currentCode: string): string {
    const route = this.device.router.route(text, currentCode);
    return route.code !== currentCode && route.confidence >= 0.8 ? route.code : currentCode;
  }

  /**
   * Starts a session for `code` and loads its transcript into that agent: the greeting for a new
   * conversation, the stored turns for a resumed one. `carry` keeps an existing transcript
   * instead (an agent switch that keeps the thread on screen — Part II §121).
   */
  openSession(code: string, options: SessionOptions = {}): Promise<void> {
    const opening = this.sessionReady.catch(() => undefined)
      .then(() => this.inflight.catch(() => undefined))
      .then(() => this.start(code, options));
    this.sessionReady = opening;
    return opening;
  }

  /** Resolves once every session change requested so far has landed (or failed). */
  ready(): Promise<void> {
    return this.sessionReady;
  }

  /** Registers the run the screen just started; session changes queue behind it. */
  trackRun(run: Promise<unknown>): void {
    this.inflight = run;
  }

  private async start(
    code: string,
    { conversationId, carry }: SessionOptions,
  ): Promise<void> {
    const handle = this.device.platform.agent(code);

    // A call the shell screened becomes the subject of the session that follows it, so the
    // caller's memory scope is already in place (Part II §137, §14). Without a call — every
    // browser, and most launches — the device's own user is the subject.
    const caller = window.LapNative?.pendingCaller?.() ?? "";

    const session = await withTimeout(() => handle.chat.start({
      tenantId: this.device.tenantId,
      agentId: this.agentId(code),
      subjectType: "caller",
      subjectId: caller !== "" ? caller : "device-user",
      ...(conversationId === undefined ? {} : { conversationId }),
    }), DEVICE_STORE_TIMEOUT_MS, "chat.start");
    this.sessions.set(code, session);

    const agent = this.agent(code);
    agent.threadId = session.conversationId;
    if (carry !== undefined) {
      agent.resetTranscript(carry.messages, carry.from);
    } else if (conversationId === undefined) {
      agent.resetTranscript([
        { id: `greeting-${uuidv7()}`, role: "assistant", content: handle.definition.greeting },
      ]);
    } else {
      const stored = await withTimeout(
        () => this.device.platform.repositories.conversation.recentTurns(conversationId, 40),
        DEVICE_STORE_TIMEOUT_MS, "conversation.recentTurns",
      );
      const messages: Message[] = [];
      for (const turn of stored) {
        if (turn.speaker === "user") messages.push({ id: uuidv7(), role: "user", content: turn.content });
        if (turn.speaker === "agent") {
          messages.push({ id: uuidv7(), role: "assistant", content: turn.content });
        }
      }
      agent.resetTranscript(messages);
    }
  }

  private async runTurn(code: string, text: string, channel: TurnChannel): Promise<AgentResponse> {
    await this.sessionReady;
    const session = this.sessions.get(code);
    if (session === undefined) {
      throw AppError.of("conflict", `no open session for agent ${code}`);
    }
    const { llmTimeoutMs, agentApiTimeoutMs } = this.device.config;
    return withTimeout(
      () => this.device.platform.agent(code).runtime.process(session, { text, channel }),
      llmTimeoutMs + agentApiTimeoutMs + DEVICE_STORE_TIMEOUT_MS, "runtime.process",
    );
  }
}
