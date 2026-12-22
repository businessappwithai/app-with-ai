import { useEffect, useRef, useState, type ReactNode } from "react";
import type { RemoteAgentStore } from "@lap/agent-domain";
import {
  changedValues, loadEditForm, saveEdit, spokenValue, takesSpeech,
  type EditField, type EditForm, type EditScope, type EditTarget, type FieldValue,
} from "../platform/editRecord.js";
import { startVoiceCapture, stopSpeaking, voiceInputSupported, type VoiceCapture } from "../platform/voice.js";
import { MicIcon } from "./Icons.js";
import { display } from "../copilot/a2ui.js";

export interface EditRecordProps {
  remote: RemoteAgentStore;
  scope: EditScope;
  target: EditTarget;
  /** Whether this agent may save (it grants `appwithai:write`); without it the form is read-only. */
  canSave: boolean;
  online: boolean;
  onSaved: (target: EditTarget) => void;
  onCancel: () => void;
}

type Phase =
  | { kind: "loading" }
  | { kind: "failed"; message: string }
  | { kind: "ready"; form: EditForm };

/**
 * ADR-0017 — one record's edit form, laid out from the Application Dictionary.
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

  useEffect(() => {
    let live = true;
    setPhase({ kind: "loading" });
    setProblem(undefined);
    loadEditForm(remote, scope, target).then((result) => {
      if (!live) return;
      if (!result.ok) {
        setPhase({ kind: "failed", message: result.error.message });
        return;
      }
      setDraft(Object.fromEntries(result.value.fields.map((f) => [f.label, f.value])));
      setPhase({ kind: "ready", form: result.value });
    }, () => { if (live) setPhase({ kind: "failed", message: "The form could not be opened." }); });
    return () => { live = false; };
  }, [remote, scope.tenantId, scope.agentId, target.entity, target.id]);

  // A capture outlives nothing: closing the form stops listening.
  useEffect(() => () => capture.current?.stop(), []);

  if (phase.kind === "loading") return <p className="empty" data-test="edit-loading">Opening the form…</p>;
  if (phase.kind === "failed") {
    return <p className="error" role="alert" data-test="edit-problem">{phase.message}</p>;
  }
  const form = phase.form;
  const changes = changedValues(form, draft);
  const changed = Object.keys(changes).length;
  const blockedBecause = !canSave ? "This assistant is not allowed to change records."
    : !online ? "You are offline. Changes are saved to the application, so connect to save them."
    : undefined;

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
    setSaving(true);
    setProblem(undefined);
    const result = await saveEdit(remote, scope, form, changes);
    setSaving(false);
    if (!result.ok) {
      setProblem(result.error.kind === "conflict"
        ? `${result.error.message} Close this form and open the record again to see their changes.`
        : result.error.message);
      return;
    }
    onSaved({ entity: form.entity, id: form.id, ...(result.value.title === undefined ? {} : { title: result.value.title }) });
  };

  return (
    <form className="edit" data-test="edit-form" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <p className="edit__title">{form.entity} {form.title ?? ""}</p>
      {form.fields.length === 0
        ? <p className="empty">There is nothing on this record you may change.</p>
        : form.fields.map((field) => (
          <FieldInput
            key={field.label} field={field} value={draft[field.label] ?? null}
            disabled={saving || blockedBecause !== undefined}
            listening={listeningTo === field.label}
            onChange={(v) => set(field.label, v)}
            onListen={takesSpeech(field) ? () => listen(field) : undefined}
          />
        ))}
      {form.fixed.length > 0 ? (
        <details className="edit__fixed">
          <summary>Not changed here ({form.fixed.length})</summary>
          <dl>
            {form.fixed.map((f) => (
              <div key={f.label}><dt>{f.label}</dt><dd>{shown(f.value)}</dd></div>
            ))}
          </dl>
        </details>
      ) : null}
      {blockedBecause !== undefined ? <p className="notice" data-test="edit-blocked">{blockedBecause}</p> : null}
      {problem !== undefined ? <p className="error" role="alert" data-test="edit-problem">{problem}</p> : null}
      <div className="edit__actions">
        <button type="button" className="btn" onClick={onCancel} disabled={saving}>Cancel</button>
        <button
          type="submit" className="btn btn--primary" data-test="edit-save"
          disabled={saving || changed === 0 || blockedBecause !== undefined}
        >
          {saving ? "Saving…" : changed === 0 ? "Save" : `Save ${changed} ${changed === 1 ? "change" : "changes"}`}
        </button>
      </div>
    </form>
  );
}

function FieldInput({ field, value, disabled, listening, onChange, onListen }: {
  field: EditField;
  value: FieldValue;
  disabled: boolean;
  listening: boolean;
  onChange: (v: FieldValue) => void;
  onListen: (() => void) | undefined;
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
          {field.required === true ? null : <option value="">—</option>}
          {(field.options ?? []).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>
      );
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
      input = <input {...common} type="text" value={text} onChange={(e) => onChange(e.target.value)} />;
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

function shown(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—";
  return display(value);
}
