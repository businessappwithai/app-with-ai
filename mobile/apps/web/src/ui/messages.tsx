import { memo, type ReactNode } from "react";
import type { AgentResponse, ContextItem } from "@lap/agent-domain";
import { ToolCallStatus } from "@copilotkit/core";
import type { ReactToolCallRenderer } from "@copilotkit/react-core/v2/headless";
import { parseToolOutcome } from "../copilot/LocalRuntimeAgent.js";
import { CheckIcon, CloseIcon, DotsIcon, InfoIcon, MicIcon } from "./Icons.js";
import { useNow } from "./clock.js";
import {
  disclosureTone, humanizeError, notesBeside, provenanceLabel, toolLabel,
} from "./present.js";

/** Right-aligned bubble, as CopilotKit's React Native `UserMessage`. Plain text, never markup. */
// Rows are memoized: every streamed word re-renders the transcript, and on a 2 GB device only
// the message that changed should do work (Part II §96).
export const UserMessage = memo(function UserMessage({
  content, voice,
}: { content: string; voice: boolean }): ReactNode {
  return (
    <div className="msg msg--user" data-test="msg-user">
      <div className="msg__bubble">{content}</div>
      {voice ? <div className="msg__stamp"><MicIcon size={12} /> voice</div> : null}
    </div>
  );
});

export interface AssistantMessageProps {
  content: string;
  streaming: boolean;
  /** The runtime's response behind this answer, when it was produced on this screen. */
  response: AgentResponse | undefined;
  onEvidence: (response: AgentResponse) => void;
  /** ADR-0020: cards are drawn under this answer, so its wording is left out. */
  cards: boolean;
}

/**
 * Left-aligned bubble, as CopilotKit's `AssistantMessage`, plus what this platform owes the
 * reader under it: where the answer came from and how fresh it is (I-5, I-6, Part II §128).
 * Provenance only appears once the stream has finished — it describes the whole answer.
 */
export const AssistantMessage = memo(function AssistantMessage({
  content, streaming, response, onEvidence, cards,
}: AssistantMessageProps): ReactNode {
  // A warning (cached, offline, partial) is not the answer's wording and is kept either way.
  const notes = response === undefined ? [] : cards
    ? response.disclosures.filter((d) => disclosureTone(d) !== "info")
    : notesBeside(content, response.disclosures);
  return (
    <div className="msg msg--agent" data-test="msg-agent">
      {cards ? null : (
        <div className="msg__bubble">
          {formatted(content)}
          {streaming ? <TypingIndicator /> : null}
        </div>
      )}
      {!streaming && response !== undefined ? (
        <>
          <Provenance response={response} onEvidence={onEvidence} />
          {notes.map((d, i) => (
            <div
              key={i} className={`msg__disclosure msg__disclosure--${disclosureTone(d)}`}
              data-test="disclosure"
            >
              <InfoIcon size={14} />
              <span>{d}</span>
            </div>
          ))}
        </>
      ) : null}
    </div>
  );
});

/** The emphasis the guide's pages are written with; everything else is text, shown as it is. */
function formatted(content: string): ReactNode {
  return content.split(/\*\*([^*\n]+)\*\*/).map((part, i) => (i % 2 === 1 ? <strong key={i}>{part}</strong> : part));
}

/** Three pulsing dots — `TypingIndicator` from the React Native package, in CSS. */
export function TypingIndicator(): ReactNode {
  return (
    <span className="typing" role="status" aria-label="Typing indicator">
      <span /><span /><span />
    </span>
  );
}

export function PendingMessage(): ReactNode {
  return (
    <div className="msg msg--agent msg--pending" data-test="pending">
      <div className="msg__bubble"><TypingIndicator /></div>
    </div>
  );
}

/** One chip per distinct source and freshness: three rows from one system read as one line. */
function uniqueLive(items: readonly ContextItem[], now: number): { freshness: string; label: string }[] {
  const seen = new Map<string, { freshness: string; label: string }>();
  for (const item of items) {
    const freshness = item.provenance.freshness ?? "live";
    const label = provenanceLabel(
      freshness, item.provenance.title ?? item.provenance.sourceType, item.provenance.retrievedAt, now,
    );
    if (!seen.has(label)) seen.set(label, { freshness, label });
  }
  return [...seen.values()];
}

function Provenance({
  response, onEvidence,
}: { response: AgentResponse; onEvidence: (r: AgentResponse) => void }): ReactNode {
  const now = useNow();
  const live = response.evidence.items.filter((i) => i.kind === "live");
  const knowledge = response.evidence.items.filter((i) => i.kind === "knowledge");
  const count = response.evidence.items.length;
  if (live.length === 0 && knowledge.length === 0 && count === 0 && response.offline !== true) {
    return null;
  }

  return (
    <div className="msg__meta">
      {uniqueLive(live, now).map(({ freshness, label }, i) => (
        <span key={`live-${i}`} className={`chip chip--${freshness}`} data-test={`chip-${freshness}`}>
          {label}
        </span>
      ))}
      {knowledge.length > 0 ? (
        <span className="chip chip--knowledge" data-test="chip-knowledge">
          {knowledge.length === 1
            ? ["Knowledge", knowledge[0]?.provenance.title ?? knowledge[0]?.provenance.sourceType].filter((p) => p !== undefined).join(" · ")
            : `Knowledge ×${knowledge.length}`}
        </span>
      ) : null}
      {response.offline === true ? (
        <span className="chip chip--stale" data-test="chip-offline">Offline</span>
      ) : null}
      {count > 0 ? (
        <button
          className="chip chip--btn" type="button" data-test="evidence-btn"
          onClick={() => onEvidence(response)}
        >
          {count} {count === 1 ? "source" : "sources"} ›
        </button>
      ) : null}
    </div>
  );
}

/**
 * Generative UI for every tool the runtime ran (Part II §119 "tool/action indicators"),
 * registered with CopilotKit as the `"*"` tool-call renderer.
 *
 * The runtime executed these under policy before the answer was composed (I-4); the card only
 * reports what happened. Arguments are shown because they are what the person can check.
 */
export const toolCallRenderer: ReactToolCallRenderer<Record<string, unknown>> = {
  name: "*",
  render: ({ name, args, status, result }) => {
    const outcome = status === ToolCallStatus.Complete ? parseToolOutcome(result) : undefined;
    const done = outcome !== undefined;
    const ok = outcome?.ok ?? false;
    const label = toolLabel(name);
    const argText = Object.entries(args ?? {})
      .map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`)
      .join(" · ");

    return (
      <div className={`tool-card ${done ? (ok ? "tool-card--ok" : "tool-card--failed") : ""}`}>
        <div className="tool-card__head">
          <span className="tool-card__icon" aria-hidden="true">
            {done ? (ok ? <CheckIcon size={12} /> : <CloseIcon size={12} />) : <DotsIcon size={12} />}
          </span>
          <span className="tool-card__name" data-test="chip-tool" title={name}>
            {label}
          </span>
          {outcome?.ok === true ? (
            <span className="tool-card__time">{outcome.durationMs}ms</span>
          ) : null}
        </div>
        {argText !== "" ? <div className="tool-card__args">{argText}</div> : null}
        {outcome !== undefined && (outcome.freshness !== undefined || outcome.error !== undefined) ? (
          <div className={`tool-card__foot${outcome.error === undefined ? "" : " tool-card__foot--error"}`}>
            {outcome.error !== undefined ? humanizeError(outcome.error) : (outcome.degraded === true
              ? `Answered from ${outcome.freshness} cache`
              : `${outcome.freshness} data`)}
          </div>
        ) : null}
      </div>
    );
  },
};
