/**
 * Callers holding exactly the grants the platform seeds, so a test asks what a real role is
 * offered rather than what an invented one is.
 *
 *   Administrator   `src/lib/db/bootstrap.ts`, ADMIN_PERMISSIONS
 *   NLQueryUser     `src/lib/db/bootstrap.ts`, nlQueryPermissions
 *   Analyst, Viewer `src/lib/db/seeds/001_initial_data.ts`
 *   Reporting role  `scripts/seed-reporting-pack.ts`, the role made for each %%rbac role
 */

import type { SessionUser } from "@/lib/auth/session";

function caller(id: string, roles: string[], permissions: string[]): SessionUser {
  return { id, email: `${id}@platform.invalid`, name: id, roles, permissions };
}

export const administrator = caller("administrator", ["Administrator"], [
  "*:*",
  "admin:*",
  "user:*",
  "role:*",
  "data_source:*",
  "report:*",
  "dashboard:*",
  "chart:*",
  "query:*",
  "job:*",
  "audit:*",
  "nl_query:*",
  "filter:*",
  "monitoring_rule:*",
  "log:*",
  "setting:*",
  "queue:*",
  "metadata_entity:*",
]);

export const nlQueryUser = caller("nlquery", ["NLQueryUser"], ["nl_query:*"]);

export const analyst = caller("analyst", ["Analyst"], [
  "data_source:view",
  "query:*",
  "report:*",
  "chart:*",
  "dashboard:view",
  "dashboard:edit",
  "job:execute",
  "job:view",
]);

export const viewer = caller("viewer", ["Viewer"], [
  "data_source:view",
  "query:view",
  "report:view",
  "report:export",
  "chart:view",
  "dashboard:view",
]);

export const reportingRole = caller("sales-manager", ["Sales Manager"], [
  "nl_query:*",
  "report:view",
  "chart:view",
  "dashboard:view",
]);
