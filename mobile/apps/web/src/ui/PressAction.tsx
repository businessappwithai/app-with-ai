import { useState, type ReactNode } from "react";
import type { RemoteAgentStore } from "@lap/agent-domain";
import { pressAction, type EditScope, type EditTarget } from "../platform/editRecord.js";
import type { PressTarget } from "../copilot/a2ui.js";
import { writeBlocked } from "./EditRecord.js";

export interface PressActionProps {
  remote: RemoteAgentStore;
  scope: EditScope;
  target: PressTarget;
  canSave: boolean;
  online: boolean;
  onPressed: (target: EditTarget) => void;
  /** The record has moved on since the button was drawn: show it as it stands. */
  onReopen: (target: EditTarget) => void;
  onCancel: () => void;
}

/**
 * ADR-0018 — a record's action button, confirmed. A move cannot be taken back from a phone (and an
 * end state locks the record), so the tap on the card asks and this one presses. The application
 * decides: its refusal — a rule, a role, a workflow that failed — is shown in its words.
 */
export function PressAction(
  { remote, scope, target, canSave, online, onPressed, onReopen, onCancel }: PressActionProps,
): ReactNode {
  const [pressing, setPressing] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [moved, setMoved] = useState(false);
  const blockedBecause = writeBlocked(canSave, online);
  const record = { entity: target.entity, id: target.id, ...(target.title === undefined ? {} : { title: target.title }) };

  const press = async (): Promise<void> => {
    setPressing(true);
    setProblem(undefined);
    const result = await pressAction(remote, scope, target);
    setPressing(false);
    if (result.ok) {
      onPressed(result.value);
      return;
    }
    setMoved(result.error.kind === "conflict");
    setProblem(result.error.message);
  };

  return (
    <div className="edit" data-test="press">
      <p className="edit__title">{target.label}: {target.entity} {target.title ?? ""}</p>
      <p>The application moves this record and runs what follows from it. This is done as you.</p>
      {blockedBecause !== undefined ? <p className="notice" data-test="press-blocked">{blockedBecause}</p> : null}
      {problem !== undefined ? <p className="error" role="alert" data-test="press-problem">{problem}</p> : null}
      <div className="edit__actions">
        <button type="button" className="btn" onClick={onCancel} disabled={pressing}>Cancel</button>
        {moved ? (
          <button type="button" className="btn btn--primary" data-test="press-reopen" onClick={() => onReopen(record)}>
            Open it again
          </button>
        ) : (
          <button
            type="button" className="btn btn--primary" data-test="press-confirm"
            disabled={pressing || blockedBecause !== undefined} onClick={() => { void press(); }}
          >
            {pressing ? "Working…" : target.label}
          </button>
        )}
      </div>
    </div>
  );
}
