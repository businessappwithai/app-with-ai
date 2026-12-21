import { Loader2, Mic, Square } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { useTTS } from "@/hooks/useTTS";
import type { FillResult, Interpretation } from "@/hooks/useAgentForm";
import { useVoiceRecording } from "@/hooks/useVoiceRecording";

/**
 * A microphone for a form. What is said goes to the form's own capability, through the server:
 * speech → transcript → `/interpret` (a patch in the shape of the capability's input, names
 * resolved to ids by search) → the form's setters, and what was understood is read back.
 *
 * Nothing is saved by speaking a value. Only a spoken "save" or the form's own Save button does
 * that, and only where the form passes `requestSave`. Destructive actions are not offered here:
 * the capabilities a form can fill are the ones that create or change.
 *
 * Speaking while the read-back plays stops it and starts listening.
 */

const SAVE_PHRASE = /^(?:ok(?:ay)?,?\s+|yes,?\s+|please\s+)?save(?:\s+(?:it|this|that|the form))?[.!]?$/i;

interface Props {
  interpret: (utterance: string) => Promise<Interpretation>;
  fill: (patch: Record<string, unknown>) => Promise<FillResult>;
  /** The form's own Save, pressed as a person would. Omit to make "save" a spoken no-op. */
  requestSave?: () => void;
  /** Say what was understood aloud as well as showing it. */
  speakBack?: boolean;
}

export function VoiceFormCopilot({ interpret, fill, requestSave, speakBack = true }: Props) {
  const tts = useTTS();
  const [status, setStatus] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const say = useCallback(
    (text: string) => {
      setStatus(text);
      if (speakBack && text) void tts.speak(text);
    },
    [speakBack, tts]
  );

  const onTranscription = useCallback(
    async (text: string) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      try {
        if (SAVE_PHRASE.test(text.trim())) {
          if (requestSave) {
            say("Saving.");
            requestSave();
          } else {
            say("There is nothing to save here.");
          }
          return;
        }
        const understood = await interpret(text);
        if (Object.keys(understood.patch).length > 0) await fill(understood.patch);
        say(understood.spoken);
      } catch (error) {
        const unavailable = (error as { code?: string }).code === "AI_UNAVAILABLE";
        say(
          unavailable
            ? "Voice filling is not available: no language model is reachable."
            : error instanceof Error
              ? error.message
              : "That did not work."
        );
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    },
    [fill, interpret, requestSave, say]
  );

  const voice = useVoiceRecording({ onTranscription, onError: (message) => setStatus(message) });

  if (voice.mode === "unavailable") return null;

  const listening = voice.isRecording;
  return (
    <div className="flex items-center gap-2" data-testid="voice-form-copilot">
      <Button
        type="button"
        variant={listening ? "destructive" : "outline"}
        size="sm"
        disabled={busy || voice.isTranscribing}
        aria-pressed={listening}
        aria-label={listening ? "Stop listening" : "Fill this form by voice"}
        onClick={() => {
          if (listening) {
            voice.stopAndTranscribe();
          } else {
            tts.stop();
            void voice.startRecording();
          }
        }}
      >
        {busy || voice.isTranscribing ? (
          <Loader2 className="h-4 w-4 animate-spin" />
        ) : listening ? (
          <Square className="h-4 w-4" />
        ) : (
          <Mic className="h-4 w-4" />
        )}
        <span className="ml-2">{listening ? "Stop" : "Speak"}</span>
      </Button>
      <span className="text-sm text-muted-foreground" role="status" aria-live="polite" data-testid="voice-form-status">
        {listening ? voice.interimText || "Listening…" : status}
      </span>
    </div>
  );
}
