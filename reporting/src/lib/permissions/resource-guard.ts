/**
 * The check the resource routes (reports, charts, dashboards, and what hangs off them)
 * were missing: a signed-in session was all they asked for.
 *
 * Found by QA with the lowest-privileged account — `nl_query:*` and nothing else — which
 * permanently deleted an administrator's report, read every saved query's SQL and read
 * the audit log. `DELETE /api/reports/:id` was `deleteFrom(...)` and a 200.
 *
 * Two questions, asked in this order, and they are different questions:
 *
 *   1. Does the caller's ROLE grant this kind of access at all (`report:delete`)?
 *      An NLQueryUser holds neither, and the Analyst has `dashboard:view` and
 *      `dashboard:edit` but not `dashboard:delete` — those distinctions already exist in
 *      the seeded roles and were simply never consulted.
 *   2. For a change, is it the caller's OWN, or is the caller an administrator?
 *      Holding `report:*` lets you manage your reports, not everyone's. This is the rule
 *      `DELETE /api/queries/:id` and the data-source routes already applied.
 *
 * Like `decideQueryRun` they return a refusal rather than throwing, so each route keeps
 * its own response shape.
 */

import { isAdminRoleName } from "@/lib/auth/admin-role";
import type { SessionUser } from "@/lib/auth/session";
import { hasPermission } from "@/lib/permissions/permissions";
import { appError } from "@/lib/errors/app-error";
import { json } from "@/lib/server/response";
import type { ResourceType } from "@/types/database";

type Actor = Pick<SessionUser, "id" | "roles" | "permissions" | "kind">;

export type ResourceAction = "view" | "create" | "edit" | "delete";

const NOUN: Partial<Record<ResourceType, string>> = {
  report: "reports",
  chart: "charts",
  dashboard: "dashboards",
  query: "saved queries",
  log: "the logs",
  setting: "settings",
  filter: "filters",
  job: "jobs",
  monitoring_rule: "monitoring rules",
};

/** The words a refusal of `<resource>:<action>` uses, the same on every surface. */
export function permissionRefusal(resource: ResourceType, action: string): string {
  return `You do not have permission to ${action} ${NOUN[resource] ?? resource}`;
}

/** The words a refusal to change someone else's row uses. */
export function ownershipRefusal(resource: ResourceType): string {
  return `Only the owner or an administrator can change this ${resource}`;
}

function forbidden(message: string): Response {
  return json({ success: false, error: { code: "FORBIDDEN", message } }, { status: 403 });
}

/** An administrator by role name or by wildcard permission. */
export function isAdminUser(user: Pick<Actor, "roles" | "permissions" | "kind">): boolean {
  // An agent account is refused by what it is, not by what its roles are called.
  if (user.kind === "agent") return false;
  const perms = user.permissions ?? [];
  return (
    (user.roles ?? []).some(isAdminRoleName) ||
    perms.includes("*:*") ||
    perms.includes("admin:*")
  );
}

/** A 403 unless the caller's role grants `<resource>:<action>`. */
export function refuseWithoutPermission(
  user: Pick<Actor, "roles" | "permissions">,
  resource: ResourceType,
  action: ResourceAction
): Response | null {
  if (hasPermission(user.permissions ?? [], resource, action, user.roles ?? [])) return null;
  return forbidden(permissionRefusal(resource, action));
}

/** A 403 unless the caller owns the row or is an administrator. */
export function refuseUnlessOwnerOrAdmin(
  user: Actor,
  createdBy: string | null | undefined,
  resource: ResourceType
): Response | null {
  if (isOwnerOrAdmin(user, createdBy)) return null;
  return forbidden(ownershipRefusal(resource));
}

function isOwnerOrAdmin(user: Actor, createdBy: string | null | undefined): boolean {
  return isAdminUser(user) || (createdBy != null && createdBy === user.id);
}

/*
 * The same two questions, for code that is not a route: the services in `src/lib/services/`,
 * which REST routes, server functions and agent capabilities all call. They throw the
 * platform's error (`withApiHandler` and `serverFailure` answer it as the route's own 403
 * would), so a caller cannot forget to return the refusal.
 */

/** Throws FORBIDDEN unless the caller's role grants `<resource>:<action>`. */
export function assertPermission(
  user: Pick<Actor, "roles" | "permissions">,
  resource: ResourceType,
  action: string
): void {
  if (hasPermission(user.permissions ?? [], resource, action, user.roles ?? [])) return;
  throw appError("FORBIDDEN", { message: permissionRefusal(resource, action) });
}

/** Throws FORBIDDEN unless the caller's role grants at least one of `actions` on `resource`. */
export function assertAnyPermission(
  user: Pick<Actor, "roles" | "permissions">,
  resource: ResourceType,
  actions: readonly string[],
  refusal: string
): void {
  const granted = actions.some((action) =>
    hasPermission(user.permissions ?? [], resource, action, user.roles ?? [])
  );
  if (!granted) throw appError("FORBIDDEN", { message: refusal });
}

/** Throws FORBIDDEN unless the caller owns the row or is an administrator. */
export function assertOwnerOrAdmin(
  user: Actor,
  createdBy: string | null | undefined,
  resource: ResourceType
): void {
  if (isOwnerOrAdmin(user, createdBy)) return;
  throw appError("FORBIDDEN", { message: ownershipRefusal(resource) });
}
