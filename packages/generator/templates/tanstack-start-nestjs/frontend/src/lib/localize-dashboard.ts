import type { Labels } from "@/lib/labels";

interface Group {
  code: string;
  name: string;
  i18n_key?: string | null;
  sys_category_id: string | null;
  entities: Array<{
    name: string;
    table_name: string;
    description?: string | null;
    i18n_key?: string | null;
  }>;
}

const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

/**
 * The categories and entities of `/sys/categories/dashboard`, called and ordered
 * by what the i18n files call them. The sidebar and the dashboard both draw this
 * answer. The entities with no category come last, whatever they are called.
 */
export function localizeDashboard<T extends { data: Group[] }>(labels: Labels, dashboard: T): T {
  const data = dashboard.data.map((group) => ({
    ...group,
    // "Uncategorized" is the screen's own word for having no category.
    name: group.sys_category_id ? labels.name(group.i18n_key, group.code) : group.name,
    entities: group.entities
      .map((entity) => ({
        ...entity,
        name: labels.name(entity.i18n_key, entity.table_name),
        description: labels.text(entity.i18n_key, "about", entity.description),
      }))
      .sort(byName),
  }));
  data.sort(
    (a, b) => Number(!a.sys_category_id) - Number(!b.sys_category_id) || byName(a, b)
  );
  return { ...dashboard, data };
}
