import type { Provenance } from "./context.js";
import type { TenantId, Uuid } from "./ids.js";
import type { AgentSession } from "./session.js";

export interface ToolDescriptor {
  id: string;
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;   // JSON Schema, for the model prompt
  permissions: readonly string[];
  /** I-11: tool contracts are versioned, never edited in place. */
  version: string;
  /** Milliseconds before the call is abandoned (I-9). */
  timeoutMs: number;
}

/** What the model proposes and the policy engine approves (I-4). */
export interface ToolAction {
  name: string;
  args: Record<string, unknown>;
}

export interface ToolContext {
  session: AgentSession;
  tenantId: TenantId;
  agentId: Uuid;
  /** Permissions granted to this agent by its policy pack (I-4). */
  grants: readonly string[];
  /** True when the device has no usable network (I-13). */
  offline: boolean;
}

export interface ToolResult {
  ok: boolean;
  data?: unknown;
  provenance: Provenance;
  /** Set when the tool answered from cache because live data was unreachable. */
  degraded?: boolean | undefined;
  error?: { kind: string; message: string } | undefined;
}

export interface ToolCallRecord {
  tool: string;
  args: Record<string, unknown>;
  result: ToolResult;
  startedAt: string;
  durationMs: number;
}

export interface Tool {
  descriptor(): ToolDescriptor;
  /** Validates its own input; MUST NOT be called before PolicyEngine approval (I-4). */
  execute(input: unknown, ctx: ToolContext): Promise<ToolResult>;
}
