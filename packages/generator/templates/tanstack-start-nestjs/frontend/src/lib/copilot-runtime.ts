/**
 * Mastra-backed CopilotKit runtime.
 *
 * CopilotKit 1.68.1 (AGUI protocol) requires an agent in `agents.default`.
 * We supply a custom `MastraAgent` that extends the AGUI AbstractAgent and
 * uses a Mastra Agent for every LLM call. It never receives `request.actions`
 * (CopilotKit's internal AGUISendStateSnapshot / AGUISendStateDelta tools) —
 * those are injected into the BuiltInAgent path only, which we bypass entirely.
 *
 * api: 'chat' forces /v1/chat/completions (local OpenAI-compatible servers).
 * enable_thinking: false suppresses chain-of-thought on reasoning models (OpenRouter).
 */

// AI config is read from sys_system (system config) on first use, with env-var
// fallbacks. The database has the final say when a row is active and non-empty.
interface AiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

let _aiConfig: AiConfig | null = null;

async function getAiConfig(): Promise<AiConfig> {
  if (_aiConfig) return _aiConfig;
  const fallback: AiConfig = {
    baseUrl: process.env.AI_BASE_URL || process.env.LOCAL_AI_BASE_URL || 'http://localhost:8000/v1',
    apiKey: process.env.AI_API_KEY || 'local',
    model: process.env.AI_MODEL || process.env.LOCAL_AI_MODEL || 'mlx-community/Qwen3.8-27B-4bit',
  };
  try {
    const dbUrl = process.env.DATABASE_URL;
    if (!dbUrl) return (_aiConfig = fallback);
    const { Pool } = await import('pg');
    const pool = new Pool({ connectionString: dbUrl, max: 1 });
    try {
      const { rows } = await pool.query<{ config_key: string; config_value: string }>(
        `SELECT config_key, config_value FROM sys_system
         WHERE is_active = true AND config_value != ''
           AND config_key = ANY($1)`,
        [['AI_BASE_URL', 'AI_API_KEY', 'AI_MODEL']],
      );
      await pool.end();
      const cfg = new Map(rows.map((r) => [r.config_key, r.config_value]));
      _aiConfig = {
        baseUrl: cfg.get('AI_BASE_URL') ?? fallback.baseUrl,
        apiKey: cfg.get('AI_API_KEY') ?? fallback.apiKey,
        model: cfg.get('AI_MODEL') ?? fallback.model,
      };
      return _aiConfig;
    } catch {
      await pool.end().catch(() => {});
      return (_aiConfig = fallback);
    }
  } catch {
    return (_aiConfig = fallback);
  }
}

const ASSISTANT_INSTRUCTIONS =
  'You are a helpful assistant for this application. ' +
  'Answer questions from your own knowledge about the application and its domain. ' +
  'Answer concisely — 2 to 4 sentences unless more detail is requested. ' +
  'If you genuinely cannot answer, say so honestly in one sentence. ' +
  'Do NOT include thinking steps, reasoning chains, or internal deliberation in your response. Output only the final answer.'

export const COPILOT_ENDPOINT = '/api/copilotkit'

export function isCopilotPath(splat: string): boolean {
  return splat === 'copilotkit' || splat.startsWith('copilotkit/')
}

// ---------------------------------------------------------------------------
// Mastra agent (lazy singleton)
// ---------------------------------------------------------------------------

let _agentReady: Promise<import('@mastra/core/agent').Agent> | null = null

function getMastraAgent(): Promise<import('@mastra/core/agent').Agent> {
  if (!_agentReady) {
    _agentReady = (async () => {
      const config = await getAiConfig()
      const { Agent } = await import('@mastra/core/agent')
      return new Agent({
        id: 'app-assistant',
        name: 'Application Assistant',
        instructions: ASSISTANT_INSTRUCTIONS,
        model: {
          id: `openai/${config.model}` as `${string}/${string}`,
          url: config.baseUrl,
          apiKey: config.apiKey,
          api: 'chat' as const,
        },
      })
    })().catch((err) => {
      _agentReady = null
      throw err
    })
  }
  return _agentReady
}

// ---------------------------------------------------------------------------
// Custom AGUI-compatible agent backed by Mastra.
//
// CopilotKit 1.68.1 stores agents in `agentsList` and calls `agent.run(input)`
// returning an Observable of AGUI events. We duck-type AbstractAgent so we
// never need to import @ag-ui/client directly (avoid bundler complications).
// CopilotKit only checks that `agent.run()` returns an Observable-like object
// with a `subscribe()` method — no instanceof check.
// ---------------------------------------------------------------------------

// AGUI EventType constants (string literals matching @ag-ui/core EventType enum)
const EV = {
  RUN_STARTED: 'RUN_STARTED',
  RUN_FINISHED: 'RUN_FINISHED',
  RUN_ERROR: 'RUN_ERROR',
  TEXT_MESSAGE_START: 'TEXT_MESSAGE_START',
  TEXT_MESSAGE_CONTENT: 'TEXT_MESSAGE_CONTENT',
  TEXT_MESSAGE_END: 'TEXT_MESSAGE_END',
} as const

class MastraAgent {
  // CopilotKit 1.68.1 calls clone() on each request to create a per-request instance.
  clone(): MastraAgent {
    return new MastraAgent()
  }

  // CopilotKit calls setMessages() and setState() before run() to hydrate thread state.
  // We pass messages directly in run(input.messages), so both are no-ops.
  setMessages(_messages: unknown): void {}
  setState(_state: unknown): void {}

  async getCapabilities() {
    return {
      tools: { supported: false, clientProvided: false },
      transport: { streaming: true },
      humanInTheLoop: { interrupts: false },
    }
  }

  // CopilotKit 1.68.1 server runtime calls runAgent(input, { onEvent }) (not run()).
  // run() was the AGUI Observable client protocol; runAgent is the server-side interface.
  async runAgent(
    input: {
      messages?: Array<{ role?: string; content?: string; type?: string; text?: string }>
      threadId?: string
      runId?: string
      tools?: unknown[]
      context?: unknown[]
      state?: unknown
    },
    options: { onEvent(args: { event: Record<string, unknown> }): void },
  ): Promise<void> {
    const { onEvent } = options
    const threadId = input.threadId ?? crypto.randomUUID()
    const runId = input.runId ?? crypto.randomUUID()

    onEvent({ event: { type: EV.RUN_STARTED, threadId, runId } })

    const messageId = crypto.randomUUID()

    // Convert messages to plain {role, content} pairs Mastra accepts.
    const rawMessages = (input.messages ?? [])
      .filter((m) => {
        if (!m.role) return false
        const text = m.content ?? m.text ?? ''
        return text.trim().length > 0
      })
      .map((m) => ({
        role: m.role as 'user' | 'assistant' | 'system',
        content: (m.content ?? m.text ?? '').trim(),
      }))
    const coreMessages = rawMessages

    if (coreMessages.length === 0) {
      onEvent({ event: { type: EV.RUN_FINISHED, threadId, runId } })
      return
    }

    onEvent({ event: { type: EV.TEXT_MESSAGE_START, messageId, role: 'assistant' } })

    let hadError = false
    let hasContent = false
    let reasoningBuf = ''
    try {
      const config = await getAiConfig()
      const llmResponse = await fetch(`${config.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({
          model: config.model,
          messages: [
            { role: 'system', content: ASSISTANT_INSTRUCTIONS },
            ...coreMessages,
          ],
          stream: true,
          max_tokens: 1024,
          enable_thinking: false,
        }),
        signal: AbortSignal.timeout(300_000),
      })
      if (!llmResponse.ok) {
        throw new Error(`LLM API error ${llmResponse.status}: ${await llmResponse.text()}`)
      }
      const reader = llmResponse.body!.getReader()
      const decoder = new TextDecoder()
      let buf = ''
      outer: while (true) {
        const { done, value } = await reader.read()
        if (done) break
        buf += decoder.decode(value, { stream: true })
        const lines = buf.split('\n')
        buf = lines.pop() ?? ''
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue
          const raw = line.slice(6).trim()
          if (raw === '[DONE]') break outer
          try {
            const chunk = JSON.parse(raw)
            const delta = chunk.choices?.[0]?.delta ?? {}
            if (delta.content) {
              hasContent = true
              onEvent({ event: { type: EV.TEXT_MESSAGE_CONTENT, messageId, delta: delta.content } })
            }
            if (delta.reasoning) {
              reasoningBuf += delta.reasoning
            }
          } catch { /* skip malformed SSE lines */ }
        }
      }
      if (!hasContent && reasoningBuf) {
        onEvent({ event: { type: EV.TEXT_MESSAGE_CONTENT, messageId, delta: reasoningBuf } })
      }
    } catch (err) {
      const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
      if (isTimeout) {
        console.warn('[mastra-agent] LLM 5-minute timeout; surfacing accumulated reasoning')
        const reply = reasoningBuf || 'The model is taking longer than expected. Please try a shorter or simpler question.'
        onEvent({ event: { type: EV.TEXT_MESSAGE_CONTENT, messageId, delta: reply } })
      } else {
        hadError = true
        console.error('[mastra-agent] stream error:', err)
        onEvent({
          event: {
            type: EV.RUN_ERROR,
            threadId,
            runId,
            message: err instanceof Error ? err.message : String(err),
            code: 'STREAM_ERROR',
          },
        })
      }
    } finally {
      // After RUN_ERROR, the AGUI state machine is terminal — no further events allowed.
      if (!hadError) {
        onEvent({ event: { type: EV.TEXT_MESSAGE_END, messageId } })
        onEvent({ event: { type: EV.RUN_FINISHED, threadId, runId } })
      }
    }
  }
}

// ---------------------------------------------------------------------------
// CopilotKit runtime (lazy singleton)
// ---------------------------------------------------------------------------

let runtimeSetup: Promise<{ makeEndpoint: (request: Request) => Promise<Response> }> | null = null

async function getRuntime() {
  if (!runtimeSetup) {
    runtimeSetup = (async () => {
      const { CopilotRuntime, copilotRuntimeNodeHttpEndpoint } = await import('@copilotkit/runtime')

      // Pass our custom agent as the default agent.
      // CopilotKit 1.68.1 auto-creates a BuiltInAgent from serviceAdapter when
      // agents is empty — that's the path that injects AGUISend* tools. By
      // supplying our own agent, we bypass that path entirely.
      const agent = new MastraAgent()
      const runtime = new CopilotRuntime({ agents: { default: agent as never } })

      const makeEndpoint = (request: Request) => {
        // serviceAdapter is required by the type but unused when agents is set.
        // Pass a minimal no-op object with a name CopilotKit recognises.
        const noopAdapter = { name: 'EmptyAdapter' } as never
        const handler = copilotRuntimeNodeHttpEndpoint({
          runtime,
          serviceAdapter: noopAdapter,
          endpoint: COPILOT_ENDPOINT,
        })
        return handler(request) as Promise<Response>
      }

      return { makeEndpoint }
    })().catch((err) => {
      runtimeSetup = null
      throw err
    })
  }
  return runtimeSetup
}

function describe(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'object' && error !== null && 'message' in error)
    return String((error as { message: unknown }).message)
  return String(error)
}

function failed(error: unknown, method: string): Response {
  console.error(`[mastra-agent] ${method} ${COPILOT_ENDPOINT} failed:`, error)
  return new Response(JSON.stringify({ error: describe(error) }), {
    status: 500,
    headers: { 'content-type': 'application/json' },
  })
}

export async function handleCopilotRequest(request: Request): Promise<Response> {
  try {
    const { makeEndpoint } = await getRuntime()
    return await makeEndpoint(request)
  } catch (error) {
    return failed(error, request.method)
  }
}
