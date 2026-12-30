/**
 * Per-entity operation access for the current user.
 *
 * Reads /me/permissions once and caches it. The `access` field carries
 * `grants` (what this user's roles allow) and `restricted` (what any
 * grant restricts at all). An entity with no grants in `restricted`
 * is open to everyone — the "open unless closed" rule.
 */

import { useQuery } from "@tanstack/react-query";
import { apiClient } from "@/lib/api-client";

interface AccessView {
  roles: string[];
  isMaster: boolean;
  grants: string[];
  restricted: string[];
}

interface PermissionsResponse {
  role: string;
  isMaster: boolean;
  windows: unknown[];
  access: AccessView | null;
  /** The tables whose tab takes no writes, or no new records, whoever asks. */
  closedTabs?: Record<string, "write" | "insert">;
}

function deriveAccess(access: AccessView | null, tableName: string) {
  if (!access) return { canRead: true, canCreate: true, canUpdate: true, canDelete: true };
  if (access.isMaster) return { canRead: true, canCreate: true, canUpdate: true, canDelete: true };

  const ops = ["read", "create", "update", "delete"] as const;
  const result: Record<string, boolean> = {};
  for (const op of ops) {
    const key = `op:${tableName}:${op}`;
    const isRestricted = access.restricted.includes(key);
    const isGranted = access.grants.includes(key);
    // Open unless closed: if no grant restricts this operation, it is allowed.
    // If restricted, the user needs an explicit grant.
    result[`can${op[0].toUpperCase()}${op.slice(1)}`] = !isRestricted || isGranted;
  }
  return result as { canRead: boolean; canCreate: boolean; canUpdate: boolean; canDelete: boolean };
}

export function useUserAccess(tableName: string) {
  const { data, isLoading } = useQuery<PermissionsResponse>({
    queryKey: ["user-permissions"],
    queryFn: () => apiClient.get("/me/permissions"),
    staleTime: 60 * 1000,
  });

  const access = data?.access ?? null;
  const { canRead, canCreate, canUpdate, canDelete } = deriveAccess(access, tableName);
  const closed = data?.closedTabs?.[tableName];

  return {
    canRead,
    canCreate: canCreate && !closed,
    canUpdate: canUpdate && closed !== "write",
    canDelete: canDelete && closed !== "write",
    isMaster: access?.isMaster ?? false,
    isLoading,
  };
}
