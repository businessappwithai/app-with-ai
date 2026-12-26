import english from "@/i18n/ui.en.json";
import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { WindowHelpButton } from '@/components/admin/window-help-button';
import { ADBreadcrumb } from '@/components/admin/ad-breadcrumb';
import { ADToolbar } from '@/components/admin/ad-toolbar';
import { apiClient } from '@/lib/api-client';
import { Settings, ArrowLeft, Loader2, AlertCircle, Eye, EyeOff, Power, PowerOff } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { errorText } from '@/components/admin/row-actions';
import { t, type UiKey } from "@/lib/translate";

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
  get app_identity() {
    return t('systemConfig.applicationIdentity');
  },
  get ai() {
    return t('systemConfig.aiConfiguration');
  },
  get chat() {
    return t('systemConfig.chatAssistant');
  },
  get features() {
    return t('systemConfig.featureToggles');
  },
  get rate_limiting() {
    return t('systemConfig.rateLimiting');
  },
  get logging() {
    return t('systemConfig.logging');
  },
  cors: 'CORS',
  get general() {
    return t('systemConfig.general');
  },
};

const SETTING_HELP: Record<string, UiKey> = {
  APP_NAME: "systemConfig.help_APP_NAME",
  APP_DESCRIPTION: "systemConfig.help_APP_DESCRIPTION",
  AI_BASE_URL: "systemConfig.help_AI_BASE_URL",
  AI_API_KEY: "systemConfig.help_AI_API_KEY",
  AI_EMBEDDING_MODEL: "systemConfig.help_AI_EMBEDDING_MODEL",
  AI_EMBEDDING_DIMENSIONS: "systemConfig.help_AI_EMBEDDING_DIMENSIONS",
  ENABLE_MODEL_CONTEXT: "systemConfig.help_ENABLE_MODEL_CONTEXT",
  CHAT_ENABLED: "systemConfig.help_CHAT_ENABLED",
  CHAT_ONLY_MODE: "systemConfig.help_CHAT_ONLY_MODE",
  ELECTRIC_URL: "systemConfig.help_ELECTRIC_URL",
  IMMUDB_ENABLED: "systemConfig.help_IMMUDB_ENABLED",
  AUDIT_READS: "systemConfig.help_AUDIT_READS",
  THROTTLE_TTL: "systemConfig.help_THROTTLE_TTL",
  THROTTLE_LIMIT: "systemConfig.help_THROTTLE_LIMIT",
  LOG_LEVEL: "systemConfig.help_LOG_LEVEL",
  LOG_PRETTY: "systemConfig.help_LOG_PRETTY",
  CORS_ORIGIN: "systemConfig.help_CORS_ORIGIN",
};

/**
 * The words under a setting. The one the application ships with is shown in the
 * reader's language; one somebody has rewritten is shown as they wrote it.
 */
function settingHelp(key: string, stored: string): string {
  const at = SETTING_HELP[key];
  return at && (english as Record<string, string>)[at] === stored ? t(at) : stored;
}

function SystemConfigPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useQuery<ConfigRow[]>({
    queryKey: ['admin', 'system-config'],
    queryFn: () => apiClient.get('/sys/system-config'),
  });

  // Page-level edit state
  const [isEditing, setIsEditing] = useState(false);
  // draftValues: id → edited value (only non-sensitive, or new sensitive value)
  const [draftValues, setDraftValues] = useState<Record<string, string>>({});
  // draftActive: id → edited is_active
  const [draftActive, setDraftActive] = useState<Record<string, boolean>>({});
  // revealedKeys: sensitive fields where user wants to see input
  const [revealedKeys, setRevealedKeys] = useState<Set<string>>(new Set());
  const [isSaving, setIsSaving] = useState(false);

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

  function startEdit() {
    const values: Record<string, string> = {};
    const actives: Record<string, boolean> = {};
    for (const row of rows) {
      values[row.sys_system_id] = row.is_sensitive ? '' : row.config_value;
      actives[row.sys_system_id] = row.is_active;
    }
    setDraftValues(values);
    setDraftActive(actives);
    setRevealedKeys(new Set());
    setIsEditing(true);
  }

  function cancelEdit() {
    setDraftValues({});
    setDraftActive({});
    setRevealedKeys(new Set());
    setIsEditing(false);
  }

  function hasChanges() {
    if (!isEditing) return false;
    for (const row of rows) {
      const dv = draftValues[row.sys_system_id];
      const da = draftActive[row.sys_system_id];
      if (!row.is_sensitive && dv !== undefined && dv !== row.config_value) return true;
      if (row.is_sensitive && dv !== undefined && dv !== '') return true;
      if (da !== undefined && da !== row.is_active) return true;
    }
    return false;
  }

  async function handleSave() {
    setIsSaving(true);
    const patches: Promise<void>[] = [];
    for (const row of rows) {
      const dv = draftValues[row.sys_system_id];
      const da = draftActive[row.sys_system_id];
      const body: Record<string, unknown> = {};
      if (!row.is_sensitive && dv !== undefined && dv !== row.config_value) body.config_value = dv;
      if (row.is_sensitive && dv !== undefined && dv !== '') body.config_value = dv;
      if (da !== undefined && da !== row.is_active) body.is_active = da;
      if (Object.keys(body).length > 0) {
        patches.push(apiClient.patch(`/sys/system-config/${row.sys_system_id}`, body).then(() => {}));
      }
    }
    try {
      await Promise.all(patches);
      await queryClient.invalidateQueries({ queryKey: ['admin', 'system-config'] });
      toast.success(t('systemConfig.configurationSaved'));
      cancelEdit();
    } catch (err: any) {
      toast.error(errorText(err, t('systemConfig.couldSaveConfiguration')));
    } finally {
      setIsSaving(false);
    }
  }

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
              { label: t('common.administration'), onClick: () => void navigate({ to: '/admin' }) },
              { label: t('adminPages.systemConfiguration') },
            ]}
          />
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
            <Settings className="w-4 h-4 text-primary" />
            <h1 className="font-display text-lg font-semibold">{t('systemConfig.systemConfiguration')}</h1>
            <WindowHelpButton windowName="System Configuration" entityLabel={t('systemConfig.systemConfiguration')} />
          </div>
        </div>
        <ADToolbar
          isDetailView={true}
          isEditing={isEditing}
          hasChanges={hasChanges()}
          isSaving={isSaving}
          onEdit={startEdit}
          onCancelEdit={cancelEdit}
          onSave={() => void handleSave()}
          onRefresh={() => void queryClient.invalidateQueries({ queryKey: ['admin', 'system-config'] })}
        />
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
            <p>{t('systemConfig.failedLoadSystemConfiguration')}</p>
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
                    const isTextArea = row.data_type === 'text';
                    const isBoolean = row.data_type === 'boolean';
                    const isNumber = row.data_type === 'number';
                    const isRevealed = revealedKeys.has(row.sys_system_id);
                    const draftVal = draftValues[row.sys_system_id] ?? '';
                    const activeVal = isEditing
                      ? (draftActive[row.sys_system_id] ?? row.is_active)
                      : row.is_active;

                    return (
                      <div
                        key={row.sys_system_id}
                        className={`px-4 py-4 transition-opacity ${!activeVal ? 'opacity-60' : ''}`}
                      >
                        {/* Row header */}
                        <div className="flex items-start justify-between gap-4 mb-2">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <code className="text-sm font-mono font-medium">{row.config_key}</code>
                              {row.is_sensitive && (
                                <span className="text-xs px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-400">
                                  {t('systemConfig.sensitive')}
                                </span>
                              )}
                              {!activeVal && (
                                <span className="text-xs px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
                                  {t('systemConfig.inactiveUsingEnvVar')}
                                </span>
                              )}
                            </div>
                            {row.description && (
                              <p className="text-xs text-muted-foreground mt-0.5">{settingHelp(row.config_key, row.description)}</p>
                            )}
                          </div>

                          {/* Active toggle — only in edit mode */}
                          {isEditing && (
                            <button
                              type="button"
                              onClick={() =>
                                setDraftActive((prev) => ({ ...prev, [row.sys_system_id]: !activeVal }))
                              }
                              className={`p-1.5 rounded hover:bg-muted transition-colors shrink-0 ${
                                activeVal
                                  ? 'text-green-600 dark:text-green-400'
                                  : 'text-muted-foreground'
                              }`}
                              title={activeVal ? t('systemConfig.deactivateFallBackEnvVar') : t('systemConfig.activateUseDatabaseValue')}
                            >
                              {activeVal ? <Power className="w-3.5 h-3.5" /> : <PowerOff className="w-3.5 h-3.5" />}
                            </button>
                          )}
                        </div>

                        {/* ── View mode ── */}
                        {!isEditing && (
                          <div className="text-sm font-mono text-foreground">
                            {row.is_sensitive ? (
                              <span className="text-muted-foreground">••••••••••••</span>
                            ) : isBoolean ? (
                              <span className={row.config_value === 'true' ? 'text-green-600 dark:text-green-400' : 'text-muted-foreground'}>
                                {t(row.config_value === 'true' ? 'systemConfig.true' : 'systemConfig.false')}
                              </span>
                            ) : (
                              <span className="whitespace-pre-wrap break-all">{row.config_value || <em className="text-muted-foreground not-italic">—</em>}</span>
                            )}
                          </div>
                        )}

                        {/* ── Edit mode: sensitive ── */}
                        {isEditing && row.is_sensitive && (
                          <div className="space-y-1">
                            <input
                              type={isRevealed ? 'text' : 'password'}
                              value={draftVal}
                              onChange={(e) =>
                                setDraftValues((prev) => ({ ...prev, [row.sys_system_id]: e.target.value }))
                              }
                              placeholder={t('systemConfig.typeReplacementValue')}
                              className="w-full px-3 py-1.5 rounded-md border border-primary/50 bg-background text-sm font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            />
                            <div className="flex items-center gap-3">
                              <button
                                type="button"
                                onClick={() => toggleReveal(row.sys_system_id)}
                                className="text-xs text-muted-foreground hover:text-foreground flex items-center gap-1"
                              >
                                {isRevealed ? (
                                  <><EyeOff className="w-3 h-3" /> {t('systemConfig.hide')}</>
                                ) : (
                                  <><Eye className="w-3 h-3" /> {t('systemConfig.show')}</>
                                )}
                              </button>
                              <span className="text-xs text-muted-foreground">
                                {t('systemConfig.existingValueShownLeaveBlank')}
                              </span>
                            </div>
                          </div>
                        )}

                        {/* ── Edit mode: textarea ── */}
                        {isEditing && !row.is_sensitive && isTextArea && (
                          <textarea
                            value={draftVal}
                            onChange={(e) =>
                              setDraftValues((prev) => ({ ...prev, [row.sys_system_id]: e.target.value }))
                            }
                            rows={4}
                            className="w-full mt-1 px-3 py-2 rounded-md border border-primary/50 bg-background text-sm font-mono resize-y min-h-[6rem] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          />
                        )}

                        {/* ── Edit mode: boolean ── */}
                        {isEditing && !row.is_sensitive && isBoolean && (
                          <select
                            value={draftVal}
                            onChange={(e) =>
                              setDraftValues((prev) => ({ ...prev, [row.sys_system_id]: e.target.value }))
                            }
                            className="mt-1 px-3 py-1.5 rounded-md border border-primary/50 bg-background text-sm"
                          >
                            <option value="true">{t('systemConfig.true')}</option>
                            <option value="false">{t('systemConfig.false')}</option>
                          </select>
                        )}

                        {/* ── Edit mode: number ── */}
                        {isEditing && !row.is_sensitive && isNumber && (
                          <input
                            type="number"
                            value={draftVal}
                            min={0}
                            onChange={(e) =>
                              setDraftValues((prev) => ({ ...prev, [row.sys_system_id]: e.target.value }))
                            }
                            className="w-full mt-1 px-3 py-1.5 rounded-md border border-primary/50 bg-background text-sm font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          />
                        )}

                        {/* ── Edit mode: text string ── */}
                        {isEditing && !row.is_sensitive && !isTextArea && !isBoolean && !isNumber && (
                          <input
                            type="text"
                            value={draftVal}
                            onChange={(e) =>
                              setDraftValues((prev) => ({ ...prev, [row.sys_system_id]: e.target.value }))
                            }
                            className="w-full mt-1 px-3 py-1.5 rounded-md border border-primary/50 bg-background text-sm font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
