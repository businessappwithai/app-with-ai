import type {
  AgentResponse, AgentRuntime, AgentSession, SessionInput, TenantId, Uuid,
} from "@lap/agent-domain";

export interface ChatStartOptions {
  tenantId: TenantId;
  agentId: Uuid;
  subjectId?: string | undefined;
  subjectType?: string | undefined;
  /** Resume an existing conversation, including one started by voice (Part II §120). */
  conversationId?: Uuid | undefined;
}

/**
 * Part II §54 — the chat channel is a thin translation of I/O. All reasoning lives in the
 * runtime, so voice and chat share one brain (I-4, Playbook P-6).
 */
export class ChatChannelAdapter {
  constructor(private readonly runtime: AgentRuntime) {}

  async start(options: ChatStartOptions): Promise<AgentSession> {
    const input: SessionInput = {
      tenantId: options.tenantId,
      agentId: options.agentId,
      channel: "chat",
      ...(options.subjectId === undefined ? {} : { subjectId: options.subjectId }),
      ...(options.subjectType === undefined ? {} : { subjectType: options.subjectType }),
      ...(options.conversationId === undefined ? {} : { conversationId: options.conversationId }),
    };
    return this.runtime.startSession(input);
  }

  async send(session: AgentSession, text: string): Promise<AgentResponse> {
    return this.runtime.process(session, { text, channel: "chat" });
  }

  /**
   * Streams the composed answer word-by-word for the UI (Part II §119). The answer is composed
   * first and streamed second — the UI never renders text the policy engine has not approved
   * (I-4, I-6).
   */
  async *stream(
    session: AgentSession,
    text: string,
    chunkMs = 12,
  ): AsyncIterable<{ delta: string; done: boolean; response?: AgentResponse }> {
    const response = await this.send(session, text);
    const words = response.text.split(/(\s+)/).filter((w) => w !== "");
    for (const word of words) {
      yield { delta: word, done: false };
      if (chunkMs > 0) await new Promise((resolve) => setTimeout(resolve, chunkMs));
    }
    yield { delta: "", done: true, response };
  }

  async end(session: AgentSession): Promise<void> {
    await this.runtime.endSession(session);
  }
}
