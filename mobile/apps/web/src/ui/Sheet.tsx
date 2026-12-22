import { useEffect, useRef, type ReactNode } from "react";
import { CloseIcon } from "./Icons.js";

export interface SheetProps {
  title: string | undefined;
  open: boolean;
  onClose: () => void;
  children?: ReactNode;
}

/**
 * A bottom sheet in the shape of CopilotKit's `CopilotModal`: grip, title bar, close button.
 *
 * The sheet element stays mounted and toggles `hidden`, so assistive tech and the e2e suite see
 * one stable dialog rather than a node that comes and goes.
 */
export function Sheet({ title, open, onClose, children }: SheetProps): ReactNode {
  /**
   * A sheet only accepts dismissal once a gesture has actually landed *inside* it.
   *
   * The tap that opens a sheet is also delivered as a synthesized mouse click a few hundred
   * milliseconds later (touch emulation's tap delay), and that click lands on whatever now
   * occupies those coordinates — usually the backdrop of the sheet that just opened. Arming on a
   * pointer/key event within the sheet distinguishes "the user dismissed this" from "the opening
   * gesture echoed", with no timing assumptions.
   */
  const armed = useRef(false);
  const lastTouchAt = useRef(0);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const panelRef = useRef<HTMLDivElement>(null);
  const openRef = useRef(open);
  openRef.current = open;
  /** What had focus when the sheet opened, so closing it puts the person back where they were. */
  const returnTo = useRef<HTMLElement | null>(null);

  // A modal dialog owns focus while it is open: move it in, and give it back on close. Without
  // this a keyboard or screen-reader user opens the sheet and is left on the control behind it.
  useEffect(() => {
    if (open) {
      returnTo.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      panelRef.current?.focus({ preventScroll: true });
    } else if (returnTo.current !== null) {
      if (returnTo.current.isConnected) returnTo.current.focus({ preventScroll: true });
      returnTo.current = null;
    }
  }, [open]);

  useEffect(() => {
    if (open) armed.current = false;
  }, [open, title]);

  useEffect(() => {
    const touch = (): void => { lastTouchAt.current = Date.now(); };
    // A backdrop tap is not enough: on a tall sheet there may be no backdrop within reach of a
    // thumb, and hardware back / Escape is what people actually press.
    const key = (e: KeyboardEvent): void => {
      if (e.key === "Tab" && openRef.current) {
        trapTab(e, panelRef.current);
        return;
      }
      if (e.key !== "Escape") return;
      armed.current = true;      // a keypress is unambiguous intent
      onCloseRef.current();
    };
    document.addEventListener("touchend", touch, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("touchend", touch, true);
      document.removeEventListener("keydown", key);
    };
  }, []);

  const dismiss = (): void => {
    if (armed.current) onClose();
  };

  return (
    <div
      className="sheet"
      hidden={!open}
      data-test="sheet"
      onPointerDown={(e) => {
        // Touch devices replay every tap as compatibility mouse events a moment later. Those
        // replays land on whatever now occupies the coordinates — for a sheet that just opened,
        // its own backdrop — so they are ignored. Only a genuinely new gesture arms dismissal.
        const ghost = e.pointerType === "mouse" && Date.now() - lastTouchAt.current < 700;
        if (!ghost) armed.current = true;
      }}
      onClick={(e) => { if (e.target === e.currentTarget) dismiss(); }}
    >
      <div
        className="sheet__panel" role="dialog" aria-modal="true" aria-label={title}
        tabIndex={-1} ref={panelRef}
      >
        <div className="sheet__grip" />
        <div className="sheet__head">
          <h2 className="sheet__title">{title}</h2>
          <button
            className="icon-btn sheet__close" type="button" aria-label="Close"
            data-test="sheet-close" onClick={dismiss}
          >
            <CloseIcon />
          </button>
        </div>
        <div className="sheet__body">{children}</div>
      </div>
    </div>
  );
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), '
  + 'select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** Keeps Tab inside an open dialog: wraps at both ends and pulls stray focus back in. */
function trapTab(e: KeyboardEvent, panel: HTMLElement | null): void {
  if (panel === null) return;
  const items = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE)];
  const first = items[0];
  const last = items.at(-1);
  if (first === undefined || last === undefined) {
    e.preventDefault();
    return;
  }
  const active = document.activeElement;
  if (!panel.contains(active) || active === panel) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  } else if (e.shiftKey && active === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  }
}
