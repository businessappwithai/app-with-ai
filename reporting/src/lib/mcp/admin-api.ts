/** The caller and the audit write that every agent-account admin route shares. */

import { auth } from "@/lib/auth/config";
import { getLogger } from "@/lib/logging/logger";
import { isAdminUser } from "@/lib/permissions/resource-guard";
import { logAudit } from "@/lib/security/audit";
import { json } from "@/lib/server/response";
import type { SessionUser } from "@/lib/auth/session";

export type AdminCaller = { user: SessionUser } | { response: Response };

/** A person who is an administrator. An agent is never one, so a key cannot mint keys. */
export async function requireAdministrator(request: Request): Promise<AdminCaller> {
  const session = await auth(request);
  if (!session?.user) {
    return {
      response: json(
        { success: false, error: { code: "UNAUTHORIZED", message: "Not authenticated" } },
        { status: 401 }
      ),
    };
  }
  if (!isAdminUser(session.user)) {
    return {
      response: json(
        { success: false, error: { code: "FORBIDDEN", message: "Administrators only" } },
        { status: 403 }
      ),
    };
  }
  return { user: session.user };
}

export function auditAgentChange(
  actor: SessionUser,
  action: "create" | "update" | "delete",
  resourceId: string,
  details: Record<string, unknown>
): void {
  logAudit({ userId: actor.id, action, resourceType: "user", resourceId, details }).catch(
    (err) => {
      getLogger("audit").event("audit.write.failed", { resource: "user", err });
    }
  );
}
