/**
 * WebMCP (W3C Draft) — progressive enhancement for browser forms.
 *
 * When Chrome 149+ exposes `document.modelContext`, this module registers
 * each entity form as an agent-callable tool. The registration uses the
 * JSON Schema from `/api/bus/:entity/schema`. When the API is unavailable
 * or the browser doesn't support WebMCP, nothing happens — zero runtime cost.
 *
 * A tool is `execute`d, and is withdrawn by aborting the signal it was registered with: the
 * earlier draft's `handler` and `unregisterTool` are refused by Chrome, or gone from it.
 */

declare global {
  interface Document {
    modelContext?: {
      registerTool(
        tool: {
          name: string;
          description: string;
          inputSchema: Record<string, unknown>;
          execute: (args: Record<string, unknown>) => Promise<unknown>;
        },
        options?: { signal?: AbortSignal }
      ): Promise<void> | void;
    };
  }
}

interface WebMcpOptions {
  entity: string;
  apiBase?: string;
  onFill: (fieldName: string, value: unknown) => void;
  onSubmit: () => Promise<void>;
}

export function supportsWebMcp(): boolean {
  return typeof document !== "undefined" && document.modelContext != null;
}

/** Offer the form as a tool until the returned function is called. */
export function registerFormTool(options: WebMcpOptions): () => void {
  const context = supportsWebMcp() ? document.modelContext : undefined;
  if (!context) return () => {};

  const { entity, apiBase = "/api/bus", onFill, onSubmit } = options;
  const offered = new AbortController();
  void (async () => {
    try {
      const res = await fetch(`${apiBase}/${entity}/schema`, { signal: offered.signal });
      if (!res.ok) return;
      const inputSchema = await res.json();
      // The form may have closed while the schema was on its way.
      if (offered.signal.aborted) return;
      await context.registerTool(
        {
          name: `fill_${entity}_form`,
          description: `Fill and submit the ${entity} form`,
          inputSchema,
          execute: async (args) => {
            for (const [field, value] of Object.entries(args)) {
              onFill(field, value);
            }
            await onSubmit();
            return { success: true };
          },
        },
        { signal: offered.signal }
      );
    } catch {
      // An extra for the browser's agent: the form works without it.
    }
  })();
  return () => offered.abort();
}
