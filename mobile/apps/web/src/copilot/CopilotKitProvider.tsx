import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { AbstractAgent } from "@ag-ui/client";
import { CopilotKitContext, LicenseContext } from "@copilotkit/react-core/v2/context";
import type { CopilotKitContextValue } from "@copilotkit/react-core/v2/context";
import { CopilotKitCoreReact, type ReactToolCallRenderer } from "@copilotkit/react-core/v2/headless";
import { createLicenseContextValue } from "@copilotkit/shared";

export interface CopilotKitProviderProps {
  children: ReactNode;
  /** Agents that run in this WebView. Registered once; the map must be stable (ADR-0008). */
  agents: Record<string, AbstractAgent>;
  /** Generative-UI renderers for tool calls, `"*"` matching any tool. */
  renderToolCalls?: ReactToolCallRenderer<Record<string, unknown>>[];
  onError?: (error: Error) => void;
}

/**
 * ADR-0008 — CopilotKit's headless provider, as `@copilotkit/react-native` builds it, minus the
 * runtime connection.
 *
 * The React Native package's provider creates a `CopilotKitCoreReact` and publishes it through
 * react-core's context; the platform-agnostic hooks (`useAgent`, `useRenderToolCall`,
 * `useSuggestions`…) only read that context. This does the same, but registers on-device agents
 * instead of a `runtimeUrl`: there is no CopilotRuntime to reach, so the app makes no network
 * call to talk to its own agent (I-13) and never pulls in the web chat components.
 */
export function CopilotKitProvider({
  children, agents, renderToolCalls, onError,
}: CopilotKitProviderProps): ReactNode {
  const coreRef = useRef<CopilotKitCoreReact | null>(null);
  if (coreRef.current === null) {
    coreRef.current = new CopilotKitCoreReact({
      agents__unsafe_dev_only: agents,
      deferInitialConnection: true,
      ...(renderToolCalls === undefined ? {} : { renderToolCalls }),
    });
  }
  const copilotkit = coreRef.current;

  const [executingToolCallIds, setExecuting] = useState<ReadonlySet<string>>(() => new Set());
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    const subscription = copilotkit.subscribe({
      onToolExecutionStart: ({ toolCallId }) => {
        setExecuting((prev) => (prev.has(toolCallId) ? prev : new Set(prev).add(toolCallId)));
      },
      onToolExecutionEnd: ({ toolCallId }) => {
        setExecuting((prev) => {
          if (!prev.has(toolCallId)) return prev;
          const next = new Set(prev);
          next.delete(toolCallId);
          return next;
        });
      },
      onError: ({ error, code }) => {
        if (onErrorRef.current !== undefined) onErrorRef.current(error);
        else console.error(`[CopilotKit] ${code}:`, error);
      },
    });
    return () => subscription.unsubscribe();
  }, [copilotkit]);

  const context: CopilotKitContextValue = useMemo(
    () => ({ copilotkit, executingToolCallIds, showIntelligenceIndicator: false }),
    [copilotkit, executingToolCallIds],
  );
  const license = useMemo(() => createLicenseContextValue(undefined), []);

  return (
    <CopilotKitContext.Provider value={context}>
      <LicenseContext.Provider value={license}>{children}</LicenseContext.Provider>
    </CopilotKitContext.Provider>
  );
}
