import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { registerFormTool, textResult, toolNameFor } from "@/lib/agent/webmcp";

/**
 * How a form lets an agent or a voice fill it, in one hook.
 *
 * The form supplies an adapter over **its own state**: `read` returns the values the capability's
 * fields hold now, and `set` is the form's own setter for one field. Never write to DOM inputs
 * from here: React state would be stale and Save would store the old value.
 *
 * What may be filled is decided on the server, for this caller, by `/api/agent/forms/:name/check`,
 * which asks the capability's own schema. A caller without the capability gets no tool and no
 * voice (`available` stays false). The tool fills and stops: the person presses Save.
 */

export type FormValues = Record<string, unknown>;

export interface FormAdapter {
  /** The capability fields this form shows, and so the only ones it may be given. */
  fields: readonly string[];
  read: () => FormValues;
  set: (field: string, value: unknown) => void;
}

export interface FillRejection {
  field: string;
  code: string;
  message: string;
}

export interface FillResult {
  filled: string[];
  errors: FillRejection[];
  missing: string[];
  /** The form is filled, not saved. */
  awaiting: "user-save";
}

export interface Interpretation {
  patch: FormValues;
  rejected: FillRejection[];
  missing: string[];
  question: string | null;
  spoken: string;
}

interface Description {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

async function post<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = (await response.json()) as {
    success?: boolean;
    data?: T;
    error?: { message?: string; code?: string };
  };
  if (!response.ok || !payload.success || payload.data === undefined) {
    throw Object.assign(new Error(payload.error?.message ?? `Request failed (${response.status})`), {
      code: payload.error?.code,
      status: response.status,
    });
  }
  return payload.data;
}

export function useAgentForm(capabilityName: string, adapter: FormAdapter) {
  const adapterRef = useRef(adapter);
  adapterRef.current = adapter;
  const [description, setDescription] = useState<Description | null>(null);
  const [changed, setChanged] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    setDescription(null);
    fetch(`/api/agent/schema/${encodeURIComponent(capabilityName)}`)
      .then(async (response) => {
        if (!response.ok) return null;
        return ((await response.json()) as { data?: Description }).data ?? null;
      })
      .then((found) => {
        if (!cancelled) setDescription(found);
      })
      .catch(() => {
        if (!cancelled) setDescription(null);
      });
    return () => {
      cancelled = true;
    };
  }, [capabilityName]);

  const fill = useCallback(
    async (patch: FormValues): Promise<FillResult> => {
      const checked = await post<{
        accepted: FormValues;
        rejected: FillRejection[];
        missing: string[];
      }>(`/api/agent/forms/${encodeURIComponent(capabilityName)}/check`, {
        values: adapterRef.current.read(),
        patch,
        fields: adapterRef.current.fields,
      });
      const filled = Object.keys(checked.accepted);
      for (const [field, value] of Object.entries(checked.accepted)) {
        adapterRef.current.set(field, value);
      }
      if (filled.length > 0) setChanged((previous) => [...new Set([...previous, ...filled])]);
      return { filled, errors: checked.rejected, missing: checked.missing, awaiting: "user-save" };
    },
    [capabilityName]
  );

  const interpret = useCallback(
    (utterance: string) =>
      post<Interpretation>(`/api/agent/forms/${encodeURIComponent(capabilityName)}/interpret`, {
        values: adapterRef.current.read(),
        utterance,
        fields: adapterRef.current.fields,
      }),
    [capabilityName]
  );

  // The WebMCP tool, offered while the form is on screen and the caller may use the capability.
  useEffect(() => {
    if (!description) return;
    return registerFormTool({
      name: toolNameFor(capabilityName),
      description: `${description.description} This fills the form on screen and stops; the person presses Save.`,
      inputSchema: description.inputSchema,
      execute: async (input) => {
        try {
          return textResult(await fill(input));
        } catch (error) {
          return textResult({ error: error instanceof Error ? error.message : "Could not fill the form" }, true);
        }
      },
    });
  }, [capabilityName, description, fill]);

  const clearChanged = useCallback(() => setChanged([]), []);
  const isChanged = useCallback((field: string) => changed.includes(field), [changed]);

  return useMemo(
    () => ({ available: description !== null, title: description?.title ?? null, fill, interpret, changed, isChanged, clearChanged }),
    [description, fill, interpret, changed, isChanged, clearChanged]
  );
}
