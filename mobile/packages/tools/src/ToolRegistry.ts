import {
  AppError,
  type Tool, type ToolAction, type ToolCallRecord, type ToolContext, type ToolDescriptor,
  type ToolRegistry,
} from "@lap/agent-domain";
import { type Clock, type Logger, nullLogger, systemClock, withTimeout } from "@lap/shared-kernel";

/**
 * Part II §48, §91 — the registry is the only path from an approved action to an effect (I-4).
 * It enforces permissions again at execution time: a decision object can be wrong, a missing
 * grant must still stop the call.
 */
export class DefaultToolRegistry implements ToolRegistry {
  private readonly tools = new Map<string, Tool>();

  constructor(
    private readonly log: Logger = nullLogger,
    private readonly clock: Clock = systemClock,
  ) {}

  register(tool: Tool): void {
    const descriptor = tool.descriptor();
    this.tools.set(descriptor.id, tool);
  }

  get(name: string): Tool | undefined {
    return this.tools.get(name);
  }

  list(): readonly ToolDescriptor[] {
    return [...this.tools.values()].map((t) => t.descriptor());
  }

  async execute(action: ToolAction, ctx: ToolContext): Promise<ToolCallRecord> {
    const startedAt = this.clock.now();
    const tool = this.tools.get(action.name);

    if (tool === undefined) {
      return this.failure(action, startedAt, "not_found", `unknown tool: ${action.name}`);
    }

    const descriptor = tool.descriptor();
    const missing = descriptor.permissions.filter((p) => !ctx.grants.includes(p));
    if (missing.length > 0) {
      // I-4: the registry refuses even if something upstream said yes.
      this.log.warn("tool blocked: missing permission", { tool: descriptor.id, missing });
      return this.failure(
        action, startedAt, "unauthorized",
        `missing permission(s): ${missing.join(", ")}`,
      );
    }

    try {
      const result = await withTimeout(
        () => tool.execute(action.args, ctx),
        descriptor.timeoutMs,
        `tool:${descriptor.id}`,
      );
      return {
        tool: descriptor.id,
        args: action.args,
        result,
        startedAt: startedAt.toISOString(),
        durationMs: this.clock.now().getTime() - startedAt.getTime(),
      };
    } catch (e) {
      const error = AppError.from(e, "unavailable");
      this.log.warn("tool failed", { tool: descriptor.id, kind: error.kind, error: error.message });
      return this.failure(action, startedAt, error.kind, error.message);
    }
  }

  private failure(
    action: ToolAction,
    startedAt: Date,
    kind: string,
    message: string,
  ): ToolCallRecord {
    return {
      tool: action.name,
      args: action.args,
      result: {
        ok: false,
        provenance: { sourceType: "tool", retrievedAt: startedAt.toISOString() },
        error: { kind, message },
      },
      startedAt: startedAt.toISOString(),
      durationMs: this.clock.now().getTime() - startedAt.getTime(),
    };
  }
}
