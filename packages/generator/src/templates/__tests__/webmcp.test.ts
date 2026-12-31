/**
 * Regression: in Chrome 159 every page with a form threw behind the screen.
 *
 * The form was offered to the browser's agent with `handler`, which WebMCP does not have, and the
 * promise that refused it was not awaited. Found by the generated browser suite in CI.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import { registerFormTool } from "../../../templates/tanstack-start-nestjs/frontend/src/lib/webmcp";

interface Tool {
  name: string;
  execute?: (args: Record<string, unknown>) => Promise<unknown>;
}

/** `document.modelContext` as the browser has it: no `execute`, no tool. */
function browser(tools: Map<string, Tool>) {
  Object.defineProperty(document, "modelContext", {
    configurable: true,
    value: {
      registerTool: async (tool: Tool, options?: { signal?: AbortSignal }) => {
        if (typeof tool.execute !== "function")
          throw new TypeError("Required member is undefined.");
        if (tools.has(tool.name)) throw new Error("InvalidStateError");
        tools.set(tool.name, tool);
        options?.signal?.addEventListener("abort", () => tools.delete(tool.name));
      },
    },
  });
  vi.stubGlobal("fetch", async () => Response.json({ type: "object" }));
}

const options = (filled: string[] = []) => ({
  entity: "booking",
  onFill: (field: string) => void filled.push(field),
  onSubmit: async () => void filled.push("(saved)"),
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, "modelContext");
});

describe("a form offered to the browser's agent", () => {
  it("is a tool that fills and saves it, until the form closes", async () => {
    const tools = new Map<string, Tool>();
    browser(tools);
    const filled: string[] = [];
    const withdraw = registerFormTool(options(filled));
    await vi.waitFor(() => expect([...tools.keys()]).toEqual(["fill_booking_form"]));
    await tools.get("fill_booking_form")?.execute?.({ notes: "hello" });
    expect(filled).toEqual(["notes", "(saved)"]);
    withdraw();
    expect(tools.size).toBe(0);
  });

  it("is not registered when the form closed first, and nothing happens without WebMCP", async () => {
    const tools = new Map<string, Tool>();
    browser(tools);
    registerFormTool(options())();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(tools.size).toBe(0);
    Reflect.deleteProperty(document, "modelContext");
    expect(() => registerFormTool(options())()).not.toThrow();
  });
});
