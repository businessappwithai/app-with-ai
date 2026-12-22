import { useEffect, useRef, useState, type ReactNode } from "react";
import type { RemoteAgentStore, Result } from "@lap/agent-domain";
import {
  changedValues, createRecord, findReferences, loadEditForm, loadNewForm, missingFields, newValues, saveEdit,
  spokenValue, takesSpeech,
  type Choices, type EditField, type EditForm, type EditScope, type EditTarget, type FieldValue, type NewForm,
} from "../platform/editRecord.js";
import { startVoiceCapture, stopSpeaking, voiceInputSupported, type VoiceCapture } from "../platform/voice.js";
import { MicIcon } from "./Icons.js";
import { display } from "../copilot/a2ui.js";

export interface EditRecordProps {
  remote: RemoteAgentStore;
  scope: EditScope;
  /** The record to edit, or — with no id — the type to add one to (ADR-0018). */
  target: EditTarget | { entity: string };
  /** Whether this agent may save (it grants `appwithai:write`); without it the form is read-only. */
  canSave: boolean;
  online: boolean;
  onSaved: (target: EditTarget) => void;
  onCancel: () => void;
}

type Phase =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | { kind: "ready"; form: EditForm | NewForm };

/** Why nothing can be saved from here now, or undefined. The same for a form and an action button. */
export function writeBlocked(canSave: boolean, online: boolean): string | undefined {
  return !canSave ? "This assistant is not allowed to change records."
    : !online ? "You are offline. Changes are saved to the application, so connect to save them."
    : undefined;
}

/**
 * ADR-0017, ADR-0018 — one record's form, to change it or to add one, laid out from the
 * Application Dictionary.
 *
 * The fields are the ones the application lets this person change; the rest are listed beneath as
 * they stand. Each field that takes words, a number or a choice has a microphone: what the person
 * says goes into that field (`spokenValue`), never to the agent. Save sends only what changed, as
 * the person, against the version the form was read at; the application's refusal is shown beside
 * the form, in its words, and the form stays filled in.
 */
export function EditRecord({ remote, scope, target, canSave, online, onSaved, onCancel }: EditRecordProps): ReactNode {
  const [phase, setPhase] = useState<Phase>({ kind: "loading" });
  const [draft, setDraft] = useState<Record<string, FieldValue>>({});
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [listeningTo, setListeningTo] = useState<string | undefined>(undefined);
  const capture = useRef<VoiceCapture | undefined>(undefined);

  const recordId = "id" in target ? target.id : undefined;
  useEffect(() => {
    let live = true;
    setPhase({ kind: "loading" });
    setProblem(undefined);
    const load: Promise<Result<EditForm | NewForm>> = recordId === undefined
      ? loadNewForm(remote, scope, target.entity)
      : loadEditForm(remote, scope, { entity: target.entity, id: recordId });
    load.then((result) => {
      if (!live) return;
      if (!result.ok) {
        setPhase({ kind: "failed", message: result.error.message });
        return;
      }
      setDraft(Object.fromEntries(result.value.fields.map((f) => [f.label, f.value])));
      setPhase({ kind: "ready", form: result.value });
    }, () => { if (live) setPhase({ kind: "failed", message: "The form could not be opened." }); });
    return () => { live = false; };
  }, [remote, scope.tenantId, scope.agentId, target.entity, recordId]);

  // A capture outlives nothing: closing the form stops listening.
  useEffect(() => () => capture.current?.stop(), []);

  if (phase.kind === "loading") return <p className="empty" data-test="edit-loading">Opening the form…</p>;
  if (phase.kind === "failed") {
    return <p className="error" role="alert" data-test="edit-problem">{phase.message}</p>;
  }
  const form = phase.form;
  const adding = !("id" in form);
  const changes = "id" in form ? changedValues(form, draft) : newValues(form, draft);
  const fixed = "id" in form ? form.fixed : [];
  const changed = Object.keys(changes).length;
  const blockedBecause = writeBlocked(canSave, online);

  const set = (label: string, value: FieldValue): void => {
    setDraft((d) => ({ ...d, [label]: value }));
    setProblem(undefined);
  };

  const listen = (field: EditField): void => {
    if (capture.current !== undefined) {
      capture.current.stop();
      capture.current = undefined;
      const was = listeningTo;
      setListeningTo(undefined);
      if (was === field.label) return;
    }
    if (!voiceInputSupported()) {
      setProblem("This device's browser has no speech recognition.");
      return;
    }
    stopSpeaking();
    const before = draft[field.label] ?? null;
    setListeningTo(field.label);
    capture.current = startVoiceCapture({
      onPartial: (said) => set(field.label, spokenValue(field, before, said)),
      onFinal: async (said) => {
        set(field.label, spokenValue(field, before, said));
        capture.current = undefined;
        setListeningTo(undefined);
      },
      onError: (message) => {
        capture.current = undefined;
        setListeningTo(undefined);
        setProblem(message);
      },
      onEnd: () => {
        capture.current = undefined;
        setListeningTo(undefined);
      },
    });
  };

  const save = async (): Promise<void> => {
    if (blockedBecause !== undefined || changed === 0) return;
    const missing = "id" in form ? [] : missingFields(form, draft);
    if (missing.length > 0) {
      setProblem(`Still needed: ${missing.join(", ")}.`);
      return;
    }
    setSaving(true);
    setProblem(undefined);
    const result: Result<{ id?: string; title?: string }> = "id" in form
      ? await saveEdit(remote, scope, form, changes) : await createRecord(remote, scope, form, changes);
    setSaving(false);
    if (!result.ok) {
      setProblem(result.error.kind === "conflict"
        ? `${result.error.message} Close this form and open the record again to see their changes.`
        : result.error.message);
      return;
    }
    const id = "id" in form ? form.id : result.value.id;
    if (id === undefined) return;
    onSaved({ entity: form.entity, id, ...(result.value.title === undefined ? {} : { title: result.value.title }) });
  };

  return (
    <form className="edit" data-test="edit-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <p className="edit__title">{adding ? `New ${form.entity}` : `${form.entity} ${"title" in form ? form.title ?? "" : ""}`}</p>
      {form.fields.length === 0
        ? <p className="empty">{adding ? "This record type has no field to fill in here." : "There is nothing on this record you may change."}</p>
        : form.fields.map((field) => (
          <FieldInput
            key={field.label} field={field} value={draft[field.label] ?? null}
            disabled={saving || blockedBecause !== undefined}
            listening={listeningTo === field.label}
            onChange={(v) => set(field.label, v)}
            find={(search) => findReferences(remote, scope, form.entity, field.label, search)}
            onListen={takesSpeech(field) ? () => listen(field) : undefined}
          />
        ))}
      {fixed.length > 0 ? (
        <details className="edit__fixed">
          <summary>Not changed here ({fixed.length})</summary>
          <dl>
            {fixed.map((f) => (
              <div key={f.label}><dt>{f.label}</dt><dd>{shown(f.value)}</dd></div>
            ))}
          </dl>
        </details>
      ) : null}
      <div className="edit__foot">
      {blockedBecause !== undefined ? <p className="notice" data-test="edit-blocked">{blockedBecause}</p> : null}
      {problem !== undefined ? <p className="error" role="alert" data-test="edit-problem">{problem}</p> : null}
      <div className="edit__actions">
        <button type="button" className="btn" onClick={onCancel} disabled={saving}>Cancel</button>
        <button
          type="submit" className="btn btn--primary" data-test="edit-save"
          disabled={saving || changed === 0 || blockedBecause !== undefined}
        >
          {saving ? "Saving…" : adding ? `Add ${form.entity}` : changed === 0 ? "Save" : `Save ${changed} ${changed === 1 ? "change" : "changes"}`}
        </button>
      </div>
      </div>
    </form>
  );
}

function FieldInput({ field, value, disabled, listening, onChange, onListen, find }: {
  field: EditField;
  value: FieldValue;
  disabled: boolean;
  listening: boolean;
  onChange: (v: FieldValue) => void;
  onListen: (() => void) | undefined;
  find: (search: string) => Promise<Result<Choices>>;
}): ReactNode {
  const id = `edit-${field.label.replace(/[^A-Za-z0-9]+/g, "-")}`;
  const text = typeof value === "string" ? value : "";
  const common = { id, disabled, "aria-describedby": field.help === undefined ? undefined : `${id}-help` };
  let input: ReactNode;
  switch (field.kind) {
    case "yesno":
      input = <input {...common} type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} />;
      break;
    case "choice":
      input = (
        <select {...common} value={text} onChange={(e) => onChange(e.target.value === "" ? null : e.target.value)}>
          {/* A required choice nobody has made yet must read as unmade, not as its first option. */}
          {field.required === true && text !== "" ? null : <option value="">{field.required === true ? "Choose…" : "—"}</option>}
          {(field.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
      break;
    case "reference":
      input = <ReferenceInput id={id} field={field} value={text} disabled={disabled} onChange={onChange} find={find} />;
      break;
    case "long-text":
      input = <textarea {...common} rows={3} value={text} onChange={(e) => onChange(e.target.value)} />;
      break;
    case "number":
      input = <input {...common} type="text" inputMode="decimal" value={text} onChange={(e) => onChange(e.target.value)} />;
      break;
    case "date":
      input = <input {...common} type="date" value={text} onChange={(e) => onChange(e.target.value)} />;
      break;
    case "datetime":
      input = <input {...common} type="datetime-local" value={text} onChange={(e) => onChange(e.target.value)} />;
      break;
    default:
      input = (
        <input
          {...common} type={field.secret === true ? "password" : "text"} value={text}
          autoComplete={field.secret === true ? "new-password" : "off"} onChange={(e) => onChange(e.target.value)}
        />
      );
  }
  return (
    <div className={`edit__field edit__field--${field.kind}`} data-test="edit-field" data-label={field.label}>
      <label htmlFor={id}>{field.label}{field.required === true ? <span aria-hidden="true"> *</span> : null}</label>
      <div className="edit__control">
        {input}
        {onListen === undefined ? null : (
          <button
            type="button" className="edit__mic" onClick={onListen} disabled={disabled}
            aria-label={listening ? `Stop listening for ${field.label}` : `Speak ${field.label}`}
            aria-pressed={listening} data-listening={listening ? "true" : "false"} data-test="edit-mic"
          >
            <MicIcon size={18} />
          </button>
        )}
      </div>
      {listening ? <span className="edit__hint" role="status">Listening…</span> : null}
      {field.help === undefined ? null : <span className="edit__help" id={`${id}-help`}>{field.help}</span>}
    </div>
  );
}

/** How long after the last keystroke the application is asked. */
const SEARCH_PAUSE_MS = 300;

/**
 * ADR-0018 — choosing the record a reference points at: the chosen one by its display value, and a
 * list to choose another from, searched in the application as the person types.
 */
function ReferenceInput({ id, field, value, disabled, onChange, find }: {
  id: string;
  field: EditField;
  value: string;
  disabled: boolean;
  onChange: (v: FieldValue) => void;
  find: (search: string) => Promise<Result<Choices>>;
}): ReactNode {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [found, setFound] = useState<Choices | undefined>(undefined);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [chosen, setChosen] = useState(field.shown);
  const findRef = useRef(find);
  findRef.current = find;

  useEffect(() => {
    if (!open) return;
    let live = true;               // an answer to an earlier search never replaces a later one's
    const timer = setTimeout(() => {
      findRef.current(search).then((result) => {
        if (!live) return;
        setFound(result.ok ? result.value : undefined);
        setProblem(result.ok ? undefined : result.error.message);
      }, () => { if (live) setProblem("The list could not be read."); });
    }, search === "" ? 0 : SEARCH_PAUSE_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [open, search]);

  const choose = (choice: { value: string; label: string } | undefined): void => {
    setChosen(choice?.label);
    onChange(choice?.value ?? null);
    setOpen(false);
    setSearch("");
  };

  return (
    <div className="pick" data-test="pick">
      <div className="pick__row">
        <button
          id={id} type="button" className="pick__chosen" disabled={disabled} aria-expanded={open}
          data-test="pick-open" onClick={() => setOpen(!open)}
        >
          {value === "" ? "Choose…" : chosen ?? "Chosen"}
        </button>
        {value !== "" && field.required !== true ? (
          <button type="button" className="btn" disabled={disabled} aria-label={`Clear ${field.label}`} onClick={() => choose(undefined)}>Clear</button>
        ) : null}
      </div>
      {open ? (
        <div className="pick__list">
          <input
            type="text" inputMode="search" autoFocus value={search} placeholder="Search"
            aria-label={`Search ${field.label}`} data-test="pick-search" disabled={disabled}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}   // Enter searches; it never saves the form
          />
          {problem !== undefined ? <p className="error" role="alert">{problem}</p> : null}
          {found === undefined && problem === undefined ? <p className="edit__hint" role="status">Looking…</p> : null}
          {found !== undefined && found.choices.length === 0 ? <p className="edit__help">Nothing you can see matches.</p> : null}
          {(found?.choices ?? []).map((c) => (
            <button
              key={c.value} type="button" className="pick__choice" aria-pressed={c.value === value}
              data-test="pick-choice" disabled={disabled} onClick={() => choose(c)}
            >
              {c.label}
            </button>
          ))}
          {found !== undefined && found.total > found.choices.length
            ? <p className="edit__help">Showing {found.choices.length} of {found.total}. Type to narrow it down.</p> : null}
        </div>
      ) : null}
    </div>
  );
}

function shown(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  return display(value);
}
