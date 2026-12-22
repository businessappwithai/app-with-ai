# ADR-0008: The chat surface is built on CopilotKit's headless hooks over a local AG-UI agent
Date: 2026-10-25
Status: accepted

## Context
The product owner asked for the device interface to follow CopilotKit's React Native
integration (`docs.copilotkit.ai/react-native`). `@copilotkit/react-native` (1.80.0) is
headless: a provider, re-exported platform-agnostic hooks from `@copilotkit/react-core`
(`useAgent`, `useRenderToolCall`, `useSuggestions`, …), and reference chat components
(`CopilotChat`, `CopilotModal`, `AssistantMessage`, `UserMessage`, `TypingIndicator`) built on
React Native primitives. It expects a CopilotRuntime (`runtimeUrl`) behind it.

Taking it literally conflicts with the architecture:

- **Part II §24/§27, ADR-0005, I-13.** The device runs PGlite (WASM) in a WebView. React
  Native's Hermes engine cannot host PGlite, so a React Native shell would remove the device
  database and with it local-first operation. Replacing the Kotlin WebView shell is also not
  verifiable here (no APK is ever assembled — see CLAUDE.md "Known state").
- **Part II §118, I-4.** "The UI never calls the LLM directly." A CopilotRuntime is a server-side
  LLM gateway. Routing turns through one would bypass `DefaultAgentRuntime`, the policy engine and
  the grounding check.
- **The previous `apps/web/src/ui/dom.ts`** declared "No framework: the bundle ships to a 2 GB
  device (Part II §96)." React plus CopilotKit is a framework.

## Decision
Keep the WebView, PGlite and the runtime. Rebuild the UI in React on CopilotKit's **headless**
entry points (`@copilotkit/react-core/v2/headless` and `/v2/context`), the same hooks
`@copilotkit/react-native` re-exports, and present the on-device runtime to CopilotKit as an
AG-UI agent:

- `apps/web/src/copilot/LocalRuntimeAgent.ts` extends `@ag-ui/client`'s `AbstractAgent`. A run
  takes the newest user message, calls the device runtime (`runtime.process`) and replays what it
  decided as AG-UI events: each executed tool as `TOOL_CALL_START/ARGS/END` **with** a
  `TOOL_CALL_RESULT` (so CopilotKit renders it and never re-executes it), then the composed answer
  as streamed `TEXT_MESSAGE_CONTENT` deltas. The `AgentResponse` (evidence, disclosures) is kept
  beside the transcript, keyed by message id. Errors become an honest assistant message, as
  before.
- `apps/web/src/copilot/CopilotKitProvider.tsx` mirrors `@copilotkit/react-native`'s provider
  (a `CopilotKitCoreReact` published through react-core's context) but registers local agents via
  `agents__unsafe_dev_only` instead of a `runtimeUrl`. No CopilotRuntime, no `HttpAgent`, no
  network call to reach the agent. The core's "dev only" label refers to agents that would hold
  provider credentials in the browser; these agents hold none (I-12) and call no LLM API.
- `apps/web/src/copilot/DeviceChat.ts` is the §118 ChatViewModel/UseCase seam: one
  `LocalRuntimeAgent` per installed agent package, owning which runtime session each talks to.
- `apps/web/src/ui/*.tsx` follow the React Native reference components' structure and visual
  language (header bar, 80%-width bubbles with a 4px tail corner, `#0066CC` primary, pill input
  with a round send button, suggestion pills, `CopilotModal`-style bottom sheet), rendered with
  React DOM. Tool calls render through `useRenderToolCall` with a `"*"` renderer.
- Agent packages gain an optional `agent.suggestions` list (display-only starter prompts),
  versions bumped per I-11.

## Invariants affected
- **I-4** preserved: CopilotKit never sees a model. Tools run inside the runtime under policy;
  the adapter only reports them, with results attached so the client cannot execute them.
- **I-6** preserved: the streamed text is the already-approved answer (as
  `ChatChannelAdapter.stream` does). Freshness chips, disclosures and the evidence sheet remain.
- **I-13** preserved: nothing in the chat path needs the network.
- **I-1** unaffected: React/CopilotKit/AG-UI are imported only by `apps/web`.

## Alternatives considered
- **Expo / React Native app on `@copilotkit/react-native`.** Rejected for now: no PGlite in
  Hermes (loses I-2/I-13 as built), replaces the Kotlin shell and bridges, and cannot be built or
  run in this environment. Revisit with a native SQLite/pgvector adapter behind `LocalDatabase`.
- **CopilotKit's prebuilt web components (`@copilotkit/react-core/v2` `CopilotChat`).** Rejected:
  pulls in Radix, Lit, Streamdown, KaTeX and the inspector, and looks like a desktop sidebar,
  not the React Native chat the request pointed to.
- **Restyle the DOM UI without CopilotKit.** Rejected: matches the look but not the integration
  pattern that was asked for.

## Consequences
- Minified JS grows from about 0.6 MB to about 1.6 MB (esbuild metafile, 2026-10-25): React DOM
  ~175 KB, `@copilotkit/core` ~145 KB, AG-UI client/core/proto ~190 KB, and a second zod
  (3.25.76, pulled in by CopilotKit) ~300 KB. PGlite (~420 KB) still dominates the original. The
  2 GB RAM measurement ADR-0001 leaves open now includes this; deduplicating zod by moving the
  workspace to 3.25.x is the cheapest follow-up.
  *Update 2026-10-26:* the workspace now pins zod 3.25.76, so one copy ships. AG-UI imports
  `zod/v4`, whose `z.locales` namespace export cannot be tree-shaken (~150 KB of translations);
  `apps/web/build.ts` narrows that index to English, which is the only locale zod configures.
  Minified JS is now about 1.4 MB.
- `tsconfig.json` sets `"jsx": "react-jsx"`. ESLint and esbuild cover `.tsx`.
- The e2e suite waits for a streamed answer to settle (`aria-busy="false"` on the message list)
  rather than for the first bubble.
- Spec updated: Part II §118 (note), Appendix E (pins + accepted ADRs).
