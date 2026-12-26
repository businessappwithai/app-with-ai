import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { WindowHelpButton } from '@/components/admin/window-help-button';
import { ADBreadcrumb } from '@/components/admin/ad-breadcrumb';
import { apiClient } from '@/lib/api-client';
import { UserCog, ArrowLeft, Loader2, AlertCircle, Star, Plus } from 'lucide-react';
import { RowActions, errorText } from '@/components/admin/row-actions';
import { useSysRolesWithCounts } from '@/hooks/use-sys-rbac';
import { t } from '@/lib/translate';

export const Route = createFileRoute('/admin/roles/')({
  component: RolesPage,
});

interface SysRole {
  sys_role_id: string;
  name: string;
  description?: string;
  is_master_role: boolean;
  is_active: boolean;
  grant_count?: number;
  member_count?: number;
}

const EMPTY_ROLE = { name: '', description: '', isMasterRole: false };

function RolesPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { data, isLoading } = useSysRolesWithCounts();
  const error = !isLoading && !data ? true : null;

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(EMPTY_ROLE);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['admin', 'sys-roles'] });

  const createRole = useMutation({
    mutationFn: (input: typeof EMPTY_ROLE) => apiClient.post('/sys/roles', input),
    onSuccess: () => {
      setForm(EMPTY_ROLE);
      setShowForm(false);
      void refresh();
    },
  });

  const roles = data?.data ?? [];

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-10 bg-card border-b border-border">
        <div className="container-swiss pt-2 pb-0">
          <ADBreadcrumb levels={[
            { label: t('common.administration'), onClick: () => void navigate({ to: '/admin' }) },
            { label: t('adminPages.roleManagement') },
          ]} />
        </div>
        <div className="container-swiss">
          <div className="flex h-14 items-center gap-3">
            <Link
              to="/admin"
              aria-label={t('common.backToAdministration')}
              className="text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <UserCog className="w-4 h-4 text-primary" />
            <h1 className="font-display text-lg font-semibold">{t('roles.roleManagement')}</h1>
            <WindowHelpButton windowName="/admin/roles" entityLabel={t('common.role')} />
            <button
              type="button"
              onClick={() => setShowForm((open) => !open)}
              className="ms-auto inline-flex items-center gap-2 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90"
            >
              <Plus className="w-4 h-4" />
              {showForm ? t('common.cancel') : t('roles.newRole')}
            </button>
          </div>
        </div>
      </header>

      <div className="container-swiss py-8">
        {showForm && (
          <form
            className="swiss-card mb-6 p-4 space-y-3"
            onSubmit={(event) => {
              event.preventDefault();
              createRole.mutate(form);
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">
                <span className="mb-1 block text-muted-foreground">{t('common.name')}</span>
                <input
                  required
                  maxLength={100}
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  className="w-full rounded-md border border-border bg-background px-3 py-2"
                />
              </label>
              <label className="text-sm">
                <span className="mb-1 block text-muted-foreground">{t('common.description')}</span>
                <input
                  value={form.description}
                  onChange={(event) => setForm({ ...form, description: event.target.value })}
                  className="w-full rounded-md border border-border bg-background px-3 py-2"
                />
              </label>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.isMasterRole}
                onChange={(event) => setForm({ ...form, isMasterRole: event.target.checked })}
              />
              <span>{t('roles.masterRoleSeesChangesEverything')}</span>
            </label>
            {createRole.isError && (
              <p className="text-sm text-destructive">
                {errorText(createRole.error, t('roles.couldCreateRole'))}
              </p>
            )}
            <button
              type="submit"
              disabled={createRole.isPending}
              className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60"
            >
              {createRole.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
              {t('roles.createRole')}
            </button>
          </form>
        )}
        {isLoading && (
          <div className="swiss-card p-12 text-center">
            <Loader2 className="w-8 h-8 mx-auto animate-spin text-primary" />
          </div>
        )}
        {error && (
          <div className="swiss-alert-error p-8 text-center">
            <AlertCircle className="w-8 h-8 mx-auto mb-2 text-destructive" />
            <p>{t('roles.failedLoadRoles')}</p>
          </div>
        )}
        {!isLoading && !error && (
          <div className="swiss-card overflow-x-auto">
            <table className="w-full min-w-[36rem] text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40">
                  <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t('roles.roleName')}</th>
                  <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t('roles.type')}</th>
                  <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t('common.accessControls')}</th>
                  <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t('roles.members')}</th>
                  <th className="px-4 py-3"><span className="sr-only">{t('common.actions')}</span></th>
                </tr>
              </thead>
              <tbody>
                {roles.map((r) => (
                  <tr key={r.sys_role_id} className="border-b border-border last:border-0 hover:bg-muted/20">
                    <td className="px-4 py-3 font-medium">
                      <Link
                        to="/admin/roles/$roleName"
                        params={{ roleName: r.name }}
                        className="flex items-center gap-2 hover:underline"
                      >
                        {r.is_master_role && <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-500" />}
                        {r.name}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      {r.is_master_role ? (
                        <span className="inline-block px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300">{t('roles.master')}</span>
                      ) : (
                        <span className="inline-block px-2 py-0.5 rounded-full text-xs font-medium bg-muted text-muted-foreground">{t('roles.standard')}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {r.is_master_role ? t('roles.all') : (r.grant_count ?? '—')}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {r.member_count ?? '—'}
                    </td>
                    <td className="px-4 py-3">
                      <RowActions
                        label={r.name}
                        onEdit={() => void navigate({ to: '/admin/roles/$roleName', params: { roleName: r.name } })}
                        remove={() => apiClient.delete(`/sys/roles/${r.sys_role_id}`)}
                        onRemoved={() => void refresh()}
                      />
                    </td>
                  </tr>
                ))}
                {roles.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-12 text-center text-muted-foreground">{t('roles.noRolesFound')}</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
