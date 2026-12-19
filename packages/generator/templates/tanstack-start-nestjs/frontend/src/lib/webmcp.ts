/**
 * WebMCP (W3C Draft) — progressive enhancement for browser forms.
 *
 * When Chrome 149+ exposes `document.modelContext`, this module registers
 * each entity form as an agent-callable tool. The registration uses the
 * JSON Schema from `/api/bus/:entity/schema`. When the API is unavailable
 * or the browser doesn't support WebMCP, nothing happens — zero runtime cost.
 */

declare global {
  interface Document {
    modelContext?: {
      registerTool(tool: {
        name: string;
        description: string;
        inputSchema: Record<string, unknown>;
        handler: (args: Record<string, unknown>) => Promise<unknown>;
      }): void;
      unregisterTool(name: string): void;
    };
  }
}

interface WebMcpOptions {
  entity: string;
  apiBase?: string;
  onFill: (fieldName: string, value: unknown) => void;
  onSubmit: () => Promise<void>;
}

let registeredTools = new Set<string>();

export function supportsWebMcp(): boolean {
  return typeof document !== "undefined" && document.modelContext != null;
}

export async function registerFormTool(options: WebMcpOptions): Promise<string | null> {
  if (!supportsWebMcp()) return null;

  const { entity, apiBase = "/api/bus", onFill, onSubmit } = options;
  const toolName = `fill_${entity}_form`;

  try {
    const res = await fetch(`${apiBase}/${entity}/schema`);
    if (!res.ok) return null;
    const schema = await res.json();

    document.modelContext!.registerTool({
      name: toolName,
      description: `Fill and submit the ${entity} form`,
      inputSchema: schema,
      handler: async (args) => {
        for (const [field, value] of Object.entries(args)) {
          onFill(field, value);
        }
        await onSubmit();
        return { success: true };
      },
    });

    registeredTools.add(toolName);
    return toolName;
  } catch {
    return null;
  }
}

export function unregisterFormTool(entity: string): void {
  if (!supportsWebMcp()) return;
  const toolName = `fill_${entity}_form`;
  if (registeredTools.has(toolName)) {
    try {
      document.modelContext!.unregisterTool(toolName);
    } catch {
      // Browser may have already cleaned up
    }
    registeredTools.delete(toolName);
  }
}
