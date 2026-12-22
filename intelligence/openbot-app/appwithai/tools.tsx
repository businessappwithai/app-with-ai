/**
 * How the assistant's own tools read in OpenBot's transcript.
 *
 * Every tool runs on the server (`src/server/tools.ts`); these only draw them. Mounted inside
 * OpenBot's `CopilotProvider` by the overlay, beside its own renderers.
 *
 * - `open_page`, `open_record`, `open_new_record`, `open_report` draw the real page inside the
 *   conversation, where the person works in it (`workspace.tsx`). The result carries an intent,
 *   never an address.
 * - `propose_move`, `propose_update`, `propose_create` leave a card with Confirm and Decline. Nothing is written until
 *   the person presses Confirm, which calls the assistant, not the model.
 * - The reading tools leave one line each, in words rather than tool names.
 */
import { useRenderTool } from "@copilotkit/react-core/v2";
import { type ReactNode, useEffect, useState } from "react";
import { z } from "zod";
import { ToolLine } from "@/components/channels/tool-line";
import { Button } from "@/components/ui/button";
import { decide, type Decision, type Intent, loadSession } from "./api";
import { InlinePage } from "./workspace";

const anything = z.object({ title: z.string().optional() }).passthrough();

/** What each reading tool says it did, and while doing it. */
export const READ_TOOL_LABELS: Record<string, [done: string, running: string]> = {
  find_pages: ["Looked at what you can open", "Looking at what you can open"],
  search_records: ["Searched records", "Searching records"],
  get_record: ["Read the record", "Reading the record"],
  list_my_work: ["Checked what is waiting for you", "Checking what is waiting for you"],
  search_reports: ["Searched reports", "Searching reports"],
  run_report: ["Ran the report", "Running the report"],
  read_skill: ["Read how this works", "Reading how this works"],
  get_record_actions: ["Checked what can be done", "Checking what can be done"],
  recall_memory: ["Remembered", "Remembering"],
};

export const OPEN_TOOLS = ["open_record", "open_new_record", "open_page", "open_report"] as const;
export const PROPOSAL_TOOLS = ["propose_move", "propose_update", "propose_create"] as const;

/** What the assistant's own tools answer, as far as these cards read it. */
interface ToolResult {
  available?: boolean;
  opened?: Intent;
  awaitingConfirmation?: boolean;
  proposal?: { id: string; summary: string };
}

/** A tool's answer, which arrives as JSON text or already parsed; null when it is neither. */
function parseResult(result: unknown): ToolResult | null {
  const value: unknown = typeof result === "string" ? safeParse(result) : result;
  return value !== null && typeof value === "object" ? (value as ToolResult) : null;
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** What a completed "open" tool leaves: the page itself, in the conversation. */
function Opened({ result }: { result: unknown }) {
  const parsed = parseResult(result);
  const intent: Intent | null = parsed?.available === true ? (parsed.opened ?? null) : null;
  if (!intent)
    return <ToolLine label="Opened" attempted="Open" refused detail="Not available to you" />;
  return <InlinePage intent={intent} />;
}

/** A change the assistant proposes. It runs only when this card's Confirm is pressed. */
function Proposal({ result }: { result: unknown }) {
  const parsed = parseResult(result);
  const proposal: { id: string; summary: string } | null = parsed?.awaitingConfirmation
    ? (parsed.proposal ?? null)
    : null;
  const [outcome, setOutcome] = useState<Decision | null>(null);
  const [busy, setBusy] = useState(false);
  if (!proposal)
    return (
      <ToolLine
        label="Proposed a change"
        attempted="Propose a change"
        refused
        detail="Not available to you"
      />
    );

  const press = async (verb: "confirm" | "decline") => {
    setBusy(true);
    setOutcome(await decide(proposal.id, verb));
    setBusy(false);
  };
  return (
    <div
      className="my-2 rounded-xl border bg-card p-3 text-sm"
      role="group"
      aria-label="Proposed change"
    >
      <p>{proposal.summary}</p>
      {outcome ? (
        <p
          className={outcome.ok ? "mt-2 text-muted-foreground" : "mt-2 text-destructive"}
          role="status"
        >
          {outcome.message}
        </p>
      ) : (
        <div className="mt-3 flex gap-2">
          <Button size="sm" disabled={busy} onClick={() => void press("confirm")}>
            Confirm
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void press("decline")}>
            Decline
          </Button>
        </div>
      )}
    </div>
  );
}

function Renderers() {
  // Each list is fixed, so the hooks run in the same order on every render.
  for (const name of PROPOSAL_TOOLS) {
    useRenderTool(
      {
        name,
        parameters: anything,
        render: (props) =>
          props.status === "complete" ? (
            <Proposal result={props.result} />
          ) : (
            <ToolLine label="Preparing a change" running />
          ),
      },
      []
    );
  }
  for (const name of OPEN_TOOLS) {
    useRenderTool(
      {
        name,
        parameters: anything,
        render: (props) =>
          props.status === "complete" ? (
            <Opened result={props.result} />
          ) : (
            <ToolLine label="Opening" detail={props.parameters?.title} running />
          ),
      },
      []
    );
  }
  for (const [name, [done, running]] of Object.entries(READ_TOOL_LABELS)) {
    useRenderTool(
      {
        name,
        parameters: anything,
        render: (props) => (
          <ToolLine
            label={props.status === "complete" ? done : running}
            running={props.status !== "complete"}
          />
        ),
      },
      []
    );
  }
  return null;
}

/**
 * The server reads the switches at most this long ago (its per-person cache), so asking at the
 * same pace shows a switch flipped while the chat is open as soon as the server knows it.
 */
const SESSION_CHECK_MS = 15_000;

/**
 * Renews the embed cookie while the chat is open (the session answer re-issues it), and says so
 * when an administrator has switched the assistant off — or back on.
 */
function SessionKeeper() {
  const [off, setOff] = useState(false);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "hidden") return;
      void loadSession().then((session) => setOff(session !== null && !session.enabled));
    };
    refresh();
    const timer = setInterval(refresh, SESSION_CHECK_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  if (!off) return null;
  return (
    <div
      className="fixed inset-x-0 top-0 z-50 bg-destructive px-4 py-2 text-center text-sm text-white"
      role="alert"
    >
      The assistant is switched off. An administrator can switch it on under Admin → System Config.
    </div>
  );
}

export function AppWithAiTools({ children }: { children?: ReactNode }) {
  return (
    <>
      <Renderers />
      <SessionKeeper />
      {children}
    </>
  );
}
