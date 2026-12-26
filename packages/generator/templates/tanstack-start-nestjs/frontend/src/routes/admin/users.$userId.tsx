import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { WindowHelpButton } from '@/components/admin/window-help-button';
import { ADToolbar } from '@/components/admin/ad-toolbar';
import { ADBreadcrumb } from '@/components/admin/ad-breadcrumb';
import { apiClient } from '@/lib/api-client';
import { Users, ArrowLeft, Loader2, AlertCircle, Shield, ChevronRight, X, Plus } from 'lucide-react';
import { errorText } from '@/components/admin/row-actions';
import { toast } from 'sonner';
import { useSysRoles } from '@/hooks/use-sys-rbac';
import { t } from '@/lib/translate';

export const Route = createFileRoute('/admin/users/$userId')({
  component: UserDetailPage,
});

interface SysUser {
  sys_user_id: string;
  name: string;
  email: string;
  is_active: boolean;
  created_at: string;
  roles?: string[];
}

interface SysRoleOption {
  sys_role_id: string;
  name: string;
  is_master_role?: boolean;
}

function ReadOnlyField({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="text-sm">
      <span className="block text-xs font-medium text-muted-foreground uppercase tracking-wide mb-0.5">
        {label}
      </span>
      <span className="text-foreground">{value || <em className="text-muted-foreground">—</em>}</span>
    </div>
  );
}

function UserDetailPage() {
  const { userId } = Route.useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const { data: usersData, isLoading: usersLoading } = useQuery<{ data: SysUser[] }>({
    queryKey: ['admin', 'sys-users'],
    queryFn: () => apiClient.get('/sys/users'),
  });

  const user = usersData?.data?.find((u) => u.sys_user_id === userId);

  const { data: rolesData } = useSysRoles();
  const roles = (rolesData?.data ?? []) as SysRoleOption[];

  // --- View/edit state ---
  const [isEditing, setIsEditing] = useState(false);
  const [editBase, setEditBase] = useState<SysUser | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [password, setPassword] = useState('');
  const [hasChanges, setHasChanges] = useState(false);

  // Role assignment state
  const [pendingRoles, setPendingRoles] = useState<string[]>([]);
  const [newRole, setNewRole] = useState('');

  useEffect(() => {
    if (user && !isEditing) {
      setName(user.name);
      setEmail(user.email);
      setIsActive(user.is_active);
      setPassword('');
      setPendingRoles(user.roles ?? []);
    }
  }, [user?.sys_user_id, isEditing]);

  function startEdit() {
    if (!user) return;
    setEditBase({ ...user });
    setName(user.name);
    setEmail(user.email);
    setIsActive(user.is_active);
    setPassword('');
    setPendingRoles(user.roles ?? []);
    setNewRole('');
    setHasChanges(false);
    setIsEditing(true);
  }

  function cancelEdit() {
    if (!editBase) return;
    setName(editBase.name);
    setEmail(editBase.email);
    setIsActive(editBase.is_active);
    setPassword('');
    setPendingRoles(editBase.roles ?? []);
    setNewRole('');
    setHasChanges(false);
    setIsEditing(false);
    setEditBase(null);
  }

  function addRole(roleName: string) {
    if (!roleName || pendingRoles.includes(roleName)) return;
    setPendingRoles([...pendingRoles, roleName]);
    setNewRole('');
    setHasChanges(true);
  }

  function removeRole(roleName: string) {
    setPendingRoles(pendingRoles.filter((r) => r !== roleName));
    setHasChanges(true);
  }

  const availableRoles = useMemo(
    () => roles.filter((r) => !pendingRoles.includes(r.name)),
    [roles, pendingRoles],
  );

  const saveDetails = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error(t('users.userNotFound'));
      const body: Record<string, unknown> = {};
      if (name.trim() !== user.name) body.name = name.trim();
      if (email.trim() !== user.email) body.email = email.trim();
      if (isActive !== user.is_active) body.isActive = isActive;
      if (password) body.password = password;

      const currentRoles = user.roles ?? [];
      const rolesChanged =
        pendingRoles.length !== currentRoles.length ||
        pendingRoles.some((r) => !currentRoles.includes(r));
      if (rolesChanged) {
        body.roleNames = pendingRoles;
      }

      if (Object.keys(body).length > 0) {
        await apiClient.patch(`/sys/users/${user.sys_user_id}`, body);
      }
    },
    onSuccess: () => {
      toast.success(t('users.userSaved'));
      setPassword('');
      setHasChanges(false);
      setIsEditing(false);
      setEditBase(null);
      void queryClient.invalidateQueries({ queryKey: ['admin', 'sys-users'] });
    },
    onError: (err: any) => {
      toast.error(errorText(err, t('common.couldSaveChanges')));
    },
  });

  const isLoading = usersLoading;

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <ADToolbar
        onEdit={startEdit}
        onCancelEdit={cancelEdit}
        onSave={() => saveDetails.mutate()}
        onRefresh={() => void queryClient.invalidateQueries({ queryKey: ['admin', 'sys-users'] })}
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
            { label: t('common.administration'), onClick: () => void navigate({ to: '/admin' }) },
            { label: t('adminPages.userManagement'), onClick: () => void navigate({ to: '/admin/users' }) },
            { label: user?.name ?? userId },
          ]} />
        </div>
        <div className="container-swiss">
          <div className="flex h-14 items-center gap-3">
            <Link to="/admin/users" aria-label={t('users.backToUsers')} className="text-muted-foreground hover:text-foreground">
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <Users className="w-4 h-4 text-primary" />
            <h1 className="font-display text-lg font-semibold">{user?.name ?? userId}</h1>
            <WindowHelpButton windowName="/admin/users" entityLabel={t('common.user')} />
          </div>
        </div>
      </header>

      <div className="container-swiss py-8 space-y-8 flex-1">
        {isLoading && (
          <div className="swiss-card p-12 text-center">
            <Loader2 className="w-8 h-8 mx-auto animate-spin text-primary" />
          </div>
        )}

        {!isLoading && !user && (
          <div className="swiss-alert-error p-8 text-center">
            <AlertCircle className="w-8 h-8 mx-auto mb-2 text-destructive" />
            <p>{t('users.userNotFound')}</p>
          </div>
        )}

        {!usersLoading && user && (
          <>
            {/* User details */}
            <section className="swiss-card p-6">
              <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-4">
                {t('users.userDetails')}
              </h2>
              {isEditing ? (
                <div className="space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <label className="text-sm">
                      <span className="mb-1 block text-xs font-medium text-muted-foreground uppercase tracking-wide">{t('common.name')}</span>
                      <input
                        required
                        value={name}
                        onChange={(e) => { setName(e.target.value); setHasChanges(true); }}
                        className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="text-sm">
                      <span className="mb-1 block text-xs font-medium text-muted-foreground uppercase tracking-wide">{t('common.email')}</span>
                      <input
                        required
                        type="email"
                        value={email}
                        onChange={(e) => { setEmail(e.target.value); setHasChanges(true); }}
                        className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="text-sm">
                      <span className="mb-1 block text-xs font-medium text-muted-foreground uppercase tracking-wide">{t('users.newPasswordLeaveBlankKeep')}</span>
                      <input
                        type="password"
                        minLength={8}
                        autoComplete="new-password"
                        value={password}
                        onChange={(e) => { setPassword(e.target.value); setHasChanges(e.target.value.length > 0 || hasChanges); }}
                        className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                      />
                    </label>
                  </div>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={isActive}
                      onChange={(e) => { setIsActive(e.target.checked); setHasChanges(true); }}
                      className="w-4 h-4 accent-primary"
                    />
                    <span>{t('users.activeClearStopPersonSigning')}</span>
                  </label>
                </div>
              ) : (
                <div className="grid gap-6 sm:grid-cols-2">
                  <ReadOnlyField label={t('common.name')} value={name} />
                  <ReadOnlyField label={t('common.email')} value={email} />
                  <div className="text-sm">
                    <span className="block text-xs font-medium text-muted-foreground uppercase tracking-wide mb-0.5">{t('common.status')}</span>
                    <span className={`inline-block px-2 py-0.5 rounded-full text-xs font-medium ${isActive ? 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300' : 'bg-muted text-muted-foreground'}`}>
                      {isActive ? t('common.active') : t('common.inactive')}
                    </span>
                  </div>
                </div>
              )}
            </section>

            {/* Roles — one-to-many with add/remove */}
            <section className="swiss-card">
              <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                <div>
                  <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                    {t('common.roles')}
                  </h2>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {pendingRoles.length === 0
                      ? t('users.noRolesAssignedUser')
                      : t("users.rolesAssigned", { count: pendingRoles.length })}
                  </p>
                </div>
                <Link
                  to="/admin/roles"
                  className="inline-flex items-center gap-1 text-xs text-primary hover:underline shrink-0"
                >
                  {t('users.manageRoles')}
                  <ChevronRight className="w-3 h-3" />
                </Link>
              </div>

              {pendingRoles.length === 0 && !isEditing && (
                <div className="p-8 text-center text-sm text-muted-foreground">
                  {t('users.noRolesAssignedClickEdit')}
                </div>
              )}

              {pendingRoles.length > 0 && (
                <ul className="divide-y divide-border">
                  {pendingRoles.map((rn) => (
                    <li key={rn} className="flex items-center gap-3 px-4 py-2.5">
                      <Shield className="w-3.5 h-3.5 text-primary shrink-0" />
                      <div className="flex-1 min-w-0">
                        <Link
                          to="/admin/roles/$roleName"
                          params={{ roleName: rn }}
                          className="text-sm font-medium text-primary hover:underline"
                        >
                          {rn}
                        </Link>
                      </div>
                      {isEditing && (
                        <button
                          type="button"
                          onClick={() => removeRole(rn)}
                          aria-label={t('users.removeUser', { rn })}
                          className="text-muted-foreground hover:text-destructive"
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
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value)}
                    className="flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-sm"
                  >
                    <option value="">{t('users.assignRole')}</option>
                    {availableRoles.map((r) => (
                      <option key={r.sys_role_id} value={r.name}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!newRole}
                    onClick={() => addRole(newRole)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-primary text-primary-foreground text-xs font-medium hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {t('common.assign')}
                  </button>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
