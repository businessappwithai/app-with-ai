import type { FieldMetadata } from "@/hooks/use-entities";
import { t, type UiKey } from "@/lib/translate";

function field(
  column_name: string,
  name: UiKey,
  sys_reference_id: number,
  opts: Partial<FieldMetadata> = {}
): FieldMetadata {
  const base: FieldMetadata = {
    sys_field_id: `ad-${column_name}`,
    column_name,
    // Read while a screen is drawn, so it is in the language of that moment.
    get name() {
      return t(name);
    },
    sys_reference_id,
    is_mandatory: false,
    is_displayed: true,
    is_displayed_grid: true,
    is_read_only: false,
    seq_no: 0,
    seq_no_grid: 0,
  };
  // Not a spread: that would read the getters in `opts` while this module loads.
  return Object.defineProperties(base, Object.getOwnPropertyDescriptors(opts));
}

const REF = {
  STRING: 10,
  INTEGER: 11,
  AMOUNT: 12,
  ID: 13,
  TEXT: 14,
  DATE: 15,
  DATETIME: 16,
  LIST: 17,
  TABLE: 18,
  TABLE_DIRECT: 19,
  YES_NO: 20,
  URL: 24,
};

// Extra opts to turn any field into a sys_reference dropdown selector
const SYS_REF_LOOKUP: Partial<FieldMetadata> = {
  ref_endpoint: "/sys/references",
  ref_id_field: "sys_reference_id",
  ref_label_field: "name",
};

// Static option lists for fixed enums
const WINDOW_TYPE_OPTIONS = [
  { value: "M", get label() {
                  return t("adFields.maintain");
                } },
  { value: "T", get label() {
                  return t("adFields.transaction");
                } },
  { value: "Q", get label() {
                  return t("adFields.query");
                } },
];

const ACCESS_LEVEL_OPTIONS = [
  { value: "M", get label() {
                  return t("adFields.maintain");
                } },
  { value: "T", get label() {
                  return t("adFields.transaction");
                } },
  { value: "Q", get label() {
                  return t("adFields.query");
                } },
  { value: "A", get label() {
                  return t("adFields.adminOnly");
                } },
];

const ENTITY_TYPE_OPTIONS = [
  { value: "D", get label() {
                  return t("adFields.dictionary");
                } },
  { value: "S", get label() {
                  return t("adFields.system");
                } },
  { value: "U", get label() {
                  return t("adFields.user");
                } },
  { value: "C", get label() {
                  return t("adFields.custom");
                } },
];

// AD_Field.ObscureType in iDempiere: how much of a value the field shows.
const OBSCURE_TYPE_OPTIONS = [
  { value: "904", get label() {
                    return t("adFields.obscureDigitsButLast4");
                  } },
  { value: "944", get label() {
                    return t("adFields.obscureDigitsButFirstLast");
                  } },
  { value: "A04", get label() {
                    return t("adFields.obscureAlphanumericButLast4");
                  } },
  { value: "A44", get label() {
                    return t("adFields.obscureAlphanumericButFirstLast");
                  } },
];

/*
 * Compiere's logic syntax, said once and shown under each of the three logic
 * fields (and the column's two). The server refuses an expression that does
 * not parse, with the reason, so this is the grammar the save is held to.
 */
const logicSyntax = () => t("adFields.logicSyntax");

const VALIDATION_TYPE_OPTIONS = [
  { value: "S", get label() {
                  return t("adFields.simpleNoValidation");
                } },
  { value: "L", get label() {
                  return t("adFields.listSysRefListItems");
                } },
  { value: "T", get label() {
                  return t("adFields.tableReferenceTable");
                } },
];

// ============================================================================
// sys_table
// ============================================================================

export const SYS_TABLE_FORM_FIELDS: FieldMetadata[] = [
  field("table_name", "adFields.dbTableName", REF.STRING, {
    is_mandatory: true,
    seq_no: 10,
    field_length: 100,
    is_read_only: true,
  }),
  field("name", "adFields.name", REF.STRING, { is_mandatory: true, seq_no: 20, field_length: 100 }),
  field("description", "adFields.description", REF.TEXT, { seq_no: 30 }),
  field("icon", "adFields.icon", REF.STRING, { seq_no: 40, field_length: 100 }),
  field("access_level", "adFields.accessLevel", REF.LIST, { seq_no: 50, options: ACCESS_LEVEL_OPTIONS }),
  field("is_active", "adFields.active", REF.YES_NO, { seq_no: 60 }),
  field("is_view", "adFields.view", REF.YES_NO, { seq_no: 70 }),
  field("is_document", "adFields.document", REF.YES_NO, { seq_no: 80 }),
  field("is_high_volume", "adFields.highVolume", REF.YES_NO, { seq_no: 90 }),
  field("is_changelog", "adFields.maintainChangeLog", REF.YES_NO, { seq_no: 100 }),
  field("entity_type", "adFields.entityType", REF.LIST, {
    seq_no: 110,
    options: ENTITY_TYPE_OPTIONS,
    is_read_only: true,
  }),
];

export const SYS_TABLE_GRID_FIELDS: FieldMetadata[] = [
  field("table_name", "adFields.dbTableName", REF.STRING, { seq_no_grid: 10 }),
  field("name", "adFields.name", REF.STRING, { seq_no_grid: 20 }),
  field("description", "adFields.description", REF.STRING, { seq_no_grid: 30 }),
  field("is_active", "adFields.active", REF.YES_NO, { seq_no_grid: 40 }),
];

// ============================================================================
// sys_column
// ============================================================================

export const SYS_COLUMN_FORM_FIELDS: FieldMetadata[] = [
  field("column_name", "adFields.dbColumnName", REF.STRING, {
    is_mandatory: true,
    seq_no: 10,
    field_length: 100,
    is_read_only: true,
  }),
  field("name", "adFields.name", REF.STRING, { is_mandatory: true, seq_no: 20, field_length: 100 }),
  field("description", "adFields.description", REF.TEXT, { seq_no: 30 }),
  field("sys_reference_id", "adFields.referenceType", REF.TABLE, {
    is_mandatory: true,
    seq_no: 40,
    is_read_only: true,
    ...SYS_REF_LOOKUP,
  }),
  field("field_length", "adFields.length", REF.INTEGER, { seq_no: 50 }),
  field("default_value", "adFields.defaultValue", REF.STRING, { seq_no: 60, field_length: 255 }),
  field("is_key", "adFields.key", REF.YES_NO, { seq_no: 70 }),
  field("is_parent", "adFields.parentLink", REF.YES_NO, { seq_no: 80 }),
  field("is_mandatory", "adFields.mandatory", REF.YES_NO, { seq_no: 90 }),
  field("is_updateable", "adFields.updateable", REF.YES_NO, { seq_no: 100 }),
  field("is_identifier", "adFields.identifier", REF.YES_NO, { seq_no: 110 }),
  field("is_selection_column", "adFields.selectionColumn", REF.YES_NO, { seq_no: 120 }),
  field("is_encrypted", "adFields.encrypted", REF.YES_NO, { seq_no: 130 }),
  field("seq_no", "adFields.sequence", REF.INTEGER, { seq_no: 140 }),
  // Column logic — inherited by every field over this column, unless the
  // field carries its own.
  field("read_only_logic", "adFields.readOnlyLogic", REF.TEXT, {
    seq_no: 142,
    get help() {
      return t("adFields.columnCannotChangedWhileTrue", { logicSyntax: logicSyntax() });
    },
  }),
  field("mandatory_logic", "adFields.mandatoryLogic", REF.TEXT, {
    seq_no: 144,
    get help() {
      return t("adFields.columnMustValueWhileTrue", { logicSyntax: logicSyntax() });
    },
  }),
  field("computed_kind", "adFields.computedKind", REF.LIST, {
    seq_no: 146,
    options: [
      { value: "calculated", get label() {
                               return t("adFields.calculated");
                             } },
      { value: "rollup", get label() {
                           return t("adFields.rollup");
                         } },
    ],
    get help() {
      return t("adFields.whetherColumnsValueDerivedCalculated");
    },
  }),
  field("computed_expression", "adFields.expression", REF.TEXT, {
    seq_no: 147,
    get help() {
      return t("adFields.formulaRollupDefinitionMustNon");
    },
  }),
  field("is_active", "adFields.active", REF.YES_NO, { seq_no: 150 }),
];

export const SYS_COLUMN_GRID_FIELDS: FieldMetadata[] = [
  field("column_name", "adFields.dbColumnName", REF.STRING, { seq_no_grid: 10 }),
  field("name", "adFields.name", REF.STRING, { seq_no_grid: 20 }),
  field("sys_reference_id", "adFields.referenceType", REF.TABLE, { seq_no_grid: 30, ...SYS_REF_LOOKUP }),
  field("is_mandatory", "adFields.mandatory", REF.YES_NO, { seq_no_grid: 40 }),
  field("is_key", "adFields.key", REF.YES_NO, { seq_no_grid: 50 }),
  field("is_active", "adFields.active", REF.YES_NO, { seq_no_grid: 60 }),
];

// ============================================================================
// sys_window
// ============================================================================

export const SYS_WINDOW_FORM_FIELDS: FieldMetadata[] = [
  field("name", "adFields.name", REF.STRING, { is_mandatory: true, seq_no: 10, field_length: 100 }),
  field("description", "adFields.description", REF.TEXT, { seq_no: 20 }),
  field("help", "adFields.help", REF.TEXT, { seq_no: 30 }),
  field("window_type", "adFields.windowType", REF.LIST, { seq_no: 40, options: WINDOW_TYPE_OPTIONS }),
  field("is_sales_transaction", "adFields.salesTransaction", REF.YES_NO, { seq_no: 50 }),
  field("is_default", "adFields.default", REF.YES_NO, { seq_no: 60 }),
  field("is_mobile", "adFields.showMobileApp", REF.YES_NO, {
    seq_no: 61,
    get description() {
      return t("adFields.offersWindowsRecordsPhoneApp");
    },
  }),
  // Which rows every list for this window shows, and in what order. Neither
  // holds SQL — see backend/src/modules/bus/window-list-defaults.ts for the two
  // grammars, both parsed against the entity's own columns before a query is
  // built. Left empty, a list is unfiltered and ordered `updated_at DESC`.
  field("where_clause", "adFields.filter", REF.STRING, {
    seq_no: 62,
    field_length: 500,
    get description() {
      return t("adFields.columnOperatorValueCommaSeparated");
    },
  }),
  field("order_by_clause", "adFields.orderBy", REF.STRING, {
    seq_no: 64,
    field_length: 255,
    get description() {
      return t("adFields.columnAscDescCommaSeparated");
    },
  }),
  field("is_active", "adFields.active", REF.YES_NO, { seq_no: 70 }),
  field("entity_type", "adFields.entityType", REF.LIST, {
    seq_no: 80,
    options: ENTITY_TYPE_OPTIONS,
    is_read_only: true,
  }),
];

export const SYS_WINDOW_GRID_FIELDS: FieldMetadata[] = [
  field("name", "adFields.name", REF.STRING, { seq_no_grid: 10 }),
  field("is_mobile", "adFields.mobileApp", REF.YES_NO, { seq_no_grid: 15 }),
  field("description", "adFields.description", REF.STRING, { seq_no_grid: 20 }),
  field("window_type", "adFields.type", REF.STRING, { seq_no_grid: 30 }),
  field("order_by_clause", "adFields.orderBy", REF.STRING, { seq_no_grid: 35 }),
  field("is_active", "adFields.active", REF.YES_NO, { seq_no_grid: 40 }),
];

// ============================================================================
// sys_tab
// ============================================================================

export const SYS_TAB_FORM_FIELDS: FieldMetadata[] = [
  field("name", "adFields.name", REF.STRING, { is_mandatory: true, seq_no: 10, field_length: 100 }),
  field("sys_table_id", "adFields.table", REF.TABLE, {
    is_mandatory: true,
    seq_no: 15,
    ref_endpoint: "/sys/tables",
    ref_id_field: "sys_table_id",
    ref_label_field: "name",
  }),
  field("description", "adFields.description", REF.TEXT, { seq_no: 20 }),
  field("help", "adFields.help", REF.TEXT, { seq_no: 30 }),
  field("tab_level", "adFields.tabLevel", REF.INTEGER, { seq_no: 40 }),
  field("seq_no", "adFields.sequence", REF.INTEGER, { seq_no: 50 }),
  field("is_single_row", "adFields.singleRow", REF.YES_NO, { seq_no: 60 }),
  field("is_translation_tab", "adFields.translationTab", REF.YES_NO, { seq_no: 70 }),
  field("is_read_only", "adFields.readOnly", REF.YES_NO, { seq_no: 80 }),
  field("is_insert_record", "adFields.insertRecord", REF.YES_NO, { seq_no: 90 }),
  field("is_advanced_tab", "adFields.advancedTab", REF.YES_NO, { seq_no: 100 }),
  field("order_by_clause", "adFields.orderBy", REF.STRING, { seq_no: 110, field_length: 255 }),
  field("where_clause", "adFields.whereClause", REF.TEXT, { seq_no: 120 }),
  field("is_active", "adFields.active", REF.YES_NO, { seq_no: 130 }),
];

export const SYS_TAB_GRID_FIELDS: FieldMetadata[] = [
  field("name", "adFields.name", REF.STRING, { seq_no_grid: 10 }),
  field("sys_table_id", "adFields.table", REF.TABLE, {
    seq_no_grid: 15,
    ref_endpoint: "/sys/tables",
    ref_id_field: "sys_table_id",
    ref_label_field: "name",
  }),
  field("tab_level", "adFields.level", REF.INTEGER, { seq_no_grid: 20 }),
  field("seq_no", "adFields.sequence", REF.INTEGER, { seq_no_grid: 30 }),
  field("is_read_only", "adFields.readOnly", REF.YES_NO, { seq_no_grid: 40 }),
  field("is_active", "adFields.active", REF.YES_NO, { seq_no_grid: 50 }),
];

// ============================================================================
// sys_field
// ============================================================================

export const SYS_FIELD_FORM_FIELDS: FieldMetadata[] = [
  // Core — what the field is, and which column it shows.
  field("sys_column_id", "adFields.column", REF.TABLE, {
    is_mandatory: true,
    seq_no: 5,
    ref_endpoint: "/sys/columns",
    ref_id_field: "sys_column_id",
    ref_label_field: "name",
    ref_filter_param: "tableId",
    ref_filter_source: "sys_table_id",
    get help() {
      return t("adFields.columnTabsTableFieldShows");
    },
  }),
  field("name", "adFields.name", REF.STRING, { is_mandatory: true, seq_no: 10, field_length: 100 }),
  field("description", "adFields.description", REF.TEXT, {
    seq_no: 20,
    get help() {
      return t("adFields.shortLineShownUnderField");
    },
  }),
  field("help", "adFields.help", REF.TEXT, {
    seq_no: 30,
    get help() {
      return t("adFields.shownBehindBesideFieldForm");
    },
  }),
  field("sys_field_group_id", "adFields.fieldGroup", REF.TABLE, {
    seq_no: 32,
    ref_endpoint: "/sys/field-groups",
    ref_id_field: "sys_field_group_id",
    ref_label_field: "name",
    ref_filter_param: "tabId",
    ref_filter_source: "sys_tab_id",
    get help() {
      return t("adFields.sectionFormFieldSitsOnly");
    },
  }),
  field("sys_reference_id", "adFields.referenceTypeOverride", REF.TABLE, {
    seq_no: 35,
    ...SYS_REF_LOOKUP,
    get help() {
      return t("adFields.drawsFieldAnotherReferenceType");
    },
  }),
  field("included_tab_id", "adFields.includedTab", REF.TABLE, {
    seq_no: 37,
    ref_endpoint: "/sys/tabs",
    ref_id_field: "sys_tab_id",
    ref_label_field: "name",
    ref_filter_param: "windowId",
    ref_filter_source: "sys_window_id",
    get help() {
      return t("adFields.anotherTabWindowDrawnInside");
    },
  }),
  // Sequence / layout
  // Sequence, Same Line and Column Span are the whole of a form's layout: there
  // is no X or Y position.
  field("seq_no", "adFields.sequence", REF.INTEGER, {
    seq_no: 40,
    get help() {
      return t("adFields.fieldsPlaceFormsOrderLowest");
    },
  }),
  field("seq_no_grid", "adFields.gridSequence", REF.INTEGER, {
    seq_no: 50,
    get help() {
      return t("adFields.columnsPlaceListLowestFirst");
    },
  }),
  field("display_length", "adFields.displayLength", REF.INTEGER, {
    seq_no: 60,
    get help() {
      return t("adFields.howManyCharactersWideInput");
    },
  }),
  field("column_span", "adFields.columnSpan", REF.INTEGER, {
    seq_no: 70,
    get help() {
      return t("adFields.howManySectionsColumnsField");
    },
  }),
  field("num_lines", "adFields.numLines", REF.INTEGER, {
    seq_no: 77,
    get help() {
      return t("adFields.textFieldMoreThanOne");
    },
  }),
  // Display flags
  field("is_displayed", "adFields.displayed", REF.YES_NO, {
    seq_no: 80,
    get help() {
      return t("adFields.whetherFieldFormAll");
    },
  }),
  field("is_displayed_grid", "adFields.displayedInGrid", REF.YES_NO, {
    seq_no: 90,
    get help() {
      return t("adFields.whetherFieldColumnList");
    },
  }),
  field("is_read_only", "adFields.readOnly", REF.YES_NO, {
    seq_no: 100,
    get help() {
      return t("adFields.filledWhenRecordCreatedNever");
    },
  }),
  field("is_same_line", "adFields.sameLine", REF.YES_NO, {
    seq_no: 110,
    get help() {
      return t("adFields.sitsBesideFieldBeforeOff");
    },
  }),
  field("is_heading", "adFields.heading", REF.YES_NO, {
    seq_no: 120,
    get help() {
      return t("adFields.drawnHeadingAcrossSectionNo");
    },
  }),
  field("is_field_only", "adFields.fieldOnlyNoLabel", REF.YES_NO, {
    seq_no: 125,
    get help() {
      return t("adFields.inputDrawnNoLabelBeside");
    },
  }),
  field("is_encrypted", "adFields.encrypted", REF.YES_NO, {
    seq_no: 126,
    get help() {
      return t("adFields.typedIntoPasswordInputMasked");
    },
  }),
  // Defaults
  field("default_value", "adFields.defaultValue", REF.STRING, {
    seq_no: 130,
    field_length: 255,
    get help() {
      return t("adFields.whatNewRecordStartsValue");
    },
  }),
  field("sort_no", "adFields.sortNumber", REF.INTEGER, {
    seq_no: 140,
    get help() {
      return t("adFields.ordersListFieldWhenNothing");
    },
  }),
  field("obscure_type", "adFields.obscureType", REF.LIST, {
    seq_no: 145,
    options: OBSCURE_TYPE_OPTIONS,
    get help() {
      return t("adFields.masksValueScreenIdempieresAd");
    },
  }),
  // Conditional logic — Compiere's three, evaluated as the record is edited
  // and enforced by the API on save.
  field("display_logic", "adFields.displayLogic", REF.TEXT, {
    seq_no: 150,
    get help() {
      return t("adFields.fieldFormOnlyWhileTrue", { logicSyntax: logicSyntax() });
    },
  }),
  field("read_only_logic", "adFields.readOnlyLogic", REF.TEXT, {
    seq_no: 160,
    get help() {
      return t("adFields.fieldCannotChangedWhileTrue", { logicSyntax: logicSyntax() });
    },
  }),
  field("mandatory_logic", "adFields.mandatoryLogic", REF.TEXT, {
    seq_no: 170,
    get help() {
      return t("adFields.fieldMustValueWhileTrue", { logicSyntax: logicSyntax() });
    },
  }),
  field("entity_type", "adFields.entityType", REF.LIST, {
    seq_no: 175,
    options: ENTITY_TYPE_OPTIONS,
    is_read_only: true,
    get help() {
      return t("adFields.whoOwnsDefinitionDictionaryInstallation");
    },
  }),
  field("computed_kind", "adFields.computedKind", REF.LIST, {
    seq_no: 177,
    options: [
      { value: "calculated", get label() {
                               return t("adFields.calculated");
                             } },
      { value: "rollup", get label() {
                           return t("adFields.rollup");
                         } },
    ],
    is_read_only: true,
    get help() {
      return t("adFields.whetherUnderlyingColumnsValueDerived");
    },
  }),
  // Active
  field("is_active", "adFields.active", REF.YES_NO, {
    seq_no: 180,
    get help() {
      return t("adFields.inactiveFieldNoFormNo");
    },
  }),
];

export const SYS_FIELD_GRID_FIELDS: FieldMetadata[] = [
  field("name", "adFields.name", REF.STRING, { seq_no_grid: 10 }),
  field("column_name", "adFields.dbColumn", REF.STRING, { seq_no_grid: 15 }),
  field("seq_no", "adFields.sequence", REF.INTEGER, { seq_no_grid: 20 }),
  field("is_displayed", "adFields.displayed", REF.YES_NO, { seq_no_grid: 30 }),
  field("is_read_only", "adFields.readOnly", REF.YES_NO, { seq_no_grid: 40 }),
  field("is_active", "adFields.active", REF.YES_NO, { seq_no_grid: 50 }),
];

// ============================================================================
// sys_reference
// ============================================================================

export const SYS_REFERENCE_FORM_FIELDS: FieldMetadata[] = [
  field("sys_reference_id", "adFields.referenceId", REF.INTEGER, { seq_no: 10, is_read_only: true }),
  field("name", "adFields.name", REF.STRING, { is_mandatory: true, seq_no: 20, field_length: 100 }),
  field("description", "adFields.description", REF.TEXT, { seq_no: 30 }),
  field("validation_type", "adFields.validationType", REF.LIST, {
    seq_no: 40,
    options: VALIDATION_TYPE_OPTIONS,
  }),
  field("vformat", "adFields.valueFormat", REF.STRING, { seq_no: 50, field_length: 40 }),
  field("is_active", "adFields.active", REF.YES_NO, { seq_no: 60 }),
  field("entity_type", "adFields.entityType", REF.LIST, { seq_no: 70, options: ENTITY_TYPE_OPTIONS }),
];

export const SYS_REFERENCE_GRID_FIELDS: FieldMetadata[] = [
  field("sys_reference_id", "adFields.id", REF.INTEGER, { seq_no_grid: 10 }),
  field("name", "adFields.name", REF.STRING, { seq_no_grid: 20 }),
  field("description", "adFields.description", REF.STRING, { seq_no_grid: 30 }),
  field("validation_type", "adFields.type", REF.STRING, { seq_no_grid: 40 }),
  field("is_active", "adFields.active", REF.YES_NO, { seq_no_grid: 50 }),
];

// ============================================================================
// sys_element
// ============================================================================

export const SYS_ELEMENT_FORM_FIELDS: FieldMetadata[] = [
  field("column_name", "adFields.dbColumnName", REF.STRING, {
    is_mandatory: true,
    seq_no: 10,
    field_length: 100,
  }),
  field("name", "adFields.name", REF.STRING, { is_mandatory: true, seq_no: 20, field_length: 100 }),
  field("print_name", "adFields.printName", REF.STRING, { seq_no: 30, field_length: 100 }),
  field("description", "adFields.description", REF.TEXT, { seq_no: 40 }),
  field("help", "adFields.helpComment", REF.TEXT, { seq_no: 50 }),
  field("po_name", "adFields.poName", REF.STRING, { seq_no: 60, field_length: 100 }),
  field("po_print_name", "adFields.poPrintName", REF.STRING, { seq_no: 70, field_length: 100 }),
  field("po_description", "adFields.poDescription", REF.TEXT, { seq_no: 80 }),
  field("is_active", "adFields.active", REF.YES_NO, { seq_no: 90 }),
];

export const SYS_ELEMENT_GRID_FIELDS: FieldMetadata[] = [
  field("column_name", "adFields.dbColumnName", REF.STRING, { seq_no_grid: 10 }),
  field("name", "adFields.name", REF.STRING, { seq_no_grid: 20 }),
  field("print_name", "adFields.printName", REF.STRING, { seq_no_grid: 30 }),
  field("description", "adFields.description", REF.STRING, { seq_no_grid: 40 }),
  field("is_active", "adFields.active", REF.YES_NO, { seq_no_grid: 50 }),
];
