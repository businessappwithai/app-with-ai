/**
 * RBAC hooks — local-first.
 *
 * Roles and access grants read from TanStack DB collections when the
 * dictionary has synced, and fall back to the HTTP API otherwise. The
 * pattern mirrors `use-sys-electric.ts`: reads are local, writes go to
 * the API, and the shape stream carries changes back.
 *
 * User data (`sys_user`, `sys_user_roles`) is NOT synced — it contains
 * PII and is admin-only. The role-members query stays HTTP.
 */

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useElectric } from "@/providers/electric-provider";
import { getSysCollections, useCollectionRows } from "@/lib/sys-collections";
import { apiClient } from "@/lib/api-client";
import type { SysRole, SysAccessGrant } from "./use-field-metadata";

function useLocalDictionary() {
  const { isSynced } = useElectric();
  const collections = getSysCollections();
  return { collections, local: isSynced && !!collections };
}

/* -------------------------------------------------------------------------- */
/*  sys_role                                                                   */
/* -------------------------------------------------------------------------- */

/** All active roles, in name order. */
export function useSysRoles() {
  const { collections, local } = useLocalDictionary();
  const localRoles = useCollectionRows<SysRole>(collections?.roles);

  const remote = useQuery<{ data: SysRole[] }>({
    queryKey: ["admin", "sys-roles"],
    queryFn: () => apiClient.get("/sys/roles"),
    staleTime: 5 * 60 * 1000,
    enabled: !local,
  });

  if (local) {
    const data = [...localRoles].sort((a, b) => a.name.localeCompare(b.name));
    return { data: { data }, isLoading: false };
  }
  return { data: remote.data, isLoading: remote.isLoading };
}

/**
 * Roles with grant_count (from local grants collection) and member_count
 * (from a background HTTP call, since sys_user_roles is not synced).
 *
 * Roles and grant counts render instantly; member counts fill in
 * asynchronously from the server.
 */
export function useSysRolesWithCounts() {
  const { collections, local } = useLocalDictionary();
  const localRoles = useCollectionRows<SysRole>(collections?.roles);
  const localGrants = useCollectionRows<SysAccessGrant>(collections?.grants);

  // Member counts require sys_user_roles — not synced, so always HTTP
  const memberCountsQuery = useQuery<{
    data: Array<{ sys_role_id: string; member_count?: number }>;
  }>({
    queryKey: ["admin", "sys-roles-with-counts"],
    queryFn: () => apiClient.get("/sys/roles-with-counts"),
    staleTime: 5 * 60 * 1000,
  });

  const remote = useQuery<{
    data: Array<SysRole & { grant_count?: number; member_count?: number }>;
  }>({
    queryKey: ["admin", "sys-roles-with-counts"],
    queryFn: () => apiClient.get("/sys/roles-with-counts"),
    staleTime: 5 * 60 * 1000,
    enabled: !local,
  });

  const localData = useMemo(() => {
    if (!local || localRoles.length === 0) return undefined;

    const memberMap = new Map<string, number>();
    for (const r of memberCountsQuery.data?.data ?? []) {
      if (r.member_count !== undefined) {
        memberMap.set(r.sys_role_id, r.member_count);
      }
    }

    const grantCountMap = new Map<string, number>();
    for (const g of localGrants) {
      grantCountMap.set(g.sys_role_id, (grantCountMap.get(g.sys_role_id) ?? 0) + 1);
    }

    return localRoles
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((role) => ({
        ...role,
        grant_count: grantCountMap.get(role.sys_role_id) ?? 0,
        member_count: memberMap.get(role.sys_role_id) ?? 0,
      }));
  }, [local, localRoles, localGrants, memberCountsQuery.data]);

  if (local && localData) {
    return { data: { data: localData }, isLoading: false };
  }
  return { data: remote.data, isLoading: remote.isLoading };
}

/* -------------------------------------------------------------------------- */
/*  sys_access_grant                                                           */
/* -------------------------------------------------------------------------- */

/** Grants for a role, or all grants when no roleId is given. */
export function useSysAccessGrants(roleId?: string) {
  const { collections, local } = useLocalDictionary();
  const localGrants = useCollectionRows<SysAccessGrant>(collections?.grants);

  const remote = useQuery<{ data: SysAccessGrant[] }>({
    queryKey: ["admin", "access-grants", roleId],
    queryFn: () =>
      apiClient.get(roleId ? `/sys/access-grants?roleId=${roleId}` : "/sys/access-grants"),
    staleTime: 5 * 60 * 1000,
    enabled: !local && !!roleId,
  });

  if (local) {
    const data = roleId
      ? localGrants.filter((g) => g.sys_role_id === roleId)
      : [...localGrants];
    return { data: { data }, isLoading: false };
  }
  return { data: remote.data, isLoading: remote.isLoading };
}
