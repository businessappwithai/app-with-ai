/** Whether the caller's roles grant what a capability needs. */

import type { SessionUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/permissions/permissions";
import type { AnyCapability } from "./types";

export function isPermitted(
  capability: Pick<AnyCapability, "permission" | "alsoPermittedBy">,
  actor: Pick<SessionUser, "permissions" | "roles">
): boolean {
  return [capability.permission, ...(capability.alsoPermittedBy ?? [])].some(
    ({ resource, actions }) =>
      actions.some((action) =>
        hasPermission(actor.permissions ?? [], resource, action, actor.roles ?? [])
      )
  );
}
