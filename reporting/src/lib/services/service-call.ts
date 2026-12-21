/**
 * What every service in this directory is handed, and the few things they all do alike.
 *
 * A service is the one implementation of an operation on the platform's own objects —
 * reports, charts, dashboards, saved queries, jobs. REST routes, server functions and the
 * agent capabilities (`src/lib/agent/`) all call it, so the questions that decide whether
 * the operation may happen are asked in one place:
 *
 *   - the caller's role grants it (`assertPermission`),
 *   - for a change, the row is the caller's own or the caller is an administrator
 *     (`assertOwnerOrAdmin`),
 *   - any SQL it would run passes `decideQueryRun` for this caller, now.
 *
 * Those checks used to live in the route handlers, which is why the server functions for
 * the same objects had none: `deleteReport` deleted anybody's report for anybody signed in.
 *
 * A service throws `appError(...)` for a refusal or a missing row. `withApiHandler` answers
 * that with the same status, code and message the route used to write by hand, and
 * `serverFailure` passes it through a route's `catch` unchanged.
 */

import type { SessionUser } from "@/lib/auth/session";
import { getLogger } from "@/lib/logging/logger";
import { logAudit } from "@/lib/security/audit";
import type { AuditAction, ResourceType } from "@/types/database";

/** Which way a call came in. Only the agent surfaces set it; REST and server functions do not. */
export type CallSurface = "rest" | "mcp" | "webmcp" | "voice" | "ingest";

/**
 * Set when a call came through an agent surface, and recorded in the audit row beside the
 * operation's own details, so "who did this, and through what" has an answer.
 */
export interface CallOrigin {
  surface: CallSurface;
  /** The capability that was dispatched (`report.create`). */
  capability: string;
  /** The person an agent account acted for, when it acted for one. */
  onBehalfOf?: string;
  /** The idempotency key the call carried, so an audit row can be tied to its retries. */
  idempotencyKey?: string;
}

export interface ServiceCall {
  actor: SessionUser;
  origin?: CallOrigin;
}

export interface PageRequest {
  page: number;
  pageSize: number;
}

export interface Page<T> {
  items: T[];
  meta: { total: number; page: number; pageSize: number; totalPages: number };
}

export function pageOf<T>(items: T[], total: number, request: PageRequest): Page<T> {
  return {
    items,
    meta: {
      total,
      page: request.page,
      pageSize: request.pageSize,
      totalPages: Math.ceil(total / request.pageSize),
    },
  };
}

export interface AuditRecord {
  action: AuditAction;
  resourceType: ResourceType;
  resourceId: string;
  details?: Record<string, unknown>;
}

/**
 * Write the audit row for a completed operation. The origin, when there is one, is added as
 * `details.via`; a call from REST writes exactly the row the route used to write.
 */
export async function audit(call: ServiceCall, record: AuditRecord): Promise<void> {
  const details =
    call.origin !== undefined ? { ...(record.details ?? {}), via: call.origin } : record.details;
  await logAudit({
    userId: call.actor.id,
    action: record.action,
    resourceType: record.resourceType,
    resourceId: record.resourceId,
    ...(details !== undefined && { details }),
  });
}

/**
 * The same audit row, for an operation whose save must not fail because the audit write did.
 * The dashboard update route has always treated its audit as non-fatal; this keeps that.
 */
export function auditWithoutFailing(call: ServiceCall, record: AuditRecord): void {
  audit(call, record).catch((err) =>
    getLogger("audit").event("audit.write.failed", { resource: record.resourceType, err })
  );
}
