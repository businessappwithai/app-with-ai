import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { WindowHelpButton } from '@/components/admin/window-help-button';
import { ADToolbar } from '@/components/admin/ad-toolbar';
import { ADBreadcrumb } from '@/components/admin/ad-breadcrumb';
import { apiClient } from '@/lib/api-client';
import { UserCog, ArrowLeft, Loader2, AlertCircle, Star, Users, ChevronRight, X, Plus, Shield } from 'lucide-react';
import { errorText } from '@/components/admin/row-actions';
import { toast } from 'sonner';
import { useSysRoles } from '@/hooks/use-sys-rbac';

export const Route = createFileRoute('/admin/roles/$roleName')({
  component: RoleDetailPage,
});

interface SysRole {
  sys_role_id: string;
  name: string;
  description?: string;
  is_master_role: boolean;
  is_active: boolean;
}

interface AccessControlSummary {
  sys_access_control_id: string;
  name: string;
  description?: string;
  is_active: boolean;
  sys_role_access_control_id: string;
  entity_count: number;
}


function ReadOnlyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="text-sm">
      <span className="block text-xs font-medium text-muted-foreground uppercase tracking-wide mb-0.5">
        {label}
      </span>
      <span className="text-foreground">{value || <em className="text-muted-foreground">—</em>}</span>
    </div>
  );
}

function RoleDetailPage() {
  const { roleName } = Route.useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const { data: rolesData, isLoading: rolesLoading } = useSysRoles();

  const role = rolesData?.data?.find(
    (r) =>
      r.name.toLowerCase().replace(/[\s\-_]+/g, '') === roleName.toLowerCase().replace(/[\s\-_]+/g, '')
      || r.name === roleName,
  );

  // Access controls assigned to this role (3-tier RBAC)
  const { data: roleAcData, isLoading: acLoading } = useQuery<{ data: AccessControlSummary[] }>({
    queryKey: ['admin', 'role-access-controls', role?.sys_role_id],
    queryFn: () => apiClient.get(`/sys/roles/${role!.sys_role_id}/access-controls`),
    enabled: !!role?.sys_role_id && !role?.is_master_role,
  });
  const roleAccessControls = roleAcData?.data ?? [];

  // All access controls (for the assign dropdown)
  const { data: allAcData } = useQuery<{ data: Array<{ sys_access_control_id: string; name: string; entity_count: number }> }>({
    queryKey: ['admin', 'access-controls'],
    queryFn: () => apiClient.get('/sys/access-controls'),
  });
  const allAccessControls = allAcData?.data ?? [];

  const { data: membersData } = useQuery<{ data: Array<{ sys_user_id: string; name: string; email: string; is_active: boolean }> }>({
    queryKey: ['admin', 'role-members', roleName],
    queryFn: () => apiClient.get(`/sys/roles/${encodeURIComponent(roleName)}/members`),
    enabled: !!roleName,
  });
  const members = membersData?.data ?? [];

  const assignedAcIds = useMemo(
    () => new Set(roleAccessControls.map((ac) => ac.sys_access_control_id)),
    [roleAccessControls],
  );

  // --- Role details view/edit state ---
  const [isEditing, setIsEditing] = useState(false);
  const [editBase, setEditBase] = useState<SysRole | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [isMasterRole, setIsMasterRole] = useState(false);
  const [hasChanges, setHasChanges] = useState(false);

  useEffect(() => {
    if (role && !isEditing) {
      setName(role.name);
      setDescription(role.description ?? '');
      setIsMasterRole(role.is_master_role);
    }
  }, [role?.sys_role_id, isEditing]);

  function startEdit() {
    if (!role) return;
    setEditBase({ ...role });
    setName(role.name);
    setDescription(role.description ?? '');
    setIsMasterRole(role.is_master_role);
    setHasChanges(false);
    setIsEditing(true);
  }

  function cancelEdit() {
    if (!editBase) return;
    setName(editBase.name);
    setDescription(editBase.description ?? '');
    setIsMasterRole(editBase.is_master_role);
    setHasChanges(false);
    setIsEditing(false);
    setEditBase(null);
  }

  const saveDetails = useMutation({
    mutationFn: async () => {
      if (!role) throw new Error('Role not found');
      const body: Record<string, unknown> = {};
      if (name.trim() !== role.name) body.name = name.trim();
      if (description !== (role.description ?? '')) body.description = description;
      if (isMasterRole !== role.is_master_role) body.isMasterRole = isMasterRole;
      if (Object.keys(body).length > 0) {
        await apiClient.patch(`/sys/roles/${role.sys_role_id}`, body);
      }
    },
    onSuccess: () => {
      toast.success('Role details saved.');
      setHasChanges(false);
      setIsEditing(false);
      setEditBase(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'sys-roles'] });
    },
    onError: (err: any) => {
      toast.error(errorText(err, 'Could not save changes'));
    },
  });

  const refreshAc = () =>
    void queryClient.invalidateQueries({ queryKey: ['admin', 'role-access-controls', role?.sys_role_id] });

  const assignAc = useMutation({
    mutationFn: (accessControlId: string) =>
      apiClient.post(`/sys/roles/${role!.sys_role_id}/access-controls`, { accessControlId }),
    onSuccess: () => { refreshAc(); setNewAc(''); },
    onError: (err: any) => toast.error(errorText(err, 'Could not assign access control')),
  });

  const unassignAc = useMutation({
    mutationFn: (accessControlId: string) =>
      apiClient.delete(`/sys/roles/${role!.sys_role_id}/access-controls/${accessControlId}`),
    onSuccess: refreshAc,
    onError: (err: any) => toast.error(errorText(err, 'Could not unassign access control')),
  });

  const [newAc, setNewAc] = useState('');

  const isLoading = rolesLoading || acLoading;
  const acBusy = assignAc.isPending || unassignAc.isPending;

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <ADToolbar
        onEdit={startEdit}
        onCancelEdit={cancelEdit}
        onSave={() => saveDetails.mutate()}
        onRefresh={() => {
          void queryClient.invalidateQueries({ queryKey: ['admin', 'sys-roles'] });
          void queryClient.invalidateQueries({ queryKey: ['admin', 'role-access-controls'] });
        }}
        isSaving={saveDetails.isPending}
        hasChanges={hasChanges}
        canDelete={false}
        canCreate={false}
        isEditing={isEditing}
        isDetailView={true}
        canEdit={true}
      />

      <header className="border-b border-border bg-gradient-to-r from-background to-muted/30">
        <div className="container-swiss pt-2 pb-0">
          <ADBreadcrumb levels={[
            { label: 'Administration', onClick: () => void navigate({ to: '/admin' }) },
            { label: 'Role Management', onClick: () => void navigate({ to: '/admin/roles' }) },
            { label: role?.name ?? roleName },
          ]} />
        </div>
        <div className="container-swiss">
          <div className="flex h-14 items-center gap-3">
            <Link
              to="/admin/roles"
              aria-label="Back to roles"
              className="text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <UserCog className="w-4 h-4 text-primary" />
            <h1 className="font-display text-lg font-semibold">
              {role ? (
                <span className="flex items-center gap-2">
                  {role.is_master_role && <Star className="w-4 h-4 text-amber-500 fill-amber-500" />}
                  {role.name}
                </span>
              ) : roleName}
            </h1>
            <WindowHelpButton windowName="/admin/roles" entityLabel="Role" />
          </div>
        </div>
      </header>

      <div className="container-swiss py-8 space-y-8 flex-1">
        {isLoading && (
          <div className="swiss-card p-12 text-center">
            <Loader2 className="w-8 h-8 mx-auto animate-spin text-primary" />
          </div>
        )}

        {!isLoading && !role && (
          <div className="swiss-alert-error p-8 text-center">
            <AlertCircle className="w-8 h-8 mx-auto mb-2 text-destructive" />
            <p>Role &ldquo;{roleName}&rdquo; not found</p>
          </div>
        )}

        {!rolesLoading && role && (
          <>
            {/* Role details — view/edit via ADToolbar */}
            <section className="swiss-card p-6">
              <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-4">
                Role details
              </h2>
              {isEditing ? (
                <div className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="text-sm">
                      <span className="mb-1 block text-xs font-medium text-muted-foreground uppercase tracking-wide">Name</span>
                      <input
                        required
                        maxLength={100}
                        value={name}
                        onChange={(e) => { setName(e.target.value); setHasChanges(true); }}
                        className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="text-sm">
                      <span className="mb-1 block text-xs font-medium text-muted-foreground uppercase tracking-wide">Description</span>
                      <input
                        value={description}
                        onChange={(e) => { setDescription(e.target.value); setHasChanges(true); }}
                        className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                      />
                    </label>
                  </div>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={isMasterRole}
                      onChange={(e) => { setIsMasterRole(e.target.checked); setHasChanges(true); }}
                      className="w-4 h-4 accent-primary"
                    />
                    <span>Master role (sees and changes everything, like the administrator)</span>
                  </label>
                </div>
              ) : (
                <div className="grid gap-6 sm:grid-cols-2">
                  <ReadOnlyField label="Name" value={name} />
                  <ReadOnlyField label="Description" value={description} />
                  <div className="text-sm">
                    <span className="block text-xs font-medium text-muted-foreground uppercase tracking-wide mb-0.5">Type</span>
                    {isMasterRole ? (
                      <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300">
                        <Star className="w-3 h-3 fill-current" /> Master
                      </span>
                    ) : (
                      <span className="inline-block px-2 py-0.5 rounded-full text-xs font-medium bg-muted text-muted-foreground">Standard</span>
                    )}
                  </div>
                  <div className="text-sm">
                    <span className="block text-xs font-medium text-muted-foreground uppercase tracking-wide mb-0.5">Status</span>
                    <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${role.is_active ? 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300' : 'bg-muted text-muted-foreground'}`}>
                      {role.is_active ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                </div>
              )}
            </section>

            {/* Users with this role */}
            <section className="swiss-card overflow-hidden">
              <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                <div>
                  <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                    Users with this role
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {members.length === 0
                      ? 'No users currently hold this role.'
                      : `${members.length} ${members.length === 1 ? 'user holds' : 'users hold'} this role.`}
                  </p>
                </div>
                <Link
                  to="/admin/users"
                  className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                >
                  Manage users
                  <ChevronRight className="w-3 h-3" />
                </Link>
              </div>
              {members.length > 0 && (
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border bg-muted/40">
                      <th className="text-left px-4 py-2 font-medium text-muted-foreground">Name</th>
                      <th className="text-left px-4 py-2 font-medium text-muted-foreground">Email</th>
                      <th className="text-left px-4 py-2 font-medium text-muted-foreground">Status</th>
                      <th className="px-4 py-2"><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {members.map((m, idx) => (
                      <tr
                        key={m.sys_user_id}
                        className={`border-b border-border last:border-0 ${idx % 2 === 0 ? 'bg-background' : 'bg-muted/20'}`}
                      >
                        <td className="px-4 py-2 font-medium">
                          <span className="flex items-center gap-2">
                            <Users className="w-3.5 h-3.5 text-muted-foreground" />
                            {m.name}
                          </span>
                        </td>
                        <td className="px-4 py-2 text-muted-foreground">{m.email}</td>
                        <td className="px-4 py-2">
                          <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${m.is_active ? 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300' : 'bg-muted text-muted-foreground'}`}>
                            {m.is_active ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="px-4 py-2 text-right">
                          <Link
                            to="/admin/users/$userId"
                            params={{ userId: m.sys_user_id }}
                            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                          >
                            View
                            <ChevronRight className="w-3 h-3" />
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            {/* Access controls — 3-tier RBAC: access control policies assigned to this role */}
            <section className="swiss-card">
              <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                <div>
                  <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                    Access controls
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {role.is_master_role
                      ? 'Master roles have full access to every entity — no restrictions apply.'
                      : `${roleAccessControls.length} access ${roleAccessControls.length === 1 ? 'control' : 'controls'} assigned. Each policy grants access to a set of entities.`}
                  </p>
                </div>
                <Link
                  to="/admin/access-controls"
                  search={{ id: undefined }}
                  className="inline-flex items-center gap-1 text-xs text-primary hover:underline shrink-0"
                >
                  Manage access controls
                  <ChevronRight className="w-3 h-3" />
                </Link>
              </div>

              {acLoading && (
                <div className="p-8 text-center text-sm text-muted-foreground">
                  <Loader2 className="w-6 h-6 mx-auto animate-spin text-primary mb-2" />
                  Loading…
                </div>
              )}

              {!acLoading && role.is_master_role && (
                <div className="p-6 text-sm text-muted-foreground">
                  Full access to all entities and operations.
                </div>
              )}

              {!acLoading && !role.is_master_role && (
                <>
                  {roleAccessControls.length === 0 && !isEditing && (
                    <div className="p-8 text-center text-sm text-muted-foreground">
                      No access controls assigned to this role. Click Edit to add.
                    </div>
                  )}

                  {roleAccessControls.length > 0 && (
                    <ul className="divide-y divide-border">
                      {roleAccessControls.map((ac) => (
                        <li key={ac.sys_access_control_id} className="flex items-center gap-3 px-4 py-2.5">
                          <Shield className="w-3.5 h-3.5 text-primary shrink-0" />
                          <div className="flex-1 min-w-0">
                            <span className="text-sm font-medium">{ac.name}</span>
                            <span className="ml-2 text-xs text-muted-foreground">
                              {ac.entity_count} {ac.entity_count === 1 ? 'entity' : 'entities'}
                            </span>
                          </div>
                          {isEditing && (
                            <button
                              type="button"
                              disabled={acBusy}
                              onClick={() => unassignAc.mutate(ac.sys_access_control_id)}
                              aria-label={`Remove ${ac.name} from this role`}
                              className="text-muted-foreground hover:text-destructive disabled:opacity-40"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}

                  {isEditing && (
                    <div className="flex items-center gap-2 px-4 py-3 border-t border-border bg-muted/20">
                      <select
                        value={newAc}
                        onChange={(e) => setNewAc(e.target.value)}
                        className="flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-sm"
                      >
                        <option value="">Assign access control…</option>
                        {allAccessControls
                          .filter((ac) => !assignedAcIds.has(ac.sys_access_control_id))
                          .map((ac) => (
                            <option key={ac.sys_access_control_id} value={ac.sys_access_control_id}>
                              {ac.name} ({ac.entity_count} entities)
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        disabled={!newAc || acBusy}
                        onClick={() => newAc && assignAc.mutate(newAc)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-primary text-primary-foreground text-xs font-medium hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        {assignAc.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                        Assign
                      </button>
                    </div>
                  )}
                </>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
