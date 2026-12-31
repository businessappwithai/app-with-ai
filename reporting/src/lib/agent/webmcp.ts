/**
 * WebMCP: a page offering a browser's agent a tool, the form on screen.
 *
 * This is the only module that touches `modelContext`. It is feature-detected, so a browser
 * without it loads and runs nothing extra, and MCP over HTTP (`/api/mcp`) stays the path that
 * works for every agent today. The draft's shape may change during its origin trial; when it
 * does, this file is what changes.
 *
 * Where the draft puts the object has moved between `navigator.modelContext` and
 * `document.modelContext`; both are read, the first that exists wins.
 */

export interface WebMcpTool {
  name: string;
  description: string;
  /** JSON Schema 2020-12, as `/api/agent/schema/:name` publishes it for this caller. */
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean };
  execute: (input: Record<string, unknown>) => Promise<WebMcpResult>;
}

export interface WebMcpResult {
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
}

interface ModelContextLike {
  registerTool: (tool: WebMcpTool, options?: { signal?: AbortSignal }) => unknown;
  unregisterTool?: (name: string) => void;
}

export function getModelContext(): ModelContextLike | null {
  if (typeof window === "undefined") return null;
  const candidates = [
    (navigator as unknown as { modelContext?: ModelContextLike }).modelContext,
    (document as unknown as { modelContext?: ModelContextLike }).modelContext,
  ];
  return candidates.find((c) => c && typeof c.registerTool === "function") ?? null;
}

/** `chart.create` is offered as `chart_create`, the name MCP clients are given as well. */
export function toolNameFor(capabilityName: string): string {
  return capabilityName.replace(/\./g, "_");
}

/**
 * Offer the tool until the returned function is called. Does nothing, and returns a function
 * that does nothing, where there is no `modelContext`.
 *
 * Aborting the signal is how the draft withdraws a tool; the other two are its earlier shapes.
 */
export function registerFormTool(tool: WebMcpTool): () => void {
  const context = getModelContext();
  if (!context) return () => {};
  const offered = new AbortController();
  const handle = context.registerTool(tool, { signal: offered.signal });
  // Registering answers with a promise now, and a refusal must not surface as a page error.
  if (handle instanceof Promise) handle.catch(() => {});
  return () => {
    offered.abort();
    if (handle && typeof (handle as { unregister?: unknown }).unregister === "function") {
      (handle as { unregister: () => void }).unregister();
    } else {
      context.unregisterTool?.(tool.name);
    }
  };
}

export function textResult(value: unknown, isError = false): WebMcpResult {
  return { content: [{ type: "text", text: JSON.stringify(value) }], ...(isError && { isError }) };
}
