import { memo, useCallback, useEffect, useRef, type ReactNode } from "react";
import type { ActivityMessage } from "@ag-ui/client";
import {
  A2UIProvider, A2UIRenderer, defaultTheme, initializeDefaultCatalog, injectStyles, useA2UIActions,
  type A2UIClientEventMessage,
} from "@copilotkit/a2ui-renderer";
import {
  A2UI_ACTIVITY_TYPE, A2UI_OPERATIONS_KEY, newTarget, labelForAction, pressTarget, promptForAction, recordScreen, type PressTarget,
} from "../copilot/a2ui.js";

/** What a button opens on this phone, rather than asks (ADR-0017, ADR-0018, ADR-0021). */
export type SurfaceScreen =
  | { kind: "edit" | "send" | "done"; target: { entity: string; id: string; title?: string } }
  | { kind: "new"; target: { entity: string } }
  | { kind: "press"; target: PressTarget };

/**
 * ADR-0016 — an answer's A2UI surface, drawn by CopilotKit's A2UI renderer
 * (`@copilotkit/a2ui-renderer`, the provider and renderer `createA2UIMessageRenderer` wraps).
 *
 * Mounted directly rather than through react-core's `createA2UIMessageRenderer`: that factory is
 * only exported from react-core's full `v2` entry, which also pulls in the web chat (and its KaTeX
 * fonts) that this app never shows (ADR-0008). Its action path forwards a pressed button to a
 * remote agent; here the button becomes the next question, in the words a person could type
 * (`promptForAction`). Edit and New open a form, and an action button opens its confirmation
 * (ADR-0017, ADR-0018): each is a screen the person finishes, never a turn the model sees.
 */

let initialised = false;
function ensureInitialised(): void {
  if (initialised) return;
  initializeDefaultCatalog();               // the basic catalog, in the bundle: never fetched (I-13)
  injectStyles();
  initialised = true;
}

export const SurfaceMessage = memo(function SurfaceMessage({
  message, ask, open,
}: {
  message: ActivityMessage;
  ask: (question: string, shown?: string) => void;
  open: (screen: SurfaceScreen) => void;
}): ReactNode {
  ensureInitialised();
  const askRef = useRef(ask);
  askRef.current = ask;
  const openRef = useRef(open);
  openRef.current = open;
  const onAction = useCallback((event: A2UIClientEventMessage) => {
    const action = event.userAction;
    if (action === undefined) return;
    const record = recordScreen(action);
    if (record !== undefined) return openRef.current(record);
    const added = newTarget(action);
    if (added !== undefined) return openRef.current({ kind: "new", target: added });
    const press = pressTarget(action);
    if (press !== undefined) return openRef.current({ kind: "press", target: press });
    const question = promptForAction(action);
    if (question !== undefined) askRef.current(question, labelForAction(action));
  }, []);

  const operations = message.activityType === A2UI_ACTIVITY_TYPE
    ? message.content[A2UI_OPERATIONS_KEY] : undefined;
  if (!Array.isArray(operations)) return null;
  const surfaceId = surfaceOf(operations);
  if (surfaceId === undefined) return null;
  return (
    <div className="msg msg--agent msg--surface" data-test="surface">
      <A2UIProvider onAction={onAction} theme={defaultTheme}>
        <Operations operations={operations as Record<string, unknown>[]} />
        <A2UIRenderer surfaceId={surfaceId} />
      </A2UIProvider>
    </div>
  );
});

/** Feeds a surface's operations to its provider once (a snapshot replaces, never appends). */
function Operations({ operations }: { operations: Record<string, unknown>[] }): null {
  const { processMessages } = useA2UIActions();
  const fed = useRef("");
  useEffect(() => {
    const hash = JSON.stringify(operations);
    if (hash === fed.current) return;
    fed.current = hash;
    processMessages(operations);
  }, [operations, processMessages]);
  return null;
}

function surfaceOf(operations: unknown[]): string | undefined {
  for (const op of operations) {
    const create = (op as { createSurface?: { surfaceId?: unknown } } | null)?.createSurface;
    if (typeof create?.surfaceId === "string") return create.surfaceId;
  }
  return undefined;
}
