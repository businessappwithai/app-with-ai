import { hasCards, shownQuestion } from "../copilot/a2ui.js";
import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { ToolCall, ToolMessage } from "@ag-ui/client";
import { useAgent, useCopilotKit, useRenderToolCall } from "@copilotkit/react-core/v2/headless";
import type { AgentResponse, Conversation, NetworkState } from "@lap/agent-domain";
import { AppError } from "@lap/agent-domain";
import { uuidv7, withTimeout } from "@lap/shared-kernel";
import { DEVICE_STORE_TIMEOUT_MS, type DeviceChat, type SessionOptions } from "../copilot/DeviceChat.js";
import { parseToolOutcome, type TurnChannel } from "../copilot/LocalRuntimeAgent.js";
import type { DeviceContext } from "../platform/bootstrap.js";
import {
  speak, startVoiceCapture, stopSpeaking, voiceInputSupported, type VoiceCapture,
} from "../platform/voice.js";
import { AssistantMessage, PendingMessage, UserMessage } from "./messages.js";
import { ChevronDownIcon, ChatIcon, MicIcon, NotebookIcon, SendIcon } from "./Icons.js";
import { groupRepeats, isRetryable, lastIndexWhere } from "./present.js";
import { Sheet } from "./Sheet.js";
import { FinishReceived, SendRecord } from "./SendRecord.js";
import { SurfaceMessage, type SurfaceScreen } from "./Surface.js";
import { EditRecord } from "./EditRecord.js";
import { PressAction } from "./PressAction.js";
import { APPWITHAI_WRITE, type EditTarget } from "../platform/editRecord.js";
import { suggestionsFor } from "../platform/suggestions.js";
import {
  AgentPicker, ConversationList, EvidenceSheet, MemorySheet, Notice, SignOutPanel, initials,
  type MemorySnapshot,
} from "./sheets.js";

type SheetContent =
  | { kind: "evidence"; response: AgentResponse }
  | { kind: "agents" }
  | { kind: "conversations"; conversations: readonly Conversation[] }
  | { kind: "memory"; memory: MemorySnapshot }
  | { kind: "voice"; message: string; error: boolean }
  | SurfaceScreen;

const SHEET_TITLES: Record<SheetContent["kind"], string> = {
  evidence: "Where this came from",
  agents: "Choose agent",
  conversations: "Conversations",
  memory: "What this agent remembers",
  voice: "Voice",
  edit: "Edit",
  new: "New record",
  press: "Confirm",
  send: "Send",
  done: "Mark as done",
};

const NETWORK_LABELS: Record<NetworkState, string> = {
  online: "Online",
  syncing: "Syncing",
  degraded: "Limited connection",
  offline: "Offline",
};

export interface ChatScreenProps {
  device: DeviceContext;
  chat: DeviceChat;
  onReady: () => void;
}

/**
 * Part II §118–121 — the chat surface, built the way CopilotKit's React Native `CopilotChat` is:
 * `useAgent` for the transcript and run state, `copilotkit.runAgent` to take a turn,
 * `useRenderToolCall` for generative tool cards (ADR-0008).
 *
 * The UI never calls the model (§118). The agent it runs is the on-device runtime behind
 * `LocalRuntimeAgent`, and every answer carries the provenance behind it, which is what makes
 * I-6 visible to the person reading it.
 */
export function ChatScreen({ device, chat, onReady }: ChatScreenProps): ReactNode {
  const [code, setCode] = useState(device.defaultAgent);
  const { agent } = useAgent({ agentId: code });
  const { copilotkit } = useCopilotKit();
  const renderToolCall = useRenderToolCall();

  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [fatal, setFatal] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [network, setNetwork] = useState<NetworkState>(() => device.platform.network.state());
  const [sheet, setSheet] = useState<SheetContent | undefined>(undefined);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sheetKey, setSheetKey] = useState(0);
  const [listening, setListening] = useState(false);
  const [hint, setHint] = useState<string | undefined>(undefined);

  const capture = useRef<VoiceCapture | undefined>(undefined);
  const speakReplies = useRef(false);
  const voiceMessageIds = useRef(new Set<string>());
  /**
   * The re-entrancy guard. React state is only seen on the next render, so two sends started in
   * the same frame (a double tap, a voice result racing a typed send) would both pass a check on
   * `busy`; a ref flips synchronously.
   */
  const busyRef = useRef(false);
  const listRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const definition = chat.definition(code);
  const running = busy || agent.isRunning;

  // ------------------------------------------------------------------ session

  /** Session changes are queued in DeviceChat; the screen follows once one lands. */
  const openSession = useCallback(
    (target: string, options: SessionOptions = {}): Promise<void> => {
      return chat.openSession(target, options).then(() => { setCode(target); });
    },
    [chat],
  );

  useEffect(() => {
    let live = true;
    openSession(device.defaultAgent).then(
      () => { if (live) onReady(); },
      (e: unknown) => {
        // Without a first session there is nothing to talk to; say so instead of showing an
        // empty chat that silently drops every message.
        console.error("could not open a session", e);
        if (live) setFatal(AppError.from(e).message);
      },
    );
    return () => { live = false; };
  }, [openSession, onReady]);

  useEffect(() => device.platform.network.onChange(setNetwork), [device]);

  // Starter questions this person can get an answer to; the general ones until the application says.
  const [offered, setOffered] = useState<readonly string[]>(definition.suggestions ?? []);
  useEffect(() => {
    let live = true;
    setOffered(definition.suggestions ?? []);
    suggestionsFor(definition, device.platform.remote, { tenantId: device.tenantId, agentId: chat.agentId(code) })
      .then((s) => { if (live) setOffered(s); }, (e: unknown) => console.warn("suggestions unavailable", e));
    return () => { live = false; };
  }, [chat, code, definition, device]);

  // The composer grows with its text — typed, dictated or cleared by a send — up to five lines.
  useEffect(() => {
    const field = inputRef.current;
    if (field === null) return;
    field.style.height = "auto";
    if (input !== "") field.style.height = `${Math.min(120, field.scrollHeight)}px`;
  }, [input]);

  // Follow the transcript as it grows, and keep the newest line fully above the composer.
  //
  // This watches the list itself instead of guessing which state change adds height: the source
  // chips, disclosure notes and tool cards of an answer render after the text stops streaming, and
  // a scroll keyed to the message text missed them, leaving the last note under the composer. It
  // stays out of the way once the person scrolls up to read history, and rejoins the bottom when
  // they send something or scroll back down.
  const pinned = useRef(true);
  useEffect(() => {
    const list = listRef.current;
    if (list === null) return;
    const toBottom = (): void => {
      if (pinned.current) list.scrollTop = list.scrollHeight;
    };
    const observer = new MutationObserver(toBottom);
    observer.observe(list, { childList: true, subtree: true, characterData: true });
    toBottom();
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    pinned.current = true;                 // a different conversation starts at its newest message
    const list = listRef.current;
    if (list !== null) list.scrollTop = list.scrollHeight;
  }, [code]);

  /**
   * Part II §121 — switching agent changes model, knowledge, memory, tools and policies. A
   * routed question keeps the thread on screen; a picked agent starts its own, because another
   * agent's memory scope is not ours to read (I-8).
   */
  const switchAgent = useCallback(async (target: string, keepTurns: boolean): Promise<void> => {
    if (target === code) return;
    const from = chat.agent(code);
    await openSession(target, keepTurns ? { carry: { messages: [...from.messages], from } } : {});
  }, [chat, code, openSession]);

  // ------------------------------------------------------------------ turns

  const send = useCallback(async (raw: string, channel: TurnChannel = "chat"): Promise<void> => {
    const text = raw.trim();
    if (text === "" || busyRef.current) return;

    busyRef.current = true;
    pinned.current = true;                 // sending always brings the person back to the bottom
    setBusy(true);
    setError(undefined);
    setInput("");
    try {
      await chat.ready();
      const target = chat.route(text, code);
      if (target !== code) await switchAgent(target, true);

      const runner = chat.agent(target);
      const id = uuidv7();
      if (channel === "voice") voiceMessageIds.current.add(id);
      runner.addMessage({ id, role: "user", content: text });
      const run = copilotkit.runAgent({ agent: runner, forwardedProps: { channel } });
      chat.trackRun(run);
      await run;

      // The answer's text, not the surface drawn after it (ADR-0016).
      const last = runner.messages[lastIndexWhere(runner.messages, (m) => m.role === "assistant")];
      if ((speakReplies.current || channel === "voice") && last?.role === "assistant") {
        speak(typeof last.content === "string" ? last.content : "");
      }
    } catch (e) {
      console.error("turn failed", e);
      setError("That turn could not be completed. Nothing was saved.");
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [chat, code, copilotkit, switchAgent]);
  // A voice capture outlives the render that started it; its final transcript must reach the
  // current `send`, not the one captured when the microphone was tapped.
  const sendRef = useRef(send);
  sendRef.current = send;
  // A button on a surface asks its question as the next turn (ADR-0016).
  // What a pressed button's question reads as in the person's bubble: a name, never an id.
  const labels = useRef(new Map<string, string>());
  const askFromSurface = useCallback((question: string, shown?: string) => {
    if (shown !== undefined) labels.current.set(question, shown);
    void sendRef.current(question);
  }, []);
  // ADR-0017, ADR-0018: Edit, New and an action button open a sheet the person finishes.
  const openFromSurface = useCallback((screen: SurfaceScreen) => showSheetRef.current(screen), []);

  // ------------------------------------------------------------------ voice

  const stopListening = (): void => {
    capture.current = undefined;
    setListening(false);
    setHint(undefined);
  };

  const toggleVoice = (): void => {
    if (capture.current !== undefined) {
      capture.current.stop();
      stopListening();
      return;
    }
    if (!voiceInputSupported()) {
      showSheet({
        kind: "voice", error: false,
        message: "This device's browser has no speech recognition. On the Android build, the app " +
          "uses the on-device speech runtime instead.",
      });
      return;
    }

    // Barge-in at the app level: starting to listen stops whatever is being spoken (§57).
    stopSpeaking();
    speakReplies.current = true;
    setListening(true);

    capture.current = startVoiceCapture({
      // Partials are shown, never sent: they are not a turn (Part II §56).
      onPartial: (text) => {
        setInput(text);
        setHint(`Listening… “${text}”`);
      },
      onFinal: async (text) => {
        setInput("");
        stopListening();
        // Same runtime, same conversation — only the channel differs (Part II §52).
        await sendRef.current(text, "voice");
      },
      onError: (message) => {
        stopListening();
        showSheet({ kind: "voice", error: true, message });
      },
      onEnd: stopListening,
    });
  };

  // ------------------------------------------------------------------ sheets

  const showSheet = useCallback((content: SheetContent): void => {
    setSheet(content);
    setSheetKey((k) => k + 1);
    setSheetOpen(true);
  }, []);
  const showSheetRef = useRef(showSheet);
  showSheetRef.current = showSheet;
  const closeSheet = (): void => setSheetOpen(false);
  const showEvidence = useCallback(
    (response: AgentResponse) => showSheet({ kind: "evidence", response }),
    [showSheet],
  );

  /** Sheets read the device store; a failed read is reported, never left as a dead button. */
  const loadSheet = (label: string, load: () => Promise<SheetContent>): void => {
    withTimeout(load, DEVICE_STORE_TIMEOUT_MS, label).then(showSheet, (e: unknown) => {
      console.error(`${label} failed`, e);
      setError("That could not be read from this device.");
    });
  };

  const openConversations = (): void => loadSheet("conversation.list", async () => ({
    kind: "conversations",
    conversations: await device.platform.repositories.conversation.list(
      device.tenantId, chat.agentId(code), 20,
    ),
  }));

  const openMemory = (): void => loadSheet("memory.find", async () => {
    const [facts, queued] = await Promise.all([
      device.platform.repositories.memory.find({
        tenantId: device.tenantId, agentId: chat.agentId(code), limit: 50,
      }),
      device.platform.repositories.queue.size(),
    ]);
    return { kind: "memory", memory: { scopes: definition.memoryScopes, facts, queued } };
  });

  /** Closes the sheet once a session change lands, or reports why it did not. */
  const settle = (change: Promise<void>): void => {
    change.then(closeSheet, (e: unknown) => {
      console.error("session change failed", e);
      setError("Couldn't open that conversation. The current one is unchanged.");
    });
  };

  /** What a form or an action button writes with: the person's grant, their connection, the record after. */
  const writing = (): {
    remote: typeof device.platform.remote; scope: { tenantId: string; agentId: string };
    canSave: boolean; online: boolean; onCancel: () => void;
  } => ({
    remote: device.platform.remote,
    scope: { tenantId: device.tenantId, agentId: chat.agentId(code) },
    canSave: definition.grants.includes(APPWITHAI_WRITE),
    online: network === "online" || network === "syncing",
    onCancel: closeSheet,
  });
  /** The record again, as the application now holds it. */
  const reopen = (record: EditTarget): void => {
    closeSheet();
    const question = `Open ${record.entity} ${record.id}`;
    if (record.title !== undefined) labels.current.set(question, `Open ${record.entity} ${record.title}`);
    void sendRef.current(question);
  };

  const sheetBody = (): ReactNode => {
    switch (sheet?.kind) {
      case undefined:
        return null;
      case "evidence":
        return <EvidenceSheet response={sheet.response} />;
      case "agents":
        return (
          <AgentPicker
            agents={chat.definitions} current={code}
            onPick={(target) => settle(switchAgent(target, false))}
            footer={!device.canSignOut ? undefined : (
              <SignOutPanel pendingChanges={() => device.platform.repositories.queue.size()} onConfirm={async () => {
                const report = await device.signOutAndWipe();
                if (report.problems.length > 0 || !report.keyDestroyed) {
                  return `Could not erase everything (${report.problems.join("; ") || "no key store"}). Try again.`;
                }
                window.location.reload();
                return undefined;
              }} />
            )}
          />
        );
      case "conversations":
        return (
          <ConversationList
            conversations={sheet.conversations} current={chat.conversationId(code)}
            onOpen={(id) => settle(openSession(code, { conversationId: id }))}
            onNew={() => settle(openSession(code))}
          />
        );
      case "memory":
        return <MemorySheet memory={sheet.memory} />;
      case "edit":
      case "new":
        // Keyed by the opening, not the record: a form reopened starts from what is stored now.
        return <EditRecord key={sheetKey} {...writing()} target={sheet.target} onSaved={reopen} />;
      case "press":
        return <PressAction key={sheetKey} {...writing()} target={sheet.target} onPressed={reopen} onReopen={reopen} />;
      case "send":
        return <SendRecord key={sheetKey} {...writing()} target={sheet.target} />;
      case "done":
        return <FinishReceived key={sheetKey} {...writing()} target={sheet.target} onDone={reopen} />;
      case "voice":
        return sheet.error
          ? <Notice kind="error" test="voice-error">{sheet.message}</Notice>
          : <Notice kind="empty" test="voice-unsupported">{sheet.message}</Notice>;
    }
  };

  // ------------------------------------------------------------------ transcript

  const toolResults = new Map<string, ToolMessage>();
  for (const m of agent.messages) {
    if (m.role === "tool") toolResults.set(m.toolCallId, m);
  }
  const local = chat.agent(code);
  const lastId = agent.messages.at(-1)?.id;
  const rows: ReactNode[] = [];
  // ADR-0020: a turn answered with cards shows the cards, not its lookups or its wording.
  const inCardTurn = new Set<string>();
  let turn: string[] = [];
  for (const m of agent.messages) {
    if (m.role === "user") turn = [];
    else if (m.role === "assistant") {
      turn.push(m.id);
      if (hasCards(local.responseFor(m.id))) for (const id of turn) inCardTurn.add(id);
    }
  }
  for (const m of agent.messages) {
    if (m.role === "user") {
      rows.push(
        <UserMessage
          key={m.id} voice={voiceMessageIds.current.has(m.id)}
          content={shownQuestion(typeof m.content === "string" ? m.content : "", labels.current)}
        />,
      );
    } else if (m.role === "assistant") {
      // A lookup the runtime retried is one thing tried twice; show it once, with the count.
      const attempts = groupRepeats(
        m.toolCalls ?? [], (c) => `${c.function.name}:${c.function.arguments}`,
      );
      for (const { item: call, count } of attempts) {
        const result = toolResults.get(call.id);
        const outcome = parseToolOutcome(typeof result?.content === "string" ? result.content : undefined);
        // A lookup that failed is still said: the cards do not show it.
        if (inCardTurn.has(m.id) && outcome?.ok === true) continue;
        rows.push(
          <ToolCallRow
            key={`${m.id}-${call.id}`} call={call} count={count} result={toolResults.get(call.id)}
            render={renderToolCall}
          />,
        );
      }
      if (typeof m.content === "string" && m.content !== "") {
        rows.push(
          <AssistantMessage
            key={m.id} content={m.content} streaming={agent.isRunning && m.id === lastId}
            response={local.responseFor(m.id)}
            onEvidence={showEvidence}
            cards={inCardTurn.has(m.id)}
          />,
        );
      }
    } else if (m.role === "activity") {
      rows.push(<SurfaceMessage key={m.id} message={m} ask={askFromSurface} open={openFromSurface} />);
    }
  }
  const streamingText = agent.isRunning && agent.messages.at(-1)?.role === "assistant"
    && typeof agent.messages.at(-1)?.content === "string" && agent.messages.at(-1)?.content !== "";
  if (running && !streamingText) rows.push(<PendingMessage key="__pending__" />);

  // If the last question ended with a tool that failed for a reason asking again could fix (the
  // connection, a paused upstream), the assistant has asked "shall I try again?" — answer that with
  // a button instead of making someone type "yes".
  const lastUserIndex = lastIndexWhere(agent.messages, (m) => m.role === "user");
  const lastUser = lastUserIndex < 0 ? undefined : agent.messages[lastUserIndex];
  const retryText = typeof lastUser?.content === "string" ? lastUser.content : "";
  const lastTurnFailed = lastUserIndex >= 0 && agent.messages.slice(lastUserIndex + 1).some(
    (m) => m.role === "assistant" && (m.toolCalls ?? []).some((c) => {
      const content = toolResults.get(c.id)?.content;
      const outcome = parseToolOutcome(typeof content === "string" ? content : undefined);
      return outcome !== undefined && !outcome.ok && outcome.error !== undefined
        && isRetryable(outcome.error);
    }),
  );

  const fresh = !agent.messages.some((m) => m.role === "user");
  const suggestions = fresh && !running ? offered : [];

  // ------------------------------------------------------------------ layout

  if (fatal !== undefined) {
    return (
      <div className="boot">
        <div className="boot__logo">⚠</div>
        <h1 className="boot__title">Couldn't start</h1>
        <p className="boot__status" data-test="boot-error">{fatal}</p>
      </div>
    );
  }

  return (
    <>
      <header className="header" inert={sheetOpen}>
        <button
          className="header__agent-btn" type="button" aria-label="Choose agent" data-test="agents"
          onClick={() => showSheet({ kind: "agents" })}
        >
          <span className="avatar avatar--brand" aria-hidden="true">{initials(definition.name)}</span>
          <span className="header__title">
            <span className="header__agent">{definition.name}</span>
            <span className="header__sub">
              {hint !== undefined
                ? <span data-test="listening-hint">{hint}</span>
                : (
                  <>
                    <span className={`status-dot status-dot--${network}`} data-test={`status-${network}`} />
                    {NETWORK_LABELS[network]}
                  </>
                )}
            </span>
          </span>
          <span className="header__caret" aria-hidden="true"><ChevronDownIcon size={16} /></span>
        </button>
        <button
          className="icon-btn" type="button" aria-label="What the agent remembers" data-test="memory"
          onClick={openMemory}
        >
          <NotebookIcon />
        </button>
        <button
          className="icon-btn" type="button" aria-label="Conversations" data-test="history"
          onClick={openConversations}
        >
          <ChatIcon />
        </button>
      </header>

      <div className="banner" hidden={network !== "offline"} inert={sheetOpen} data-test="offline-banner">
        Offline — answering from what's stored on this device.
      </div>

      <main
        className="messages" data-test="messages" aria-live="polite" aria-busy={running}
        inert={sheetOpen} ref={listRef}
        onScroll={(e) => {
          const list = e.currentTarget;
          pinned.current = list.scrollHeight - list.scrollTop - list.clientHeight < 48;
        }}
      >
        {rows}
        {lastTurnFailed && !running && retryText !== "" ? (
          <div className="retry">
            <button
              className="retry__btn" type="button" data-test="retry"
              onClick={() => { void send(retryText); }}
            >
              Try again
            </button>
          </div>
        ) : null}
        {suggestions.length > 0 ? (
          <div className="suggestions" data-test="suggestions">
            {suggestions.map((s) => (
              <button
                key={s} className="suggestion" type="button" data-test="suggestion"
                onClick={() => { void send(s); }}
              >
                {s}
              </button>
            ))}
          </div>
        ) : null}
      </main>

      {error !== undefined ? <div className="error-bar" role="alert">{error}</div> : null}

      <footer className="composer" inert={sheetOpen}>
        <button
          className="icon-btn icon-btn--mic" type="button"
          aria-label={listening ? "Stop listening" : "Speak"}
          aria-pressed={listening} data-listening={listening ? "true" : "false"} data-test="mic"
          onClick={toggleVoice}
        >
          <MicIcon />
        </button>
        <textarea
          ref={inputRef} className="composer__input" rows={1} value={input}
          placeholder={placeholderFor(code)} aria-label="Message" data-test="input"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send(input);
            }
          }}
        />
        <button
          className="send-btn" type="button" aria-label="Send" data-test="send"
          disabled={running} onClick={() => { void send(inputRef.current?.value ?? input); }}
        >
          <SendIcon />
        </button>
      </footer>

      <Sheet title={sheet === undefined ? undefined : SHEET_TITLES[sheet.kind]} open={sheetOpen} onClose={closeSheet}>
        {sheetBody()}
      </Sheet>
    </>
  );
}

interface ToolCallRowProps {
  call: ToolCall;
  /** How many identical attempts this card stands for. */
  count: number;
  result: ToolMessage | undefined;
  render: ReturnType<typeof useRenderToolCall>;
}

/**
 * One tool card. The AG-UI apply pipeline hands down fresh message and tool-call objects on every
 * streamed word, so identity cannot tell a card it is unchanged; its content can (Part II §96).
 */
const ToolCallRow = memo(function ToolCallRow({ call, count, result, render }: ToolCallRowProps): ReactNode {
  return (
    <div className="msg msg--tool">
      {render({ toolCall: call, ...(result === undefined ? {} : { toolMessage: result }) })}
      {count > 1 ? <div className="tool-repeat">{`Tried ${count} times`}</div> : null}
    </div>
  );
}, (prev, next) =>
  prev.render === next.render
  && prev.count === next.count
  && prev.call.id === next.call.id
  && prev.call.function.name === next.call.function.name
  && prev.call.function.arguments === next.call.function.arguments
  && prev.result?.content === next.result?.content);

function placeholderFor(code: string): string {
  return code === "shipping-information"
    ? "Ask about a container…"
    : "Type a message…";
}
