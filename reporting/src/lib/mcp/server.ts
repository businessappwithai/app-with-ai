/** The real collaborators of the MCP protocol, and the one rate limiter the route shares. */

import { dispatch } from "@/lib/agent/dispatch";
import { describeCapability } from "@/lib/agent/json-schema";
import { listCapabilities } from "@/lib/agent/registry";
import { getTask } from "@/lib/services/tasks";
import { databaseIdempotencyStore } from "./idempotency";
import type { McpDeps } from "./protocol";
import { limitFromEnv, RateLimiter } from "./rate-limit";
import { databaseNonceStore } from "./state-store";

export function realMcpDeps(secret: string): McpDeps {
  return {
    secret,
    listCapabilities,
    describe: describeCapability,
    dispatch,
    nonces: databaseNonceStore,
    idempotency: databaseIdempotencyStore,
    getTask: (caller, taskId) => getTask({ actor: caller, origin: { surface: "mcp", capability: "tasks.get" } }, taskId),
    now: () => Date.now(),
  };
}

let limiter: RateLimiter | undefined;

export function mcpRateLimiter(): RateLimiter {
  limiter ??= new RateLimiter(limitFromEnv());
  return limiter;
}
