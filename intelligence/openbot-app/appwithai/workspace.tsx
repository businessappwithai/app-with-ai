/**
 * A page the assistant opened, drawn inside the conversation under the reply that opened it: the
 * application's real list or form, or the reporting platform's real report, chart or dashboard. The
 * person works in it there — edits and saves a record with the application's own checks, rules and
 * permissions, filters a report, presses a record's action buttons — without leaving the chat.
 *
 * The frame is never given an address. It asks for a ticket for the intent and loads
 * `/chat/open/<ticket>`; the server answers that with a redirect to the page, after checking the
 * person may see it. A ticket works once, so reloading means asking for another — and being checked
 * again. A card asks only once it is scrolled into view, so reopening a long conversation does not
 * open every page it ever showed.
 *
 * Expand grows the same card, where it is, to fill the conversation's whole height and width, and
 * scrolls it to the top. It is a change of size on the same element, so the page is not reloaded and
 * nothing typed into it is lost. (Not a fixed overlay over the window: OpenBot's conversation column
 * is a transformed, isolated size container, which clips and buries a fixed descendant; and moving the
 * frame anywhere else in the page reloads it.)
 */
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { BASE, type Intent, intentKey, ticketFor } from "./api";

/** The frame's height in the conversation; the person can drag it taller or shorter. */
const INLINE_HEIGHT = "min(38rem, 70vh)";

type FrameState = { ticket: string } | "waiting" | "loading" | "unavailable" | "closed";

export function InlinePage({ intent }: { intent: Intent }) {
  const card = useRef<HTMLElement>(null);
  const [state, setState] = useState<FrameState>("waiting");
  const [attempt, setAttempt] = useState(0);
  const [expanded, setExpanded] = useState(false);

  // Not before it is on screen: a conversation reopened from the sidebar redraws every card it had.
  useEffect(() => {
    if (state !== "waiting") return;
    const element = card.current;
    if (!element) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        setState("loading");
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [state]);

  // The transcript parses the tool's result on every render, so the intent is a new object each
  // time; what it names is what counts.
  const key = intentKey(intent);
  const latest = useRef(intent);
  latest.current = intent;

  useEffect(() => {
    if (state !== "loading") return;
    let cancelled = false;
    void ticketFor(latest.current).then((ticket) => {
      if (!cancelled) setState(ticket ? { ticket } : "unavailable");
    });
    return () => {
      cancelled = true;
    };
    // `attempt` is the Reload button.
  }, [key, state, attempt]);

  // Expanded: as tall as the conversation's visible area, scrolled to its top.
  const [expandedHeight, setExpandedHeight] = useState<number | null>(null);
  useEffect(() => {
    if (!expanded || !card.current) return;
    const scroller = card.current.closest<HTMLElement>('[data-slot="message-scroller-viewport"]');
    const measure = () =>
      setExpandedHeight(Math.max(320, (scroller?.clientHeight ?? window.innerHeight) - 80));
    measure();
    card.current.scrollIntoView({ block: "start" });
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [expanded]);

  useEffect(() => {
    if (!expanded) return;
    const leave = (event: KeyboardEvent) => {
      if (event.key === "Escape") setExpanded(false);
    };
    window.addEventListener("keydown", leave);
    return () => window.removeEventListener("keydown", leave);
  }, [expanded]);

  const reload = () => {
    setState("loading");
    setAttempt((n) => n + 1);
  };

  return (
    <section
      ref={card}
      aria-label={intent.title}
      data-appwithai="opened"
      data-expanded={expanded}
      className={
        expanded
          ? "my-2 flex flex-col overflow-hidden rounded-xl border bg-card shadow-lg"
          : "my-2 flex flex-col overflow-hidden rounded-xl border bg-card"
      }
      // Wider than the text column when expanded, as far as the conversation area allows.
      style={
        expanded
          ? {
              marginInline: "min(0px, calc((768px - 100cqw) / 2))",
              height: expandedHeight ?? undefined,
              scrollMarginTop: "4rem",
            }
          : undefined
      }
    >
      <header className="flex items-center gap-2 border-b px-3 py-1.5 text-sm">
        <span className="text-xs text-muted-foreground">
          {intent.product === "report" ? "Reporting" : "Application"}
        </span>
        <span className="min-w-0 flex-1 truncate font-medium">{intent.title}</span>
        {state === "closed" ? (
          <Button size="sm" variant="ghost" onClick={reload}>
            Show
          </Button>
        ) : (
          <>
            <Button size="sm" variant="ghost" onClick={reload} disabled={state === "waiting"}>
              Reload
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setExpanded((was) => !was)}>
              {expanded ? "Shrink" : "Expand"}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label={`Close ${intent.title}`}
              onClick={() => {
                setExpanded(false);
                setState("closed");
              }}
            >
              ×
            </Button>
          </>
        )}
      </header>
      {state === "closed" ? null : (
        <div
          className={expanded ? "min-h-0 flex-1" : "resize-y overflow-hidden"}
          style={expanded ? undefined : { height: INLINE_HEIGHT, minHeight: "12rem" }}
        >
          {(state === "waiting" || state === "loading") && (
            <p className="p-4 text-sm text-muted-foreground">Opening…</p>
          )}
          {state === "unavailable" && (
            <p className="p-4 text-sm text-muted-foreground">
              This page is not available to you, or it no longer exists.
            </p>
          )}
          {typeof state === "object" && (
            <iframe
              key={state.ticket}
              title={intent.title}
              src={`${BASE}/open/${state.ticket}`}
              referrerPolicy="no-referrer"
              className="h-full w-full border-0 bg-white"
            />
          )}
        </div>
      )}
    </section>
  );
}
