import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { WindowHelpButton } from '@/components/admin/window-help-button';
import { ADBreadcrumb } from '@/components/admin/ad-breadcrumb';
import { ADToolbar } from '@/components/admin/ad-toolbar';
import { apiClient } from '@/lib/api-client';
import { useLabels } from '@/lib/labels';
import { Shield, ArrowLeft, Loader2, AlertCircle, ChevronRight, X, Plus, Pencil, Trash2 } from 'lucide-react';
import { RowActions, errorText } from '@/components/admin/row-actions';
import { toast } from 'sonner';
import { t } from '@/lib/translate';

export const Route = createFileRoute('/admin/access-controls')({
  validateSearch: (search: Record<string, unknown>) => ({
    id: (search.id as string | undefined) ?? undefined,
  }),
  component: AccessControlsPage,
});

interface AccessControl {
  sys_access_control_id: string;
  name: string;
  description?: string;
  is_active: boolean;
  entity_count: number;
  role_count: number;
  created_at?: string;
}

interface AccessControlEntity {
  sys_access_control_entity_id: string;
  table_name: string;
  can_read: boolean;
  can_create: boolean;
  can_update: boolean;
  can_delete: boolean;
  is_active: boolean;
  entity_name?: string;
}

interface AccessControlDetail extends AccessControl {
  entities: AccessControlEntity[];
  roles: Array<{
    sys_role_id: string;
    name: string;
    is_master_role: boolean;
  }>;
}

interface TableMetadata {
  sys_table_id: string;
  table_name: string;
  name: string;
  i18n_key?: string | null;
}

function AccessControlsPage() {
  const { id: selectedId } = Route.useSearch();
  const navigate = useNavigate({ from: '/admin/access-controls' });

  if (selectedId) {
    return (
      <AccessControlDetailView
        accessControlId={selectedId}
        onBack={() => void navigate({ search: { id: undefined } })}
      />
    );
  }
  return (
    <AccessControlListView
      onSelect={(id) => void navigate({ search: { id } })}
    />
  );
}

// ── List view ─────────────────────────────────────────────────────────────────

function AccessControlListView({ onSelect }: { onSelect: (id: string) => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery<{ data: AccessControl[] }>({
    queryKey: ['admin', 'access-controls'],
    queryFn: () => apiClient.get('/sys/access-controls'),
  });
  const accessControls = data?.data ?? [];
  const error = !isLoading && !data ? true : null;

  const [showForm, setShowForm] = useState(false);
  const [formName, setFormName] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['admin', 'access-controls'] });

  const createAc = useMutation({
    mutationFn: () => apiClient.post('/sys/access-controls', { name: formName.trim(), description: formDesc.trim() || undefined }),
    onSuccess: () => {
      setFormName('');
      setFormDesc('');
      setShowForm(false);
      toast.success(t('accessControls.accessControlCreated'));
      void refresh();
    },
    onError: (err: any) => toast.error(errorText(err, t('accessControls.couldCreateAccessControl'))),
  });

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-10 bg-card border-b border-border">
        <div className="container-swiss pt-2 pb-0">
          <ADBreadcrumb
            levels={[
              { label: t('common.administration'), onClick: () => void navigate({ to: '/admin' }) },
              { label: t('adminPages.accessControls') },
            ]}
          />
        </div>
        <div className="container-swiss">
          <div className="flex h-14 items-center gap-3">
            <button
              type="button"
              onClick={() => void navigate({ to: '/admin' })}
              aria-label={t('common.backToAdministration')}
              className="text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <Shield className="w-4 h-4 text-primary" />
            <h1 className="font-display text-lg font-semibold">{t('common.accessControls')}</h1>
            <WindowHelpButton windowName="/admin/access-controls" entityLabel={t('accessControls.accessControl')} />
            <button
              type="button"
              onClick={() => setShowForm((o) => !o)}
              className="ms-auto inline-flex items-center gap-2 rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:opacity-90"
            >
              <Plus className="w-4 h-4" />
              {showForm ? t('common.cancel') : t('accessControls.newPolicy')}
            </button>
          </div>
        </div>
      </header>

      <div className="container-swiss py-8">
        <p className="mb-6 text-sm text-muted-foreground">
          {t('accessControls.accessControlNamedPolicyCovers')}
        </p>

        {showForm && (
          <form
            className="swiss-card mb-6 p-4 space-y-3"
            onSubmit={(e) => { e.preventDefault(); createAc.mutate(); }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm">
                <span className="mb-1 block text-muted-foreground">{t('accessControls.policyName')}</span>
                <input
                  required
                  maxLength={200}
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder={t('accessControls.eGClinicalDataAccess')}
                  className="w-full rounded-md border border-border bg-background px-3 py-2"
                />
              </label>
              <label className="text-sm">
                <span className="mb-1 block text-muted-foreground">{t('common.description')}</span>
                <input
                  value={formDesc}
                  onChange={(e) => setFormDesc(e.target.value)}
                  placeholder={t('accessControls.whatPolicyGrantsAccess')}
                  className="w-full rounded-md border border-border bg-background px-3 py-2"
                />
              </label>
            </div>
            {createAc.isError && (
              <p className="text-sm text-destructive">{errorText(createAc.error, t('accessControls.couldNotCreate'))}</p>
            )}
            <button
              type="submit"
              disabled={createAc.isPending}
              className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-60"
            >
              {createAc.isPending && <Loader2 className="w-4 h-4 animate-spin" />}
              {t('accessControls.createPolicy')}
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
            <p>{t('accessControls.failedLoadAccessControls')}</p>
          </div>
        )}

        {!isLoading && !error && (
          <div className="swiss-card overflow-x-auto">
            <table className="w-full min-w-[48rem] text-sm">
              <thead>
                <tr className="border-b border-border bg-muted/40">
                  <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t('accessControls.policyName2')}</th>
                  <th className="text-start px-4 py-3 font-medium text-muted-foreground">{t('common.description')}</th>
                  <th className="text-center px-4 py-3 font-medium text-muted-foreground">{t('common.entities')}</th>
                  <th className="text-center px-4 py-3 font-medium text-muted-foreground">{t('common.roles')}</th>
                  <th className="px-4 py-3"><span className="sr-only">{t('common.actions')}</span></th>
                </tr>
              </thead>
              <tbody>
                {accessControls.map((ac) => (
                  <tr key={ac.sys_access_control_id} className="border-b border-border last:border-0 hover:bg-muted/20">
                    <td className="px-4 py-3 font-medium">
                      <button
                        type="button"
                        onClick={() => onSelect(ac.sys_access_control_id)}
                        className="inline-flex items-center gap-2 text-primary hover:underline"
                      >
                        <Shield className="w-3.5 h-3.5" />
                        {ac.name}
                      </button>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">{ac.description ?? '—'}</td>
                    <td className="px-4 py-3 text-center text-muted-foreground">{ac.entity_count}</td>
                    <td className="px-4 py-3 text-center text-muted-foreground">{ac.role_count}</td>
                    <td className="px-4 py-3 text-end">
                      <RowActions
                        label={ac.name}
                        onEdit={() => onSelect(ac.sys_access_control_id)}
                        remove={() => apiClient.delete(`/sys/access-controls/${ac.sys_access_control_id}`)}
                        onRemoved={() => void refresh()}
                      />
                    </td>
                  </tr>
                ))}
                {accessControls.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-12 text-center text-muted-foreground">
                      {t('accessControls.noAccessControlPoliciesYet')}
                    </td>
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

// ── Detail view ───────────────────────────────────────────────────────────────

interface PendingEntity {
  table_name: string;
  entity_name: string;
  can_read: boolean;
  can_create: boolean;
  can_update: boolean;
  can_delete: boolean;
}

type EntityChange =
  | { kind: 'add'; table_name: string }
  | { kind: 'remove'; entityId: string }
  | { kind: 'toggle'; entityId: string; ops: Record<string, boolean> };

function AccessControlDetailView({ accessControlId, onBack }: { accessControlId: string; onBack: () => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const { data, isLoading } = useQuery<{ data: AccessControlDetail | null }>({
    queryKey: ['admin', 'access-control', accessControlId],
    queryFn: () => apiClient.get(`/sys/access-controls/${accessControlId}`),
  });
  const ac = data?.data ?? null;

  const { data: tablesData } = useQuery<{ data: TableMetadata[] }>({
    queryKey: ['admin', 'bus-tables'],
    queryFn: () => apiClient.get('/sys/tables'),
  });
  const labels = useLabels();
  const allTables = useMemo(
    () =>
      (tablesData?.data ?? [])
        .filter((t) => t.table_name.startsWith('bus_'))
        .map((t) => ({ ...t, name: labels.name(t.i18n_key, t.table_name) })),
    [tablesData?.data, labels],
  );

  const nameOf = (tableName: string) =>
    allTables.find((t) => t.table_name === tableName)?.name ?? tableName;

  const [isEditing, setIsEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [hasChanges, setHasChanges] = useState(false);

  // Pending entity edits — batched and saved together
  const [pendingEntities, setPendingEntities] = useState<AccessControlEntity[]>([]);
  const [pendingAdds, setPendingAdds] = useState<PendingEntity[]>([]);
  const [pendingRemoves, setPendingRemoves] = useState<Set<string>>(new Set());
  const [newEntity, setNewEntity] = useState('');

  const displayEntities = useMemo(() => {
    if (!isEditing) return ac?.entities ?? [];
    const remaining = pendingEntities.filter(
      (e) => !pendingRemoves.has(e.sys_access_control_entity_id),
    );
    return remaining;
  }, [isEditing, pendingEntities, pendingRemoves, ac?.entities]);

  const assignedTableNames = useMemo(() => {
    const set = new Set(displayEntities.map((e) => e.table_name));
    for (const a of pendingAdds) set.add(a.table_name);
    return set;
  }, [displayEntities, pendingAdds]);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin', 'access-control', accessControlId] });
    void queryClient.invalidateQueries({ queryKey: ['admin', 'access-controls'] });
  };

  function startEdit() {
    if (!ac) return;
    setEditName(ac.name);
    setEditDesc(ac.description ?? '');
    setPendingEntities([...ac.entities]);
    setPendingAdds([]);
    setPendingRemoves(new Set());
    setNewEntity('');
    setHasChanges(false);
    setIsEditing(true);
  }

  function cancelEdit() {
    setPendingEntities([]);
    setPendingAdds([]);
    setPendingRemoves(new Set());
    setNewEntity('');
    setHasChanges(false);
    setIsEditing(false);
  }

  function togglePendingOp(entityId: string, flag: 'can_read' | 'can_create' | 'can_update' | 'can_delete') {
    setPendingEntities((prev) =>
      prev.map((e) =>
        e.sys_access_control_entity_id === entityId ? { ...e, [flag]: !e[flag] } : e,
      ),
    );
    setHasChanges(true);
  }

  function togglePendingAddOp(tableName: string, flag: 'can_read' | 'can_create' | 'can_update' | 'can_delete') {
    setPendingAdds((prev) =>
      prev.map((e) => (e.table_name === tableName ? { ...e, [flag]: !e[flag] } : e)),
    );
    setHasChanges(true);
  }

  function addPendingEntity(tableName: string) {
    if (!tableName) return;
    const table = allTables.find((t) => t.table_name === tableName);
    setPendingAdds((prev) => [
      ...prev,
      {
        table_name: tableName,
        entity_name: table?.name ?? tableName,
        can_read: true,
        can_create: false,
        can_update: false,
        can_delete: false,
      },
    ]);
    setNewEntity('');
    setHasChanges(true);
  }

  function removePendingEntity(entityId: string) {
    setPendingRemoves((prev) => new Set([...prev, entityId]));
    setHasChanges(true);
  }

  function removePendingAdd(tableName: string) {
    setPendingAdds((prev) => prev.filter((e) => e.table_name !== tableName));
    setHasChanges(true);
  }

  const saveDetails = useMutation({
    mutationFn: async () => {
      if (!ac) return;

      // 1. Save name/description changes
      const body: Record<string, unknown> = {};
      if (editName.trim() !== ac.name) body.name = editName.trim();
      if (editDesc !== (ac.description ?? '')) body.description = editDesc;
      if (Object.keys(body).length > 0) {
        await apiClient.patch(`/sys/access-controls/${ac.sys_access_control_id}`, body);
      }

      // 2. Remove entities
      for (const entityId of pendingRemoves) {
        await apiClient.delete(`/sys/access-controls/${accessControlId}/entities/${entityId}`);
      }

      // 3. Add new entities
      for (const add of pendingAdds) {
        await apiClient.post(`/sys/access-controls/${accessControlId}/entities`, {
          tableName: add.table_name,
          canRead: add.can_read,
          canCreate: add.can_create,
          canUpdate: add.can_update,
          canDelete: add.can_delete,
        });
      }

      // 4. Update toggled permissions on existing entities
      for (const ent of pendingEntities) {
        if (pendingRemoves.has(ent.sys_access_control_entity_id)) continue;
        const original = ac.entities.find(
          (e) => e.sys_access_control_entity_id === ent.sys_access_control_entity_id,
        );
        if (!original) continue;
        const ops: Record<string, boolean> = {};
        if (ent.can_read !== original.can_read) ops.canRead = ent.can_read;
        if (ent.can_create !== original.can_create) ops.canCreate = ent.can_create;
        if (ent.can_update !== original.can_update) ops.canUpdate = ent.can_update;
        if (ent.can_delete !== original.can_delete) ops.canDelete = ent.can_delete;
        if (Object.keys(ops).length > 0) {
          await apiClient.patch(
            `/sys/access-controls/${accessControlId}/entities/${ent.sys_access_control_entity_id}`,
            ops,
          );
        }
      }
    },
    onSuccess: () => {
      toast.success(t('accessControls.accessControlSaved'));
      setPendingEntities([]);
      setPendingAdds([]);
      setPendingRemoves(new Set());
      setHasChanges(false);
      setIsEditing(false);
      refresh();
    },
    onError: (err: any) => toast.error(errorText(err, t('accessControls.couldNotSave'))),
  });

  const CHECK = '✓';
  const DASH = '—';

  return (
    <div className="min-h-screen bg-background flex flex-col">
      <ADToolbar
        onEdit={startEdit}
        onCancelEdit={cancelEdit}
        onSave={() => saveDetails.mutate()}
        onRefresh={refresh}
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
          <ADBreadcrumb
            levels={[
              { label: t('common.administration'), onClick: () => void navigate({ to: '/admin' }) },
              { label: t('adminPages.accessControls'), onClick: onBack },
              { label: ac?.name ?? t('common.loading') },
            ]}
          />
        </div>
        <div className="container-swiss">
          <div className="flex h-14 items-center gap-3">
            <button
              type="button"
              onClick={onBack}
              aria-label={t('accessControls.backAccessControls')}
              className="text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <Shield className="w-4 h-4 text-primary" />
            <h1 className="font-display text-lg font-semibold">{ac?.name ?? t('common.loading')}</h1>
            <WindowHelpButton windowName="/admin/access-controls" entityLabel={t('accessControls.accessControl')} />
          </div>
        </div>
      </header>

      <div className="container-swiss py-8 space-y-8 flex-1">
        {isLoading && (
          <div className="swiss-card p-12 text-center">
            <Loader2 className="w-8 h-8 mx-auto animate-spin text-primary" />
          </div>
        )}

        {!isLoading && !ac && (
          <div className="swiss-alert-error p-8 text-center">
            <AlertCircle className="w-8 h-8 mx-auto mb-2 text-destructive" />
            <p>{t('accessControls.accessControlFound')}</p>
          </div>
        )}

        {!isLoading && ac && (
          <>
            {/* Policy details */}
            <section className="swiss-card p-6">
              <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-4">
                {t('accessControls.policyDetails')}
              </h2>
              {isEditing ? (
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="text-sm">
                    <span className="mb-1 block text-xs font-medium text-muted-foreground uppercase tracking-wide">{t('common.name')}</span>
                    <input
                      required
                      maxLength={200}
                      value={editName}
                      onChange={(e) => { setEditName(e.target.value); setHasChanges(true); }}
                      className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                    />
                  </label>
                  <label className="text-sm">
                    <span className="mb-1 block text-xs font-medium text-muted-foreground uppercase tracking-wide">{t('common.description')}</span>
                    <input
                      value={editDesc}
                      onChange={(e) => { setEditDesc(e.target.value); setHasChanges(true); }}
                      className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
                    />
                  </label>
                </div>
              ) : (
                <div className="grid gap-6 sm:grid-cols-2">
                  <div className="text-sm">
                    <span className="block text-xs font-medium text-muted-foreground uppercase tracking-wide mb-0.5">{t('common.name')}</span>
                    <span className="text-foreground">{ac.name}</span>
                  </div>
                  <div className="text-sm">
                    <span className="block text-xs font-medium text-muted-foreground uppercase tracking-wide mb-0.5">{t('common.description')}</span>
                    <span className="text-foreground">{ac.description || <em className="text-muted-foreground">—</em>}</span>
                  </div>
                </div>
              )}
            </section>

            {/* Entities in this policy — per-operation matrix */}
            <section className="swiss-card">
              <div className="px-4 py-3 border-b border-border">
                <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                  {t('accessControls.entityPermissions')}
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {(displayEntities.length + pendingAdds.length) === 0
                    ? t('accessControls.noEntitiesAssignedPolicyYet')
                    : isEditing
                      ? t("accessControls.entitiesEditing", { count: displayEntities.length + pendingAdds.length })
                      : t("accessControls.entitiesInPolicy", { count: displayEntities.length })}
                </p>
              </div>

              {(displayEntities.length > 0 || pendingAdds.length > 0) && (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[36rem] text-sm">
                    <thead>
                      <tr className="border-b border-border bg-muted/40">
                        <th className="text-start px-4 py-2.5 font-medium text-muted-foreground">{t('common.entity')}</th>
                        <th className="text-center px-3 py-2.5 font-medium text-muted-foreground w-20">{t('accessControls.read')}</th>
                        <th className="text-center px-3 py-2.5 font-medium text-muted-foreground w-20">{t('common.create')}</th>
                        <th className="text-center px-3 py-2.5 font-medium text-muted-foreground w-20">{t('accessControls.update')}</th>
                        <th className="text-center px-3 py-2.5 font-medium text-muted-foreground w-20">{t('common.delete')}</th>
                        {isEditing && <th className="px-3 py-2.5 w-10"><span className="sr-only">{t('accessControls.remove')}</span></th>}
                      </tr>
                    </thead>
                    <tbody>
                      {displayEntities.map((ent) => (
                        <tr key={ent.sys_access_control_entity_id} className="border-b border-border last:border-0 hover:bg-muted/20">
                          <td className="px-4 py-2.5">
                            <span className="font-medium">{nameOf(ent.table_name)}</span>
                            <span className="ms-2 text-xs text-muted-foreground font-mono">{ent.table_name}</span>
                          </td>
                          {(['can_read', 'can_create', 'can_update', 'can_delete'] as const).map((flag) => (
                            <td key={flag} className="text-center px-3 py-2.5">
                              {isEditing ? (
                                <input
                                  type="checkbox"
                                  checked={ent[flag]}
                                  onChange={() => togglePendingOp(ent.sys_access_control_entity_id, flag)}
                                  className="w-4 h-4 rounded border-border text-primary focus:ring-primary/50 cursor-pointer"
                                />
                              ) : (
                                <span className={ent[flag] ? 'text-primary font-medium' : 'text-muted-foreground/30'}>
                                  {ent[flag] ? CHECK : DASH}
                                </span>
                              )}
                            </td>
                          ))}
                          {isEditing && (
                            <td className="px-3 py-2.5 text-center">
                              <button
                                type="button"
                                onClick={() => removePendingEntity(ent.sys_access_control_entity_id)}
                                aria-label={t('accessControls.remove2', { nameOf: nameOf(ent.table_name) })}
                                className="text-muted-foreground hover:text-destructive"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          )}
                        </tr>
                      ))}
                      {pendingAdds.map((ent) => (
                        <tr key={`add-${ent.table_name}`} className="border-b border-border last:border-0 bg-green-50/50 dark:bg-green-900/10">
                          <td className="px-4 py-2.5">
                            <span className="font-medium">{ent.entity_name}</span>
                            <span className="ms-2 text-xs text-muted-foreground font-mono">{ent.table_name}</span>
                            <span className="ms-2 text-xs text-green-600 dark:text-green-400 font-medium">{t('accessControls.new')}</span>
                          </td>
                          {(['can_read', 'can_create', 'can_update', 'can_delete'] as const).map((flag) => (
                            <td key={flag} className="text-center px-3 py-2.5">
                              <input
                                type="checkbox"
                                checked={ent[flag]}
                                onChange={() => togglePendingAddOp(ent.table_name, flag)}
                                className="w-4 h-4 rounded border-border text-primary focus:ring-primary/50 cursor-pointer"
                              />
                            </td>
                          ))}
                          <td className="px-3 py-2.5 text-center">
                            <button
                              type="button"
                              onClick={() => removePendingAdd(ent.table_name)}
                              aria-label={t('accessControls.remove3', { entityName: ent.entity_name })}
                              className="text-muted-foreground hover:text-destructive"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {!isEditing && displayEntities.length === 0 && (
                <div className="p-8 text-center text-sm text-muted-foreground">
                  {t('accessControls.noEntitiesPolicyClickEdit')}
                </div>
              )}

              {isEditing && (
                <div className="flex items-center gap-2 px-4 py-3 border-t border-border bg-muted/20">
                  <select
                    value={newEntity}
                    onChange={(e) => setNewEntity(e.target.value)}
                    className="flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-sm"
                  >
                    <option value="">{t('accessControls.addEntity')}</option>
                    {allTables
                      .filter((t) => !assignedTableNames.has(t.table_name))
                      .map((t) => (
                        <option key={t.table_name} value={t.table_name}>{t.name} ({t.table_name})</option>
                      ))}
                  </select>
                  <button
                    type="button"
                    disabled={!newEntity}
                    onClick={() => addPendingEntity(newEntity)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-primary text-primary-foreground text-xs font-medium hover:bg-primary/90 disabled:opacity-40 disabled:cursor-not-allowed"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {t('common.add')}
                  </button>
                </div>
              )}
            </section>

            {/* Roles using this policy */}
            <section className="swiss-card overflow-hidden">
              <div className="px-4 py-3 border-b border-border">
                <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                  {t('accessControls.rolesUsingPolicy')}
                </h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {ac.roles.length === 0
                    ? t('accessControls.noRolesPolicyAssigned')
                    : t("accessControls.rolesUsing", { count: ac.roles.length })}
                </p>
              </div>
              {ac.roles.length > 0 && (
                <ul className="divide-y divide-border">
                  {ac.roles.map((r) => (
                    <li key={r.sys_role_id} className="flex items-center gap-3 px-4 py-2.5">
                      <span className="text-sm flex-1 font-medium">{r.name}</span>
                      <Link
                        to="/admin/roles/$roleName"
                        params={{ roleName: r.name }}
                        className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                      >
                        {t('accessControls.viewRole')}
                        <ChevronRight className="w-3 h-3" />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
