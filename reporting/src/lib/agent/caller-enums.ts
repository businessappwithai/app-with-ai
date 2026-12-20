/**
 * Choices that depend on who is asking.
 *
 * A data source is one the caller can use when it is active and either the caller is a system
 * administrator (`admin:*`, the grant `checkEntityAccess` reads as access to every table) or
 * the caller holds an active data-source role on it. Without a data-source role every table
 * the caller names is refused at run time, so offering that data source to an agent would
 * offer a choice that can only fail.
 */

import type { SessionUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db/config";

function isSystemAdministrator(actor: Pick<SessionUser, "permissions">): boolean {
  // Exactly the grant `checkEntityAccess` reads; any other would offer a data source whose
  // every table is then refused.
  return (actor.permissions ?? []).includes("admin:*");
}

/** The ids of the active data sources this caller can query, in name order. */
export async function usableDataSourceIds(actor: SessionUser): Promise<string[]> {
  const db = getDb();
  if (isSystemAdministrator(actor)) {
    const rows = await db
      .selectFrom("data_sources")
      .select("id")
      .where("is_active", "=", true)
      .orderBy("name")
      .orderBy("id")
      .execute();
    return rows.map((row) => row.id);
  }

  const rows = await db
    .selectFrom("data_sources")
    .innerJoin("ds_user_roles", "ds_user_roles.data_source_id", "data_sources.id")
    .innerJoin("ds_roles", "ds_roles.id", "ds_user_roles.ds_role_id")
    .select("data_sources.id")
    .distinct()
    .where("data_sources.is_active", "=", true)
    .where("ds_roles.is_active", "=", true)
    .where("ds_user_roles.user_id", "=", actor.id)
    .orderBy("data_sources.id")
    .execute();
  return rows.map((row) => row.id);
}
