/**
 * Who is calling, for routes an agent reaches besides `/api/mcp` (a task's result file).
 *
 * An `Authorization: Bearer ersk_…` header names an agent account and is honoured only while the
 * MCP server is switched on; with no such header the session cookie names a person. A bearer
 * header that does not check out is a refusal, never a quiet fall-back to the cookie.
 */

import { auth } from "@/lib/auth/config";
import type { SessionUser } from "@/lib/auth/session";
import { authenticateKey, bearerKey } from "./agent-keys";
import { readMcpConfig } from "./config";

export async function callerOf(request: Request): Promise<SessionUser | null> {
  const authorization = request.headers.get("authorization");
  if (authorization !== null) {
    if (!readMcpConfig().enabled) return null;
    const key = bearerKey(authorization);
    if (key === null) return null;
    const verdict = await authenticateKey(key);
    return verdict.ok ? verdict.user : null;
  }
  return (await auth(request))?.user ?? null;
}
