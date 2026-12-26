/**
 * Application Dictionary — Entity Categories
 *
 * Maintains the categories the dashboard groups business entities by, and lets
 * an administrator move entities between them.
 *
 */

import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  Loader2,
  Pencil,
  Plus,
  Star,
  Tags,
  Trash2,
  X,
} from 'lucide-react';
import { ADSidebar } from '@/components/admin/ad-sidebar';
import { ADBreadcrumb } from '@/components/admin/ad-breadcrumb';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { apiClient } from '@/lib/api-client';
import { useLabels } from '@/lib/labels';
import { Icon } from '@/components/ui/icon';
import { t } from '@/lib/translate';

export const Route = createFileRoute('/admin/categories')({
  component: CategoriesPage,
});

interface Category {
  sys_category_id: string;
  name: string;
  code: string;
  description: string | null;
  icon: string | null;
  color: string | null;
  seq_no: number;
  is_default: boolean;
  is_active: boolean;
}

interface TableRow {
  sys_table_id: string;
  table_name: string;
  name: string;
  i18n_key?: string | null;
  description?: string | null;
  sys_category_id?: string | null;
}

interface CategoryForm {
  name: string;
  code: string;
  description: string;
  icon: string;
  color: string;
  seq_no: number;
  is_default: boolean;
  is_active: boolean;
}

const EMPTY_FORM: CategoryForm = {
  name: '',
  code: '',
  description: '',
  icon: '',
  color: '',
  seq_no: 0,
  is_default: false,
  is_active: true,
};

/**
 * Inline style for the colour preview swatch.
 *
 * Built in a helper rather than written as an inline object literal because a
 * doubled brace in JSX would be read as a template expression when this file is
 * generated.
 */
function swatch(color: string): React.CSSProperties {
  return { backgroundColor: color };
}

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
}

function CategoriesPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<Category | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<CategoryForm>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);

  const categoriesQuery = useQuery({
    queryKey: ['admin', 'categories'],
    queryFn: () =>
      apiClient.get<{ data: Category[] }>('/sys/categories', { includeInactive: 'true' }),
  });

  const labels = useLabels();
  const tablesQuery = useQuery({
    queryKey: ['admin', 'categories', 'tables'],
    queryFn: () => apiClient.get<{ data: TableRow[] }>('/sys/tables', { limit: 500 }),
  });

  const categories = useMemo(
    () =>
      [...(categoriesQuery.data?.data ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
    [categoriesQuery.data],
  );

  const businessTables = useMemo(
    () =>
      (tablesQuery.data?.data ?? [])
        .filter((t) => t.table_name?.startsWith('bus_'))
        .map((t) => ({ ...t, name: labels.name(t.i18n_key, t.table_name) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [tablesQuery.data, labels],
  );

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['admin', 'categories'] });
    queryClient.invalidateQueries({ queryKey: ['dashboard', 'categories'] });
  };

  const saveMutation = useMutation({
    mutationFn: async (payload: CategoryForm & { id?: string }) => {
      const body = {
        name: payload.name.trim(),
        code: payload.code.trim() || slugify(payload.name),
        description: payload.description.trim() || null,
        icon: payload.icon.trim() || null,
        color: payload.color.trim() || null,
        seq_no: Number(payload.seq_no) || 0,
        is_default: payload.is_default,
        is_active: payload.is_active,
      };
      return payload.id
        ? apiClient.put(`/sys/categories/${payload.id}`, body)
        : apiClient.post('/sys/categories', body);
    },
    onSuccess: () => {
      invalidate();
      closeForm();
    },
    onError: (error: any) => {
      setFormError(error?.message ?? t('categories.couldSaveCategory'));
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => apiClient.delete(`/sys/categories/${id}`),
    onSuccess: invalidate,
  });

  const assignMutation = useMutation({
    mutationFn: ({ tableId, categoryId }: { tableId: string; categoryId: string }) =>
      categoryId
        ? apiClient.post(`/sys/categories/${categoryId}/entities`, { tableIds: [tableId] })
        : apiClient.post('/sys/categories/unassign', { tableIds: [tableId] }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'categories', 'tables'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard', 'categories'] });
    },
  });

  // Keep the code field in step with the name until the user edits it directly.
  const [codeTouched, setCodeTouched] = useState(false);
  useEffect(() => {
    if (!codeTouched && !editing) {
      setForm((prev) => ({ ...prev, code: slugify(prev.name) }));
    }
  }, [form.name, codeTouched, editing]);

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setCodeTouched(false);
    setFormError(null);
    setShowForm(true);
  }

  function openEdit(category: Category) {
    setEditing(category);
    setForm({
      name: category.name,
      code: category.code,
      description: category.description ?? '',
      icon: category.icon ?? '',
      color: category.color ?? '',
      seq_no: category.seq_no,
      is_default: category.is_default,
      is_active: category.is_active,
    });
    setCodeTouched(true);
    setFormError(null);
    setShowForm(true);
  }

  function closeForm() {
    setShowForm(false);
    setEditing(null);
    setForm(EMPTY_FORM);
    setFormError(null);
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!form.name.trim()) {
      setFormError(t('common.nameIsRequired'));
      return;
    }
    saveMutation.mutate({ ...form, id: editing?.sys_category_id });
  }

  const isLoading = categoriesQuery.isLoading || tablesQuery.isLoading;

  return (
      <div className="p-6 space-y-6" data-testid="admin-categories">
        <ADBreadcrumb levels={[
          { label: t('common.administration'), onClick: () => void navigate({ to: '/admin' }) },
          { label: t('adminPages.entityCategories') },
        ]} />
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <Tags className="w-6 h-6 text-primary" />
            <div>
              <h1 className="text-2xl font-semibold">{t('categories.entityCategories')}</h1>
              <p className="text-sm text-muted-foreground mt-1">
                {t('categories.groupBusinessEntitiesIntoSections')}
              </p>
            </div>
          </div>
          <Button onClick={openCreate} data-testid="new-category">
            <Plus className="w-4 h-4 me-2" />
            {t('categories.newCategory')}
          </Button>
        </div>

        {/* ---- Category form ------------------------------------------- */}
        {showForm && (
          <Card data-testid="category-form">
            <CardHeader className="flex flex-row items-center justify-between">
              <CardTitle>{editing ? t('categories.edit', { name: editing.name }) : t('categories.newCategory')}</CardTitle>
              <Button variant="ghost" size="sm" onClick={closeForm} aria-label={t('common.close')}>
                <X className="w-4 h-4" />
              </Button>
            </CardHeader>
            <CardContent>
              <form onSubmit={submit} className="grid gap-4 md:grid-cols-2">
                <label className="flex flex-col gap-1.5">
                  <span className="text-sm font-medium">
                    {t('common.name')} <span className="text-destructive">*</span>
                  </span>
                  <input
                    name="name"
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="swiss-input h-9 px-3 text-sm"
                    placeholder={t('categories.compoundManagement')}
                  />
                  <span className="text-xs text-muted-foreground">
                    {t('categories.shownGroupHeadingDashboardSort')}
                  </span>
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-sm font-medium">{t('categories.code')}</span>
                  <input
                    name="code"
                    value={form.code}
                    onChange={(e) => {
                      setCodeTouched(true);
                      setForm({ ...form, code: e.target.value });
                    }}
                    className="swiss-input h-9 px-3 text-sm font-mono"
                    placeholder="compound-management"
                  />
                  <span className="text-xs text-muted-foreground">
                    {t('categories.stableIdentifierDerivedNameWhen')}
                  </span>
                </label>

                <label className="flex flex-col gap-1.5 md:col-span-2">
                  <span className="text-sm font-medium">{t('common.description')}</span>
                  <textarea
                    name="description"
                    rows={2}
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    className="swiss-input px-3 py-2 text-sm"
                    placeholder={t('categories.registrationStructuralDataCompounds')}
                  />
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-sm font-medium">{t('categories.icon')}</span>
                  <input
                    name="icon"
                    value={form.icon}
                    onChange={(e) => setForm({ ...form, icon: e.target.value })}
                    className="swiss-input h-9 px-3 text-sm"
                    placeholder="FlaskConical"
                  />
                  <span className="text-xs text-muted-foreground">
                    {t('categories.anyLucideReactIconName')}
                  </span>
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-sm font-medium">{t('categories.colour')}</span>
                  <div className="flex items-center gap-2">
                    <input
                      name="color"
                      value={form.color}
                      onChange={(e) => setForm({ ...form, color: e.target.value })}
                      className="swiss-input h-9 px-3 text-sm flex-1 font-mono"
                      placeholder="#6366f1"
                    />
                    {form.color && (
                      <span
                        className="w-9 h-9 rounded-md border border-border flex-shrink-0"
                        style={swatch(form.color)}
                        aria-hidden
                      />
                    )}
                  </div>
                </label>

                <label className="flex flex-col gap-1.5">
                  <span className="text-sm font-medium">{t('categories.sequence')}</span>
                  <input
                    name="seq_no"
                    type="number"
                    value={form.seq_no}
                    onChange={(e) => setForm({ ...form, seq_no: Number(e.target.value) })}
                    className="swiss-input h-9 px-3 text-sm"
                  />
                  <span className="text-xs text-muted-foreground">
                    {t('categories.orderingHintAdminListings')}
                  </span>
                </label>

                <div className="flex flex-col gap-2 justify-center">
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={form.is_default}
                      onChange={(e) => setForm({ ...form, is_default: e.target.checked })}
                    />
                    {t('categories.defaultCategoryUncategorisedEntities')}
                  </label>
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={form.is_active}
                      onChange={(e) => setForm({ ...form, is_active: e.target.checked })}
                    />
                    {t('common.active')}
                  </label>
                </div>

                {formError && (
                  <p className="md:col-span-2 text-sm text-destructive flex items-center gap-2">
                    <AlertCircle className="w-4 h-4" />
                    {formError}
                  </p>
                )}

                <div className="md:col-span-2 flex gap-2">
                  <Button type="submit" disabled={saveMutation.isPending}>
                    {saveMutation.isPending ? (
                      <Loader2 className="w-4 h-4 me-2 animate-spin" />
                    ) : (
                      <Check className="w-4 h-4 me-2" />
                    )}
                    {editing ? t('categories.saveChanges') : t('categories.createCategory')}
                  </Button>
                  <Button type="button" variant="outline" onClick={closeForm}>
                    {t('common.cancel')}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        )}

        {/* ---- Category list ------------------------------------------- */}
        {isLoading ? (
          <div className="flex items-center gap-2 text-muted-foreground p-8">
            <Loader2 className="w-4 h-4 animate-spin" />
            {t('categories.loadingCategories')}
          </div>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>{t('categories.categories', { count: categories.length })}</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <table className="w-full text-sm" data-testid="categories-table">
                <thead className="border-b border-border">
                  <tr className="text-start text-muted-foreground">
                    <th className="px-4 py-2 font-medium">{t('common.name')}</th>
                    <th className="px-4 py-2 font-medium">{t('categories.code')}</th>
                    <th className="px-4 py-2 font-medium">{t('common.description')}</th>
                    <th className="px-4 py-2 font-medium">{t('common.entities')}</th>
                    <th className="px-4 py-2 font-medium w-24">{t('common.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {categories.map((category) => {
                    const count = businessTables.filter(
                      (t) => t.sys_category_id === category.sys_category_id,
                    ).length;
                    return (
                      <tr
                        key={category.sys_category_id}
                        className="border-b border-border last:border-0"
                        data-testid={`category-row-${category.code}`}
                      >
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2">
                            {category.icon && (
                              <Icon name={category.icon} size={16} className="text-primary" />
                            )}
                            <span className="font-medium">{category.name}</span>
                            {category.is_default && (
                              <Star className="w-3.5 h-3.5 text-amber-500" aria-label={t('categories.default')} />
                            )}
                            {!category.is_active && (
                              <span className="text-xs text-muted-foreground">{t('categories.inactive')}</span>
                            )}
                          </div>
                        </td>
                        <td className="px-4 py-2.5 font-mono text-xs text-muted-foreground">
                          {category.code}
                        </td>
                        <td className="px-4 py-2.5 text-muted-foreground max-w-md truncate">
                          {category.description ?? '—'}
                        </td>
                        <td className="px-4 py-2.5 tabular-nums">{count}</td>
                        <td className="px-4 py-2.5">
                          <div className="flex gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => openEdit(category)}
                              aria-label={t('categories.edit2', { name: category.name })}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => deleteMutation.mutate(category.sys_category_id)}
                              aria-label={t('categories.delete', { name: category.name })}
                            >
                              <Trash2 className="w-3.5 h-3.5 text-destructive" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {categories.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-muted-foreground">
                        {t('categories.noCategoriesYetCreateOne')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
        )}

        {/* ---- Entity assignment --------------------------------------- */}
        {!isLoading && (
          <Card>
            <CardHeader>
              <CardTitle>{t('categories.entityAssignment', { count: businessTables.length })}</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <table className="w-full text-sm" data-testid="assignment-table">
                <thead className="border-b border-border">
                  <tr className="text-start text-muted-foreground">
                    <th className="px-4 py-2 font-medium">{t('common.entity')}</th>
                    <th className="px-4 py-2 font-medium">{t('common.table')}</th>
                    <th className="px-4 py-2 font-medium w-72">{t('categories.category')}</th>
                  </tr>
                </thead>
                <tbody>
                  {businessTables.map((table) => (
                    <tr
                      key={table.sys_table_id}
                      className="border-b border-border last:border-0"
                      data-testid={`assign-row-${table.table_name}`}
                    >
                      <td className="px-4 py-2.5 font-medium">{table.name}</td>
                      <td className="px-4 py-2.5 font-mono text-xs text-muted-foreground">
                        {table.table_name}
                      </td>
                      <td className="px-4 py-2.5">
                        <select
                          className="swiss-input h-8 px-2 text-sm w-full"
                          value={table.sys_category_id ?? ''}
                          onChange={(e) =>
                            assignMutation.mutate({
                              tableId: table.sys_table_id,
                              categoryId: e.target.value,
                            })
                          }
                          aria-label={t('categories.categoryFor', { name: table.name })}
                        >
                          <option value="">{t('categories.uncategorized')}</option>
                          {categories
                            .filter((c) => c.is_active)
                            .map((c) => (
                              <option key={c.sys_category_id} value={c.sys_category_id}>
                                {c.name}
                              </option>
                            ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        )}
      </div>
  );
}
