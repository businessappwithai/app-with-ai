import { AgentFilledNotice } from "@/components/agent/AgentFilledNotice";
import { VoiceFormCopilot } from "@/components/agent/VoiceFormCopilot";
import { type FormAdapter, useAgentForm } from "@/hooks/useAgentForm";

/**
 * Makes the form it is rendered in fillable by an agent (WebMCP) and by voice, for as long as it
 * is on screen. Mount it inside the form (a dialog's content, the editor's toolbar) so the tool
 * exists only while the form does.
 *
 * It renders nothing for a caller who may not use the capability.
 *
 * `notice` places the "filled in for you" line: `inline` beside the microphone, `none` when the
 * form shows it elsewhere.
 */
export function AgentFormPanel({
  capability,
  adapter,
  requestSave,
  notice = "inline",
}: {
  capability: string;
  adapter: FormAdapter;
  requestSave?: () => void;
  notice?: "inline" | "none";
}) {
  const form = useAgentForm(capability, adapter);
  if (!form.available) return null;
  return (
    <div className="space-y-2">
      <VoiceFormCopilot interpret={form.interpret} fill={form.fill} requestSave={requestSave} />
      {notice === "inline" && <AgentFilledNotice fields={form.changed} onDismiss={form.clearChanged} />}
    </div>
  );
}
