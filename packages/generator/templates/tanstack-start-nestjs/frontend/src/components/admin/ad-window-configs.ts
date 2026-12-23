import type { FieldMetadata } from "@/hooks/use-entities";
import {
  SYS_COLUMN_FORM_FIELDS,
  SYS_COLUMN_GRID_FIELDS,
  SYS_ELEMENT_FORM_FIELDS,
  SYS_ELEMENT_GRID_FIELDS,
  SYS_FIELD_FORM_FIELDS,
  SYS_FIELD_GRID_FIELDS,
  SYS_REFERENCE_FORM_FIELDS,
  SYS_REFERENCE_GRID_FIELDS,
  SYS_TAB_FORM_FIELDS,
  SYS_TAB_GRID_FIELDS,
  SYS_TABLE_FORM_FIELDS,
  SYS_TABLE_GRID_FIELDS,
  SYS_WINDOW_FORM_FIELDS,
  SYS_WINDOW_GRID_FIELDS,
} from "./ad-field-definitions";
import { t } from "@/lib/translate";

// ============================================================================
// Types
// ============================================================================

export interface ADWindowConfig {
  id: string;
  title: string;
  sidebarLabel: string;
  levels: ADLevel[];
}

export interface ADLevel {
  id: string;
  label: string;
  /** The title of a list of them. An administrative level has none, and its label is made plural. */
  plural?: string;
  endpoint: string;
  idField: string;
  nameField: string;
  parentField?: string;
  searchField?: string;
  formFields: FieldMetadata[];
  gridFields: FieldMetadata[];
  childTabs?: ADChildTabConfig[];
  /** Yes/No columns that can be switched in the list itself, a row at a time. */
  listSwitches?: Array<{
    column: string;
    label: string;
    appliesTo?: (row: Record<string, unknown>) => boolean;
    /** How the change is reported, after the row's name. */
    said: { on: string; off: string };
  }>;
  /** Optional: when set, overrides admin-style URL construction.
   *  Detail URL → `${baseRoutePath}/${id}`, List URL → `${baseRoutePath}` */
  baseRoutePath?: string;
}

export interface ADChildTabConfig {
  id: string;
  label: string;
  level: ADLevel;
  badge?: "count";
}

// ---------------------------------------------------------------------------
// Metadata-driven URL construction
// level.id (e.g. 'window', 'tab') is the canonical key — it maps directly to
// the sys_<id> table name in the Application Dictionary.
// ---------------------------------------------------------------------------

export interface ParentContext {
  level: ADLevel;
  id: string;
}

/** /admin/window/$id  or  /admin/window/$wId/tab/$tId  etc.
 *  When level.baseRoutePath is set (e.g. bus entities), uses `${baseRoutePath}/${id}` instead.
 *  Child entities with a parent context nest under the parent's route. */
export function buildAdminDetailUrl(
  parentCtx: ParentContext[],
  level: ADLevel,
  id: string
): string {
  if (level.baseRoutePath) {
    if (parentCtx.length > 0) {
      const parent = parentCtx[parentCtx.length - 1];
      if (parent.level.baseRoutePath) {
        return `${parent.level.baseRoutePath}/${parent.id}${level.baseRoutePath}/${id}`;
      }
    }
    return `${level.baseRoutePath}/${id}`;
  }
  const parts = parentCtx.flatMap(({ level: l, id: i }) => [l.id, i]);
  parts.push(level.id, id);
  return "/admin/" + parts.join("/");
}

/** /admin/windows  or  /admin/window/$wId/tabs  etc.
 *  When level.baseRoutePath is set, returns `${baseRoutePath}` (the list route itself).
 *  Child entities with a parent context nest under the parent's route. */
export function buildAdminListUrl(parentCtx: ParentContext[], level: ADLevel): string {
  if (level.baseRoutePath) {
    if (parentCtx.length > 0) {
      const parent = parentCtx[parentCtx.length - 1];
      if (parent.level.baseRoutePath) {
        return `${parent.level.baseRoutePath}/${parent.id}${level.baseRoutePath}`;
      }
    }
    return level.baseRoutePath;
  }
  const parts = parentCtx.flatMap(({ level: l, id: i }) => [l.id, i]);
  parts.push(level.id + "s");
  return "/admin/" + parts.join("/");
}

// ============================================================================
// Level Definitions
// ============================================================================

export const TABLE_LEVEL: ADLevel = {
  id: "table",
  get label() {
    return t("adLevels.table");
  },
  endpoint: "/sys/tables",
  idField: "sys_table_id",
  nameField: "name",
  searchField: "name",
  formFields: SYS_TABLE_FORM_FIELDS,
  gridFields: SYS_TABLE_GRID_FIELDS,
};

export const COLUMN_LEVEL: ADLevel = {
  id: "column",
  get label() {
    return t("adLevels.column");
  },
  endpoint: "/sys/columns",
  idField: "sys_column_id",
  nameField: "name",
  parentField: "tableId",
  searchField: "name",
  formFields: SYS_COLUMN_FORM_FIELDS,
  gridFields: SYS_COLUMN_GRID_FIELDS,
};

export const WINDOW_LEVEL: ADLevel = {
  id: "window",
  get label() {
    return t("adLevels.window");
  },
  endpoint: "/sys/windows",
  idField: "sys_window_id",
  nameField: "name",
  searchField: "name",
  formFields: SYS_WINDOW_FORM_FIELDS,
  gridFields: SYS_WINDOW_GRID_FIELDS,
  listSwitches: [
    {
      column: "is_mobile",
      get label() {
        return t("adLevels.showMobileApp");
      },
      // The application's own administrative windows hold no business records.
      appliesTo: (row) => row.entity_type !== "S",
      said: { get on() {
                return t("adLevels.nowMobileApp");
              }, get off() {
                                                       return t("adLevels.noLongerMobileApp");
                                                     } },
    },
  ],
};

export const TAB_LEVEL: ADLevel = {
  id: "tab",
  get label() {
    return t("adLevels.tab");
  },
  endpoint: "/sys/tabs",
  idField: "sys_tab_id",
  nameField: "name",
  parentField: "windowId",
  searchField: "name",
  formFields: SYS_TAB_FORM_FIELDS,
  gridFields: SYS_TAB_GRID_FIELDS,
};

export const FIELD_LEVEL: ADLevel = {
  id: "field",
  get label() {
    return t("adLevels.field");
  },
  endpoint: "/sys/fields",
  idField: "sys_field_id",
  nameField: "name",
  parentField: "tabId",
  searchField: "name",
  formFields: SYS_FIELD_FORM_FIELDS,
  gridFields: SYS_FIELD_GRID_FIELDS,
};

export const REFERENCE_LEVEL: ADLevel = {
  id: "reference",
  get label() {
    return t("adLevels.reference");
  },
  endpoint: "/sys/references",
  idField: "sys_reference_id",
  nameField: "name",
  searchField: "name",
  formFields: SYS_REFERENCE_FORM_FIELDS,
  gridFields: SYS_REFERENCE_GRID_FIELDS,
};

export const ELEMENT_LEVEL: ADLevel = {
  id: "element",
  get label() {
    return t("adLevels.element");
  },
  endpoint: "/sys/elements",
  idField: "sys_element_id",
  nameField: "name",
  searchField: "name",
  formFields: SYS_ELEMENT_FORM_FIELDS,
  gridFields: SYS_ELEMENT_GRID_FIELDS,
};

// ============================================================================
// Wire up child tabs
// ============================================================================

TABLE_LEVEL.childTabs = [{ id: "column", get label() {
                                           return t("adLevels.column");
                                         }, level: COLUMN_LEVEL, badge: "count" }];

WINDOW_LEVEL.childTabs = [{ id: "tab", get label() {
                                         return t("adLevels.tab");
                                       }, level: TAB_LEVEL, badge: "count" }];

TAB_LEVEL.childTabs = [{ id: "field", get label() {
                                        return t("adLevels.field");
                                      }, level: FIELD_LEVEL, badge: "count" }];

// ============================================================================
// Window Configs
// ============================================================================

export const TABLE_AND_COLUMN_CONFIG: ADWindowConfig = {
  id: "table-and-column",
  get title() {
    return t("adLevels.tableAndColumn");
  },
  get sidebarLabel() {
    return t("adLevels.tableAndColumn");
  },
  levels: [TABLE_LEVEL, COLUMN_LEVEL],
};

export const WINDOW_TAB_FIELD_CONFIG: ADWindowConfig = {
  id: "window-tab-field",
  get title() {
    return t("adLevels.windowTabField");
  },
  get sidebarLabel() {
    return t("adLevels.windowTabField");
  },
  levels: [WINDOW_LEVEL, TAB_LEVEL, FIELD_LEVEL],
};

export const REFERENCE_CONFIG: ADWindowConfig = {
  id: "reference",
  get title() {
    return t("adLevels.reference");
  },
  get sidebarLabel() {
    return t("adLevels.reference");
  },
  levels: [REFERENCE_LEVEL],
};

export const ELEMENT_CONFIG: ADWindowConfig = {
  id: "element",
  get title() {
    return t("adLevels.element");
  },
  get sidebarLabel() {
    return t("adLevels.element");
  },
  levels: [ELEMENT_LEVEL],
};
