import { useEffect, useState, type ReactNode } from "react";
import type { RemoteAgentStore } from "@lap/agent-domain";
import type { EditScope, EditTarget } from "../platform/editRecord.js";
import {
  MAX_NOTE, findRecipients, finishReceived, sendRecord, type Recipient, type Recipients,
} from "../platform/sendRecord.js";
import { writeBlocked } from "./EditRecord.js";

interface SheetProps {
  remote: RemoteAgentStore;
  scope: EditScope;
  target: EditTarget;
  canSave: boolean;
  online: boolean;
  onCancel: () => void;
}

/** How long after the last keystroke the application is asked. */
const SEARCH_PAUSE_MS = 300;

/**
 * ADR-0021 — sending a record: one role or one person who may open it, chosen from the
 * application's own list, and a note. It lands on their Pending list and gives nobody access.
 */
export function SendRecord({ remote, scope, target, canSave, online, onCancel }: SheetProps): ReactNode {
  const [search, setSearch] = useState("");
  const [found, setFound] = useState<Recipients | undefined>(undefined);
  const [to, setTo] = useState<Recipient | undefined>(undefined);
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [sentTo, setSentTo] = useState<string | undefined>(undefined);
  const blockedBecause = writeBlocked(canSave, online);
  const blocked = blockedBecause !== undefined;
  const { entity, id } = target;

  useEffect(() => {
    if (blocked) return;
    let live = true;               // an answer to an earlier search never replaces a later one's
    const timer = setTimeout(() => {
      findRecipients(remote, scope, { entity, id }, search).then((result) => {
        if (!live) return;
        setFound(result.ok ? result.value : undefined);
        setProblem(result.ok ? undefined : result.error.message);
      }, () => { if (live) setProblem("The list could not be read."); });
    }, search === "" ? 0 : SEARCH_PAUSE_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [remote, scope.tenantId, scope.agentId, entity, id, search, blocked]);

  const send = async (): Promise<void> => {
    if (to === undefined || blocked) return;
    setSending(true);
    setProblem(undefined);
    const result = await sendRecord(remote, scope, target, to, note);
    setSending(false);
    if (result.ok) setSentTo(result.value);
    else setProblem(result.error.message);
  };

  const name = `${entity} ${target.title ?? ""}`.trim();
  if (sentTo !== undefined) {
    return (
      <div className="edit" data-test="send">
        <p className="edit__title" role="status" data-test="send-sent">{name} is on the Pending list of {sentTo}.</p>
        <div className="edit__actions">
          <button type="button" className="btn btn--primary" onClick={onCancel}>Close</button>
        </div>
      </div>
    );
  }

  const choice = (r: Recipient, detail: string): ReactNode => {
    const chosen = to?.kind === r.kind && (r.kind === "role" ? to.kind === "role" && to.key === r.key : to.kind === "person" && to.id === r.id);
    return (
      <button
        key={r.kind === "role" ? `role-${r.key}` : r.id} type="button" className="pick__choice" aria-pressed={chosen}
        data-test="send-choice" disabled={sending} onClick={() => setTo(r)}
      >
        {r.name}{detail === "" ? null : <span className="pick__detail">{detail}</span>}
      </button>
    );
  };
  const nobody = found !== undefined && found.roles.length === 0 && found.people.length === 0;

  return (
    <form className="edit" data-test="send" onSubmit={(e) => { e.preventDefault(); void send(); }}>
      <p className="edit__title">Send {name}</p>
      <p className="edit__help">It goes on their Pending list. Only people and roles who may open it are listed.</p>
      {blocked ? null : (
        <div className="edit__control">
          <div className="pick pick__list">
            <input
              type="text" inputMode="search" value={search} placeholder="Search roles and people"
              aria-label="Search roles and people" data-test="send-search" disabled={sending}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}   // Enter searches; it never sends
            />
            <div className="pick__scroll">
              {found === undefined && problem === undefined ? <p className="edit__hint" role="status">Looking…</p> : null}
              {nobody ? <p className="edit__help">Nobody who may open this record matches.</p> : null}
              {found !== undefined && found.roles.length > 0 ? <p className="pick__group">Roles</p> : null}
              {found?.roles.map((r) => choice({ kind: "role", key: r.key, name: r.name },
                r.people === undefined ? "" : `${r.people} ${r.people === 1 ? "person" : "people"}`))}
              {found !== undefined && found.people.length > 0 ? <p className="pick__group">People</p> : null}
              {found?.people.map((p) => choice({ kind: "person", id: p.id, name: p.name }, p.roles.join(", ")))}
              {found?.more === true ? <p className="edit__help">More people match. Type to narrow it down.</p> : null}
            </div>
          </div>
        </div>
      )}
      <div className="edit__field">
        <label htmlFor="send-note">Note</label>
        <div className="edit__control">
          <textarea
            id="send-note" rows={3} maxLength={MAX_NOTE} value={note} disabled={sending || blocked}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
      </div>
      <div className="edit__foot">
        {blocked ? <p className="notice" data-test="send-blocked">{blockedBecause}</p> : null}
        {problem !== undefined ? <p className="error" role="alert" data-test="send-problem">{problem}</p> : null}
        <div className="edit__actions">
          <button type="button" className="btn" onClick={onCancel} disabled={sending}>Cancel</button>
          <button
            type="submit" className="btn btn--primary" data-test="send-confirm"
            disabled={sending || to === undefined || blocked}
          >
            {sending ? "Sending…" : to === undefined ? "Send" : `Send to ${to.name}`}
          </button>
        </div>
      </div>
    </form>
  );
}

/**
 * ADR-0021 — a record sent to this person has been dealt with. It asks first, because a record sent
 * to a role leaves everybody's Pending list with the first who says so.
 */
export function FinishReceived(
  { remote, scope, target, canSave, online, onCancel, onDone }: SheetProps & { onDone: (target: EditTarget) => void },
): ReactNode {
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const blockedBecause = writeBlocked(canSave, online);

  const finish = async (): Promise<void> => {
    setWorking(true);
    setProblem(undefined);
    const result = await finishReceived(remote, scope, target);
    setWorking(false);
    if (result.ok) onDone(result.value);
    else setProblem(result.error.message);
  };

  return (
    <div className="edit" data-test="done">
      <p className="edit__title">{target.entity} {target.title ?? ""}</p>
      <p>What was sent to you leaves your Pending list. If it was sent to your role, it leaves everyone's.</p>
      {blockedBecause !== undefined ? <p className="notice" data-test="done-blocked">{blockedBecause}</p> : null}
      {problem !== undefined ? <p className="error" role="alert" data-test="done-problem">{problem}</p> : null}
      <div className="edit__actions">
        <button type="button" className="btn" onClick={onCancel} disabled={working}>Cancel</button>
        <button
          type="button" className="btn btn--primary" data-test="done-confirm"
          disabled={working || blockedBecause !== undefined} onClick={() => { void finish(); }}
        >
          {working ? "Working…" : "Mark as done"}
        </button>
      </div>
    </div>
  );
}
