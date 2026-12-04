/**
 * Mastra-backed CopilotKit runtime.
 *
 * CopilotKit 1.68.1 (AGUI protocol) requires an agent in `agents.default`.
 * We supply a custom `MastraAgent` that extends the AGUI AbstractAgent and
 * uses a Mastra Agent for every LLM call. It never receives `request.actions`
 * (CopilotKit's internal AGUISendStateSnapshot / AGUISendStateDelta tools) —
 * those are injected into the BuiltInAgent path only, which we bypass entirely.
 *
 * /no_think suppresses Qwen3 chain-of-thought mode.
 * api: 'chat' forces /v1/chat/completions (local OpenAI-compatible servers).
 */

const AI_BASE_URL =
  process.env.AI_BASE_URL || process.env.LOCAL_AI_BASE_URL || 'http://localhost:8000/v1'
const AI_API_KEY = process.env.AI_API_KEY || 'local'
const AI_MODEL =
  process.env.AI_MODEL ||
  process.env.LOCAL_AI_MODEL ||
  'mlx-community/Qwen3.8-27B-4bit'

const ASSISTANT_INSTRUCTIONS =
  '/no_think\n' +
  'You are a helpful assistant for this application. ' +
  'Answer questions from your own knowledge about the application and its domain. ' +
  'Answer concisely — 2 to 4 sentences unless more detail is requested. ' +
  'If you genuinely cannot answer, say so honestly in one sentence.'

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
      const { Agent } = await import('@mastra/core/agent')
      return new Agent({
        id: 'app-assistant',
        name: 'Application Assistant',
        instructions: ASSISTANT_INSTRUCTIONS,
        model: {
          id: `openai/${AI_MODEL}` as `${string}/${string}`,
          url: AI_BASE_URL,
          apiKey: AI_API_KEY,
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

  async getCapabilities() {
    return {
      tools: { supported: false, clientProvided: false },
      transport: { streaming: true },
      humanInTheLoop: { interrupts: false },
    }
  }

  run(input: {
    messages?: Array<{ role?: string; content?: string; type?: string; text?: string }>
    threadId?: string
    runId?: string
    tools?: unknown[]
    context?: unknown[]
    state?: unknown
  }) {
    // Lazy-import rxjs Observable — it's always available via @copilotkit/runtime
    const observable = new (require('rxjs').Observable)((subscriber: {
      next(event: Record<string, unknown>): void
      complete(): void
    }) => {
      const threadId = input.threadId ?? crypto.randomUUID()
      const runId = input.runId ?? crypto.randomUUID()

      subscriber.next({ type: EV.RUN_STARTED, threadId, runId })

      ;(async () => {
        const messageId = crypto.randomUUID()

        // Convert AGUI messages to plain {role, content} pairs Mastra accepts.
        // AGUI protocol wraps messages as compacted events; they always carry
        // `role` and `content` (or `text`) once compacted.
        const coreMessages = (input.messages ?? [])
          .filter((m) => {
            if (!m.role) return false
            const text = m.content ?? m.text ?? ''
            return text.trim().length > 0
          })
          .map((m) => ({
            role: m.role as 'user' | 'assistant' | 'system',
            content: (m.content ?? m.text ?? '').trim(),
          }))

        if (coreMessages.length === 0) {
          subscriber.next({ type: EV.RUN_FINISHED, threadId, runId })
          subscriber.complete()
          return
        }

        subscriber.next({ type: EV.TEXT_MESSAGE_START, messageId, role: 'assistant' })

        try {
          const agent = await getMastraAgent()
          const result = await agent.stream(coreMessages)
          for await (const chunk of result.textStream) {
            if (chunk) {
              subscriber.next({ type: EV.TEXT_MESSAGE_CONTENT, messageId, delta: chunk })
            }
          }
        } catch (err) {
          console.error('[mastra-agent] stream error:', err)
          subscriber.next({
            type: EV.RUN_ERROR,
            threadId,
            runId,
            message: err instanceof Error ? err.message : String(err),
            code: 'STREAM_ERROR',
          })
        } finally {
          subscriber.next({ type: EV.TEXT_MESSAGE_END, messageId })
          subscriber.next({ type: EV.RUN_FINISHED, threadId, runId })
          subscriber.complete()
        }
      })()
    })

    return observable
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
