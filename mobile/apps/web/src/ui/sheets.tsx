import { useEffect, useRef, useState } from "react";
import { ageLabel, memoryLabel, memoryValueText } from "./present.js";
import type { ReactNode } from "react";
import { ChatIcon, MicIcon, PlusIcon } from "./Icons.js";
import type {
  AgentDefinition, AgentResponse, ContextItem, Conversation, MemoryItem,
} from "@lap/agent-domain";

export function EvidenceSheet({ response }: { response: AgentResponse }): ReactNode {
  const pack = response.evidence;
  const used = Math.min(100, Math.round((pack.usedTokens / Math.max(1, pack.budget)) * 100));
  return (
    <>
      <div className="budget">
        {`Context budget ${pack.usedTokens} / ${pack.budget} tokens`}
        {pack.droppedItems !== undefined && pack.droppedItems > 0
          ? ` · ${pack.droppedItems} dropped` : ""}
        <div className="budget__bar"><div className="budget__fill" style={{ width: `${used}%` }} /></div>
      </div>
      {pack.items.length === 0
        ? <p className="empty">No evidence was used for this answer.</p>
        : pack.items.map((item, i) => <EvidenceCard key={i} item={item} />)}
    </>
  );
}

function EvidenceCard({ item }: { item: ContextItem }): ReactNode {
  const provenance = item.provenance;
  const freshness = provenance.freshness ?? "cached";
  const score = item.score === undefined ? "" : ` · score ${item.score.toFixed(2)}`;
  return (
    <article className="evidence" data-test={`evidence-${item.kind}`}>
      <div className="evidence__head">
        <span className={`chip chip--${item.kind === "live" ? freshness : "knowledge"}`}>{item.kind}</span>
        <span className="evidence__title">{provenance.title ?? provenance.sourceType}</span>
      </div>
      <div className="evidence__body">{item.content}</div>
      <div className="evidence__prov">
        {[
          provenance.section,
          provenance.version === undefined ? undefined : `v${provenance.version}`,
          `${item.authority.replace(/_/g, " ")}${score}`,
          `retrieved ${ageLabel(provenance.retrievedAt)}`,
        ].filter((p) => p !== undefined).join(" · ")}
      </div>
    </article>
  );
}

/** Part II §121 — choosing an agent changes model, knowledge, memory, tools and policies. */
export function AgentPicker({
  agents, current, onPick, footer,
}: {
  agents: readonly AgentDefinition[]; current: string; onPick: (code: string) => void; footer?: ReactNode;
}): ReactNode {
  return (
    <>
      {agents.map((agent) => (
        <button
          key={agent.code} className="list-item" type="button" data-test={`agent-${agent.code}`}
          aria-current={agent.code === current ? "true" : "false"} onClick={() => onPick(agent.code)}
        >
          <span className="avatar" aria-hidden="true">{initials(agent.name)}</span>
          <span className="list-item__text">
            <span className="list-item__name">{agent.name}</span>
            <span className="list-item__desc">{agent.description}</span>
          </span>
        </button>
      ))}
      {footer}
    </>
  );
}

/**
 * Sign out and erase this device (ADR-0012, ADR-0013). Destructive and not undoable, so it asks
 * twice: the first press only reveals what will happen. Offered only where there is a shell with a
 * session or a key to end; a browser has nothing to wipe.
 */
export function SignOutPanel({ onConfirm, pendingChanges }: {
  onConfirm: () => Promise<string | undefined>;
  /** How many local changes have not reached the server; they are lost by an erase. */
  pendingChanges: () => Promise<number>;
}): ReactNode {
  const [step, setStep] = useState<"idle" | "confirm" | "working">("idle");
  const [pending, setPending] = useState<number | undefined>(undefined);
  const cancelRef = useRef<HTMLButtonElement>(null);
  // Focus lands on the safe choice, and a screen reader announces the dialog it just opened.
  useEffect(() => { if (step === "confirm") cancelRef.current?.focus(); }, [step]);
  const [problem, setProblem] = useState<string | undefined>();
  if (step === "idle") {
    return (
      <button className="list-item list-item--danger" type="button" data-test="signout" onClick={() => {
        setStep("confirm");
        pendingChanges().then(setPending, () => setPending(undefined));
      }}>
        <span className="list-item__text"><span className="list-item__name">Sign out and erase this device</span></span>
      </button>
    );
  }
  return (
    <div className="danger-panel" data-test="signout-confirm" role="alertdialog" aria-label="Confirm sign out">
      <p>This signs you out and permanently deletes everything stored on this phone: conversations, memory and cached data.</p>
      <p data-test="signout-pending">{pending === undefined
        ? "Anything not yet synced is lost."
        : pending === 0
          ? "Everything is synced, so nothing will be lost."
          : `${pending} ${pending === 1 ? "change hasn't" : "changes haven't"} synced and will be lost.`}</p>
      {problem === undefined ? null : <p className="error" role="alert">{problem}</p>}
      <div className="danger-panel__actions">
        <button ref={cancelRef} className="list-item" type="button" disabled={step === "working"} onClick={() => setStep("idle")}>
          <span className="list-item__text"><span className="list-item__name">Cancel</span></span>
        </button>
        <button
          className="list-item list-item--danger" type="button" data-test="signout-confirm-btn"
          disabled={step === "working"}
          onClick={() => {
            setStep("working");
            void onConfirm().then((message) => { setProblem(message); setStep("confirm"); });
          }}
        >
          <span className="list-item__text">
            <span className="list-item__name">{step === "working" ? "Erasing…" : "Erase and sign out"}</span>
          </span>
        </button>
      </div>
    </div>
  );
}

export function ConversationList({
  conversations, current, onOpen, onNew,
}: {
  conversations: readonly Conversation[];
  current: string | undefined;
  onOpen: (id: string) => void;
  onNew: () => void;
}): ReactNode {
  return (
    <>
      <button className="list-item list-item--new" type="button" data-test="new-conversation" onClick={onNew}>
        <span className="avatar avatar--plus" aria-hidden="true"><PlusIcon size={18} /></span>
        <span className="list-item__text"><span className="list-item__name">New conversation</span></span>
      </button>
      {conversations.length === 0 ? <p className="empty">No earlier conversations on this device.</p> : null}
      {conversations.map((conversation) => {
        const started = new Date(conversation.startedAt);
        return (
          <button
            key={conversation.id} className="list-item" type="button"
            aria-current={conversation.id === current ? "true" : "false"}
            onClick={() => onOpen(conversation.id)}
          >
            <span className="avatar avatar--muted" aria-hidden="true">
              {conversation.channel === "voice" ? <MicIcon size={18} /> : <ChatIcon size={18} />}
            </span>
            <span className="list-item__text">
              <span className="list-item__name">
                {`${started.toLocaleDateString()} ${started.toLocaleTimeString([], {
                  hour: "2-digit", minute: "2-digit",
                })}`}
              </span>
              <span className="list-item__desc">{conversationLabel(conversation)}</span>
            </span>
          </button>
        );
      })}
    </>
  );
}

export interface MemorySnapshot {
  scopes: readonly string[];
  facts: readonly MemoryItem[];
  queued: number;
}

/** Part II §119 — memory inspection. People trust an agent that can show its notes. */
export function MemorySheet({ memory }: { memory: MemorySnapshot }): ReactNode {
  return (
    <>
      <p className="empty">{`This agent can remember things about: ${memory.scopes.join(", ")}.`}</p>
      {memory.facts.length === 0 ? <p className="empty">Nothing remembered yet.</p> : null}
      {memory.facts.map((fact) => (
        <div key={fact.id} className="memory-row" data-test="memory-row">
          <div className="memory-row__key" title={fact.key}>
            {`${memoryLabel(fact.key)} · ${fact.scope.replace(/_/g, " ")}`}
          </div>
          <div className="memory-row__value">{memoryValueText(fact.value)}</div>
        </div>
      ))}
      <p className="empty">
        {memory.queued === 0
          ? "Everything is saved and synced."
          : `${memory.queued} ${memory.queued === 1 ? "change is" : "changes are"} waiting to sync.`}
      </p>
    </>
  );
}

export function Notice({ kind, test, children }: { kind: "empty" | "error"; test: string; children: string }): ReactNode {
  return <p className={kind} data-test={test}>{children}</p>;
}

/** "Chat" or "Voice", plus the status only when it says something ("open" is the normal case). */
export function conversationLabel(c: Pick<Conversation, "channel" | "status">): string {
  const channel = c.channel === "voice" ? "Voice" : "Chat";
  return c.status === "open" ? channel : `${channel} · ${c.status}`;
}

export function initials(name: string): string {
  return name.split(/\s+/).map((w) => w[0] ?? "").join("").slice(0, 2).toUpperCase();
}
