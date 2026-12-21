/**
 * The pages the assistant opened, beside the conversation: one tab per page, each an iframe on a
 * single-use ticket.
 *
 * The frame is never given an address. It asks for a ticket for the intent and loads
 * `/chat/open/<ticket>`; the server answers that with a redirect to the page, after checking the
 * person may see it. A ticket works once, so reloading means asking for another — and being checked
 * again.
 *
 * Drawn as a panel over the right half of OpenBot's screen, so OpenBot's own layout is not edited.
 */
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { BASE, type Intent, intentKey, ticketFor } from "./api";

interface WorkspaceValue {
  pages: Intent[];
  active: string | null;
  open: (intent: Intent) => void;
  close: (key: string) => void;
  show: (key: string) => void;
  hide: () => void;
  visible: boolean;
}

const PANEL_WIDTH = "min(56rem, 55vw)";

const WorkspaceContext = createContext<WorkspaceValue | null>(null);

export function useWorkspace(): WorkspaceValue {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("useWorkspace outside WorkspaceProvider");
  return value;
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [pages, setPages] = useState<Intent[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);

  const open = useCallback((intent: Intent) => {
    const key = intentKey(intent);
    setPages((current) => (current.some((page) => intentKey(page) === key) ? current : [...current, intent]));
    setActive(key);
    setVisible(true);
  }, []);

  const close = useCallback((key: string) => {
    setPages((current) => {
      const next = current.filter((page) => intentKey(page) !== key);
      setActive((was) => (was === key ? (next.length ? intentKey(next[next.length - 1] as Intent) : null) : was));
      if (next.length === 0) setVisible(false);
      return next;
    });
  }, []);

  const show = useCallback((key: string) => {
    setActive(key);
    setVisible(true);
  }, []);

  // The conversation keeps its width beside the panel rather than going under it.
  const shown = visible && pages.length > 0;
  useEffect(() => {
    const root = document.getElementById("root");
    if (!root) return;
    root.style.paddingRight = shown ? PANEL_WIDTH : "";
    return () => {
      root.style.paddingRight = "";
    };
  }, [shown]);

  const value = useMemo(
    () => ({ pages, active, open, close, show, hide: () => setVisible(false), visible }),
    [pages, active, open, close, show, visible]
  );
  return (
    <WorkspaceContext.Provider value={value}>
      {children}
      <Workspace />
    </WorkspaceContext.Provider>
  );
}

function AppFrame({ intent, hidden }: { intent: Intent; hidden: boolean }) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ ticket: string } | "loading" | "unavailable">("loading");

  useEffect(() => {
    let cancelled = false;
    setState("loading");
    void ticketFor(intent).then((ticket) => {
      if (!cancelled) setState(ticket ? { ticket } : "unavailable");
    });
    return () => {
      cancelled = true;
    };
    // `attempt` is the reload button.
  }, [intent, attempt]);

  return (
    <section className="flex min-h-0 flex-1 flex-col" hidden={hidden} aria-label={intent.title}>
      <div className="flex items-center gap-2 border-b px-3 py-1.5 text-xs text-muted-foreground">
        <span>{intent.product === "report" ? "Reporting" : "Application"}</span>
        <span className="flex-1" />
        <Button size="sm" variant="ghost" onClick={() => setAttempt((n) => n + 1)}>
          Reload
        </Button>
      </div>
      {state === "loading" && <p className="p-4 text-sm text-muted-foreground">Opening…</p>}
      {state === "unavailable" && (
        <p className="p-4 text-sm text-muted-foreground">This page is not available to you, or it no longer exists.</p>
      )}
      {typeof state === "object" && (
        <iframe
          key={state.ticket}
          title={intent.title}
          src={`${BASE}/open/${state.ticket}`}
          referrerPolicy="no-referrer"
          className="min-h-0 w-full flex-1 border-0 bg-white"
        />
      )}
    </section>
  );
}

function Workspace() {
  const { pages, active, close, show, hide, visible } = useWorkspace();
  if (pages.length === 0) return null;
  return (
    <aside
      className="fixed inset-y-0 right-0 z-40 flex flex-col border-l bg-background"
      style={{ width: PANEL_WIDTH }}
      hidden={!visible}
      aria-label="Opened pages"
      data-appwithai="workspace"
    >
      <div className="flex items-center gap-1 overflow-x-auto border-b px-2 py-1.5" role="tablist">
        {pages.map((page) => {
          const key = intentKey(page);
          return (
            <div key={key} className="flex items-center rounded-md data-[active=true]:bg-muted" data-active={key === active}>
              <button
                type="button"
                role="tab"
                aria-selected={key === active}
                className="max-w-48 truncate px-2 py-1 text-sm"
                onClick={() => show(key)}
              >
                {page.title}
              </button>
              <button
                type="button"
                className="px-1.5 text-muted-foreground hover:text-foreground"
                aria-label={`Close ${page.title}`}
                onClick={() => close(key)}
              >
                ×
              </button>
            </div>
          );
        })}
        <span className="flex-1" />
        <Button size="sm" variant="ghost" onClick={hide}>
          Hide
        </Button>
      </div>
      {pages.map((page) => {
        const key = intentKey(page);
        return <AppFrame key={key} intent={page} hidden={key !== active} />;
      })}
    </aside>
  );
}
