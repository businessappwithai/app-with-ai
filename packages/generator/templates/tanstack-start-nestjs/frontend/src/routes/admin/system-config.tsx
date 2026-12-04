import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { WindowHelpButton } from '@/components/admin/window-help-button';
import { ADBreadcrumb } from '@/components/admin/ad-breadcrumb';
import { apiClient } from '@/lib/api-client';
import { Settings, ArrowLeft, Loader2, AlertCircle, Save, Eye, EyeOff, Power, PowerOff, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { errorText } from '@/components/admin/row-actions';

export const Route = createFileRoute('/admin/system-config')({
  component: SystemConfigPage,
});

interface ConfigRow {
  sys_system_id: string;
  config_key: string;
  config_value: string;
  data_type: string;
  category: string;
  description: string;
  is_sensitive: boolean;
  is_active: boolean;
}

const CATEGORY_ORDER = ['app_identity', 'ai', 'chat', 'features', 'rate_limiting', 'logging', 'cors', 'general'];
const CATEGORY_LABELS: Record<string, string> = {
  app_identity: 'Application Identity',
  ai: 'AI Configuration',
  chat: 'Chat Assistant',
  features: 'Feature Toggles',
  rate_limiting: 'Rate Limiting',
  logging: 'Logging',
  cors: 'CORS',
  general: 'General',
};

function SystemConfigPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery<ConfigRow[]>({
    queryKey: ['admin', 'system-config'],
    queryFn: () => apiClient.get('/sys/system-config'),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, ...body }: { id: string; config_value?: string; is_active?: boolean }) =>
      apiClient.patch(`/sys/system-config/${id}`, body),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'system-config'] });
      toast.success('Configuration saved.');
    },
    onError: (err: any) => toast.error(errorText(err, 'Could not save configuration')),
  });

  const toggleActiveMutation = useMutation({
    mutationFn: ({ id, is_active }: { id: string; is_active: boolean }) =>
      apiClient.patch(`/sys/system-config/${id}`, { is_active }),
    onSuccess: (_, vars) => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'system-config'] });
      toast.success(vars.is_active ? 'Configuration activated.' : 'Deactivated — falling back to env var.');
    },
    onError: (err: any) => toast.error(errorText(err, 'Could not toggle configuration')),
  });

  // editValues: id → current in-progress value
  const [editValues, setEditValues] = useState<Record<string, string>>({});
  // originalValues: id → server value at edit-start (for dirty check and cancel)
  const [originalValues, setOriginalValues] = useState<Record<string, string>>({});
  // revealedKeys: sensitive fields where the user wants to see what they're typing
  const [revealedKeys, setRevealedKeys] = useState<Set<string>>(new Set());

  const rows = data ?? [];
  const grouped = new Map<string, ConfigRow[]>();
  for (const row of rows) {
    const cat = row.category || 'general';
    if (!grouped.has(cat)) grouped.set(cat, []);
    grouped.get(cat)!.push(row);
  }

  const sortedCategories = [...grouped.keys()].sort(
    (a, b) =>
      (CATEGORY_ORDER.indexOf(a) === -1 ? 99 : CATEGORY_ORDER.indexOf(a)) -
      (CATEGORY_ORDER.indexOf(b) === -1 ? 99 : CATEGORY_ORDER.indexOf(b)),
  );

  const startEdit = (row: ConfigRow) => {
    // Sensitive fields start blank — user types a replacement value
    const initVal = row.is_sensitive ? '' : row.config_value;
    setEditValues((prev) => ({ ...prev, [row.sys_system_id]: initVal }));
    setOriginalValues((prev) => ({ ...prev, [row.sys_system_id]: initVal }));
  };

  const cancelEdit = (row: ConfigRow) => {
    setEditValues((prev) => {
      const next = { ...prev };
      delete next[row.sys_system_id];
      return next;
    });
    setOriginalValues((prev) => {
      const next = { ...prev };
      delete next[row.sys_system_id];
      return next;
    });
    setRevealedKeys((prev) => {
      const next = new Set(prev);
      next.delete(row.sys_system_id);
      return next;
    });
  };

  const handleSave = (row: ConfigRow) => {
    const newValue = editValues[row.sys_system_id];
    if (newValue === undefined) return;
    if (row.is_sensitive && newValue === '') {
      toast('No new value entered — existing value unchanged.');
      cancelEdit(row);
      return;
    }
    updateMutation.mutate(
      { id: row.sys_system_id, config_value: newValue },
      { onSuccess: () => cancelEdit(row) },
    );
  };

  const handleToggleActive = (row: ConfigRow) => {
    toggleActiveMutation.mutate({ id: row.sys_system_id, is_active: !row.is_active });
  };

  const toggleReveal = (id: string) => {
    setRevealedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-10 bg-card border-b border-border">
        <div className="container-swiss pt-2 pb-0">
          <ADBreadcrumb
            levels={[
              { label: 'Administration', onClick: () => void navigate({ to: '/admin' }) },
              { label: 'System Configuration' },
            ]}
          />
        </div>
        <div className="container-swiss">
          <div className="flex h-14 items-center gap-3">
            <Link
              to="/admin"
              aria-label="Back to administration"
              className="text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <Settings className="w-4 h-4 text-primary" />
            <h1 className="font-display text-lg font-semibold">System Configuration</h1>
            <WindowHelpButton windowName="System Configuration" entityLabel="System Configuration" />
          </div>
        </div>
      </header>

      <div className="container-swiss py-8 space-y-6">
        {isLoading && (
          <div className="swiss-card p-12 text-center">
            <Loader2 className="w-8 h-8 mx-auto animate-spin text-primary" />
          </div>
        )}
        {error && (
          <div className="swiss-alert-error p-8 text-center">
            <AlertCircle className="w-8 h-8 mx-auto mb-2 text-destructive" />
            <p>Failed to load system configuration</p>
          </div>
        )}
        {!isLoading &&
          !error &&
          sortedCategories.map((category) => {
            const catRows = grouped.get(category) ?? [];
            return (
              <div key={category} className="swiss-card overflow-hidden">
                <div className="px-4 py-3 bg-muted/40 border-b border-border">
                  <h2 className="font-medium text-sm text-muted-foreground uppercase tracking-wider">
                    {CATEGORY_LABELS[category] ?? category}
                  </h2>
                </div>
                <div className="divide-y divide-border">
                  {catRows.map((row) => {
                    const isEditing = row.sys_system_id in editValues;
                    const currentValue = isEditing ? editValues[row.sys_system_id]! : row.config_value;
                    const isDirty =
                      isEditing && editValues[row.sys_system_id] !== originalValues[row.sys_system_id];
                    const isRevealed = revealedKeys.has(row.sys_system_id);
                    const isTextArea = row.data_type === 'text';
                    const isBoolean = row.data_type === 'boolean';
                    const isNumber = row.data_type === 'number';
                    const isBusy = updateMutation.isPending || toggleActiveMutation.isPending;

                    return (
                      <div
                        key={row.sys_system_id}
                        className={`px-4 py-4 transition-opacity ${!row.is_active ? 'opacity-60' : ''}`}
                      >
                        {/* Row header */}
                        <div className="flex items-start justify-between gap-4 mb-1">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <code className="text-sm font-mono font-medium">{row.config_key}</code>
                              {row.is_sensitive && (
                                <span className="text-xs px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-400">
                                  sensitive
                                </span>
                              )}
                              {!row.is_active && (
                                <span className="text-xs px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                                  inactive — using env var
                                </span>
                              )}
                            </div>
                            {row.description && (
                              <p className="text-xs text-muted-foreground mt-0.5">{row.description}</p>
                            )}
                          </div>

                          {/* Action buttons */}
                          <div className="flex items-center gap-1 shrink-0">
                            {/* Sensitive view-mode: eye icon to enter edit mode */}
                            {row.is_sensitive && !isEditing && (
                              <button
                                type="button"
                                onClick={() => startEdit(row)}
                                disabled={isBusy}
                                className="p-1.5 rounded hover:bg-muted text-muted-foreground"
                                title="Set new value"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {/* Active/inactive toggle */}
                            <button
                              type="button"
                              onClick={() => handleToggleActive(row)}
                              disabled={isBusy}
                              className={`p-1.5 rounded hover:bg-muted transition-colors ${
                                row.is_active
                                  ? 'text-green-600 dark:text-green-400'
                                  : 'text-muted-foreground'
                              }`}
                              title={
                                row.is_active
                                  ? 'Deactivate (fall back to env var)'
                                  : 'Activate (use this database value)'
                              }
                            >
                              {row.is_active ? (
                                <Power className="w-3.5 h-3.5" />
                              ) : (
                                <PowerOff className="w-3.5 h-3.5" />
                              )}
                            </button>

                            {/* Save + Cancel when editing */}
                            {isEditing && (
                              <>
                                {isDirty && (
                                  <button
                                    type="button"
                                    onClick={() => handleSave(row)}
                                    disabled={isBusy}
                                    className="p-1.5 rounded hover:bg-muted text-primary disabled:opacity-50"
                                    title="Save changes"
                                  >
                                    {updateMutation.isPending ? (
                                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                    ) : (
                                      <Save className="w-3.5 h-3.5" />
                                    )}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => cancelEdit(row)}
                                  disabled={isBusy}
                                  className="p-1.5 rounded hover:bg-muted text-muted-foreground"
                                  title="Cancel editing"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>

                        {/* ── Sensitive fields ── */}
                        {row.is_sensitive && !isEditing && (
                          <input
                            type="password"
                            value="••••••••••••"
                            readOnly
                            className="w-full mt-1 px-3 py-1.5 rounded-md border border-input bg-muted text-sm font-mono text-muted-foreground cursor-not-allowed"
                          />
                        )}

                        {row.is_sensitive && isEditing && (
                          <div className="mt-1 space-y-1">
                            <input
                              autoFocus
                              type={isRevealed ? 'text' : 'password'}
                              value={currentValue}
                              onChange={(e) =>
                                setEditValues((prev) => ({ ...prev, [row.sys_system_id]: e.target.value }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleSave(row);
                                if (e.key === 'Escape') cancelEdit(row);
                              }}
                              placeholder="Type replacement value…"
                              className="w-full px-3 py-1.5 rounded-md border border-primary/50 bg-background text-sm font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            />
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                onClick={() => toggleReveal(row.sys_system_id)}
                                className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1"
                              >
                                {isRevealed ? (
                                  <><EyeOff className="w-3 h-3" /> Hide</>
                                ) : (
                                  <><Eye className="w-3 h-3" /> Show</>
                                )}
                              </button>
                              <span className="text-xs text-muted-foreground">
                                The existing value is not shown. Type a replacement, or press Escape to cancel.
                              </span>
                            </div>
                          </div>
                        )}

                        {/* ── Non-sensitive: textarea ── */}
                        {!row.is_sensitive && isTextArea && (
                          <textarea
                            value={currentValue}
                            onFocus={() => !isEditing && startEdit(row)}
                            onChange={(e) =>
                              setEditValues((prev) => ({ ...prev, [row.sys_system_id]: e.target.value }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') cancelEdit(row);
                            }}
                            rows={4}
                            className={`w-full mt-1 px-3 py-2 rounded-md border ${
                              isEditing ? 'border-primary/50' : 'border-input'
                            } bg-background text-sm font-mono resize-y min-h-[6rem] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
                          />
                        )}

                        {/* ── Non-sensitive: boolean select ── */}
                        {!row.is_sensitive && isBoolean && (
                          <select
                            value={currentValue}
                            onFocus={() => !isEditing && startEdit(row)}
                            onChange={(e) => {
                              if (!isEditing) startEdit(row);
                              setEditValues((prev) => ({ ...prev, [row.sys_system_id]: e.target.value }));
                            }}
                            className={`mt-1 px-3 py-1.5 rounded-md border ${
                              isEditing ? 'border-primary/50' : 'border-input'
                            } bg-background text-sm`}
                          >
                            <option value="true">true</option>
                            <option value="false">false</option>
                          </select>
                        )}

                        {/* ── Non-sensitive: number input ── */}
                        {!row.is_sensitive && isNumber && (
                          <input
                            type="number"
                            value={currentValue}
                            min={0}
                            onFocus={() => !isEditing && startEdit(row)}
                            onChange={(e) =>
                              setEditValues((prev) => ({ ...prev, [row.sys_system_id]: e.target.value }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleSave(row);
                              if (e.key === 'Escape') cancelEdit(row);
                            }}
                            className={`w-full mt-1 px-3 py-1.5 rounded-md border ${
                              isEditing ? 'border-primary/50' : 'border-input'
                            } bg-background text-sm font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
                          />
                        )}

                        {/* ── Non-sensitive: string input ── */}
                        {!row.is_sensitive && !isTextArea && !isBoolean && !isNumber && (
                          <input
                            type="text"
                            value={currentValue}
                            onFocus={() => !isEditing && startEdit(row)}
                            onChange={(e) =>
                              setEditValues((prev) => ({ ...prev, [row.sys_system_id]: e.target.value }))
                            }
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleSave(row);
                              if (e.key === 'Escape') cancelEdit(row);
                            }}
                            className={`w-full mt-1 px-3 py-1.5 rounded-md border ${
                              isEditing ? 'border-primary/50' : 'border-input'
                            } bg-background text-sm font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
      </div>
    </div>
  );
}
