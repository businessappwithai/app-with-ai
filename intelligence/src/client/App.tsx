import { CopilotChat, CopilotKitProvider, useRenderTool } from "@copilotkit/react-core/v2";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { z } from "zod";
import {
  BASE,
  decide,
  type Decision,
  type Intent,
  loadSession,
  type Session,
  type SessionState,
  signIn,
  signOut,
} from "./api";
import { useWorkspace, Workspace, WorkspaceProvider } from "./Workspace";

const OPEN_TOOLS = ["open_record", "open_page", "open_report"] as const;

const LABELS: Record<string, string> = {
  find_pages: "Looking at what you can open",
  search_records: "Searching records",
  get_record: "Reading the record",
  list_my_work: "Checking what is waiting for you",
  search_reports: "Searching reports",
  run_report: "Running the report",
};

/** What the assistant's own tools answer, as far as these chips read it. */
interface ToolResult {
  available?: boolean;
  opened?: Intent;
  awaitingConfirmation?: boolean;
  proposal?: { id: string; summary: string };
}

function parseResult(result: unknown): ToolResult | null {
  let value = result;
  if (typeof result === "string") {
    try {
      value = JSON.parse(result);
    } catch {
      return null;
    }
  }
  return value !== null && typeof value === "object" ? (value as ToolResult) : null;
}

/** The chip a completed "open" tool leaves in the conversation. Opens the page once, then offers it again. */
function OpenedChip({ result }: { result: unknown }) {
  const workspace = useWorkspace();
  const parsed = parseResult(result);
  const intent: Intent | null = parsed?.available === true ? (parsed.opened ?? null) : null;
  const done = useRef(false);

  useEffect(() => {
    if (intent && !done.current) {
      done.current = true;
      workspace.open(intent);
    }
  }, [intent, workspace]);

  if (!intent) return <div className="aw-chip aw-chip-refused">Not available to you</div>;
  return (
    <button type="button" className="aw-chip aw-chip-open" onClick={() => workspace.open(intent)}>
      Opened: {intent.title}
    </button>
  );
}

/** A change the assistant proposes. It runs only when this card's Confirm is pressed. */
function ProposalCard({ result }: { result: unknown }) {
  const parsed = parseResult(result);
  const proposal: { id: string; summary: string } | null = parsed?.awaitingConfirmation
    ? (parsed.proposal ?? null)
    : null;
  const [outcome, setOutcome] = useState<Decision | null>(null);
  const [busy, setBusy] = useState(false);
  if (!proposal) return <div className="aw-chip aw-chip-refused">Not available to you</div>;

  const press = async (verb: "confirm" | "decline") => {
    setBusy(true);
    setOutcome(await decide(proposal.id, verb));
    setBusy(false);
  };
  return (
    <div className="aw-proposal" role="group" aria-label="Proposed change">
      <p>{proposal.summary}</p>
      {outcome ? (
        <p className={outcome.ok ? "aw-done" : "aw-failed"} role="status">
          {outcome.message}
        </p>
      ) : (
        <div className="aw-proposal-buttons">
          <button type="button" disabled={busy} onClick={() => void press("confirm")}>
            Confirm
          </button>
          <button
            type="button"
            className="aw-secondary"
            disabled={busy}
            onClick={() => void press("decline")}
          >
            Decline
          </button>
        </div>
      )}
    </div>
  );
}

const PROPOSAL_TOOLS = ["propose_move", "propose_update"] as const;

/** One proposal tool's card. One component per tool, so each calls its hook exactly once. */
function ProposalToolRenderer({ name }: { name: (typeof PROPOSAL_TOOLS)[number] }) {
  useRenderTool(
    {
      name,
      parameters: z.object({ title: z.string().optional() }).passthrough(),
      render: (props) =>
        props.status === "complete" ? (
          <ProposalCard result={props.result} />
        ) : (
          <div className="aw-chip">Preparing a change…</div>
        ),
    },
    []
  );
  return null;
}

/** One navigation tool's chip. */
function OpenToolRenderer({ name }: { name: (typeof OPEN_TOOLS)[number] }) {
  useRenderTool(
    {
      name,
      parameters: z.object({ title: z.string().optional() }).passthrough(),
      render: (props) =>
        props.status === "complete" ? (
          <OpenedChip result={props.result} />
        ) : (
          <div className="aw-chip">Opening {props.parameters?.title ?? "…"}</div>
        ),
    },
    []
  );
  return null;
}

function ToolRenderers() {
  useRenderTool(
    {
      name: "*",
      render: ({ name, status }: { name: string; status: string }) => (
        <div className="aw-chip">
          {LABELS[name] ?? name}
          {status === "complete" ? " — done" : "…"}
        </div>
      ),
    },
    []
  );
  return (
    <>
      {PROPOSAL_TOOLS.map((name) => (
        <ProposalToolRenderer key={name} name={name} />
      ))}
      {OPEN_TOOLS.map((name) => (
        <OpenToolRenderer key={name} name={name} />
      ))}
    </>
  );
}

function SignIn({ onDone }: { onDone: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError(await signIn(String(form.get("email") ?? ""), String(form.get("password") ?? "")));
    setBusy(false);
    onDone();
  };

  return (
    <main className="gate">
      <form className="card" onSubmit={submit}>
        <h1>Sign in</h1>
        <p className="muted">
          Use your application account. What you can reach here is what that account can reach.
        </p>
        <label>
          E-mail
          <input name="email" type="email" autoComplete="username" required />
        </label>
        <label>
          Password
          <input name="password" type="password" autoComplete="current-password" required />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="primary" disabled={busy}>
          {busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </main>
  );
}

function Notice({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="gate">
      <div className="card">
        <h1>{title}</h1>
        {children}
      </div>
    </main>
  );
}

/** A turn that failed: said in plain words, with nothing from the failure itself (no status, address or model). */
function ChatProblem({ onDismiss }: { onDismiss: () => void }) {
  return (
    <div className="aw-problem" role="alert">
      <p>
        The assistant could not answer just now. Your question was not lost: ask it again in a
        moment.
      </p>
      <button type="button" className="aw-secondary" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}

function Shell({ session, onSignOut }: { session: Session; onSignOut: () => void }) {
  const [problem, setProblem] = useState(false);
  return (
    <CopilotKitProvider
      runtimeUrl={`${BASE}/api/copilotkit`}
      credentials="same-origin"
      onError={() => setProblem(true)}
    >
      <WorkspaceProvider>
        <ToolRenderers />
        <div className="shell">
          <header className="top">
            <strong>{session.appName}</strong>
            <span className="muted">Assistant</span>
            <span className="spacer" />
            <span className="muted">{session.user.name}</span>
            <button type="button" className="link" onClick={onSignOut}>
              Sign out
            </button>
          </header>
          <aside className="chat">
            {problem && <ChatProblem onDismiss={() => setProblem(false)} />}
            <CopilotChat
              labels={{
                chatInputPlaceholder: "Ask for a record, a page or a report…",
                welcomeMessageText: `Hello ${session.user.name}. What would you like to open?`,
              }}
            />
          </aside>
          <Workspace />
        </div>
      </WorkspaceProvider>
    </CopilotKitProvider>
  );
}

export function App() {
  const [state, setState] = useState<SessionState>({ status: "loading" });
  const refresh = () => void loadSession().then(setState);

  useEffect(() => {
    refresh();
    // Renews the embed cookie while the chat is open, and notices a sign-out or a switch-off.
    const timer = setInterval(refresh, 4 * 60 * 1000);
    return () => clearInterval(timer);
  }, []);

  if (state.status === "loading") return <Notice title="Loading…">{null}</Notice>;
  if (state.status === "unreachable") {
    return (
      <Notice title="We couldn't check your sign-in">
        <p className="muted">The application is not answering. Your session has not been ended.</p>
        <button type="button" className="primary" onClick={refresh}>
          Try again
        </button>
      </Notice>
    );
  }
  if (state.status === "signedOut") return <SignIn onDone={refresh} />;
  if (!state.session.enabled) {
    return (
      <Notice title="The assistant is switched off">
        <p className="muted">An administrator can switch it on under Admin → System Config.</p>
      </Notice>
    );
  }
  return <Shell session={state.session} onSignOut={() => void signOut().then(refresh)} />;
}
