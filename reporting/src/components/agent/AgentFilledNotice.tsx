import { Sparkles } from "lucide-react";

/**
 * What an agent or the voice put into the form, said beside it so the person reads it before
 * pressing Save. The form is filled, not saved.
 */
export function AgentFilledNotice({ fields, onDismiss }: { fields: string[]; onDismiss: () => void }) {
  if (fields.length === 0) return null;
  return (
    <div
      role="status"
      data-testid="agent-filled-notice"
      className="flex items-center gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-900"
    >
      <Sparkles className="h-4 w-4 shrink-0" />
      <span>
        Filled in for you: <strong>{fields.map((f) => f.replace(/_/g, " ")).join(", ")}</strong>. Check
        it, then press Save. Nothing is saved yet.
      </span>
      <button type="button" className="ml-auto underline" onClick={onDismiss}>
        Dismiss
      </button>
    </div>
  );
}
